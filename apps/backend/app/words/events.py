"""Owner-scoped durable events; local SQLite or caller-RLS Supabase reads."""
from datetime import datetime, timezone
from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
from uuid import uuid4
from app.services.dataset_errors import DatasetError


def check_replay(row, payload_hash):
    if row and row["payload_hash"] != payload_hash:
        raise DatasetError(409, "attempt_conflict", "Attempt ID sudah dipakai untuk sekuens berbeda.")
    return row


class SQLiteEvents:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with self.connect() as connection:
            connection.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS word_models(version TEXT PRIMARY KEY, artifact_hash TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS word_events(
                  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
                  model_version TEXT NOT NULL, payload_hash TEXT NOT NULL, result TEXT NOT NULL,
                  created_at TEXT NOT NULL, UNIQUE(user_id,attempt_id));
                CREATE INDEX IF NOT EXISTS word_events_owner ON word_events(user_id,created_at DESC,id DESC);
            """)

    @contextmanager
    def connect(self):
        connection = sqlite3.connect(self.path, timeout=5)
        connection.row_factory = sqlite3.Row
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def register_model(self, metadata):
        with self.connect() as connection:
            connection.execute("INSERT OR IGNORE INTO word_models VALUES (?,?)", (metadata["model_version"], metadata["artifact_hash"]))
            row = connection.execute("SELECT artifact_hash FROM word_models WHERE version=?", (metadata["model_version"],)).fetchone()
            if row["artifact_hash"] != metadata["artifact_hash"]:
                raise DatasetError(409, "model_version_conflict", "Versi model sudah menunjuk artefak berbeda.")

    @staticmethod
    def decode(row):
        if row is None:
            return None
        result = dict(row)
        result["result"] = json.loads(result["result"])
        return result

    def get_attempt(self, actor, attempt_id, payload_hash):
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM word_events WHERE user_id=? AND attempt_id=?",
                                     (str(actor.id), str(attempt_id))).fetchone()
        return check_replay(self.decode(row), payload_hash)

    def record(self, actor, attempt_id, payload_hash, result):
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            old = connection.execute("SELECT * FROM word_events WHERE user_id=? AND attempt_id=?",
                                     (str(actor.id), str(attempt_id))).fetchone()
            if old:
                return check_replay(self.decode(old), payload_hash), True
            row = {"id": str(uuid4()), "user_id": str(actor.id), "attempt_id": str(attempt_id),
                   "model_version": result["model_version"], "payload_hash": payload_hash,
                   "result": result, "created_at": datetime.now(timezone.utc).isoformat()}
            connection.execute("INSERT INTO word_events VALUES (?,?,?,?,?,?,?)",
                               (row["id"], row["user_id"], row["attempt_id"], row["model_version"], payload_hash,
                                json.dumps(result, allow_nan=False), row["created_at"]))
        return row, False

    def list(self, actor, limit, offset):
        with self.connect() as connection:
            rows = connection.execute("SELECT * FROM word_events WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?",
                                      (str(actor.id), limit + 1, offset)).fetchall()
        return [self.decode(row) for row in rows]


class SupabaseEvents:
    def __init__(self, gateway):
        self.gateway = gateway

    @staticmethod
    def decode(response, *, many=False):
        try:
            value = response.json()
        except ValueError:
            raise DatasetError(503, "invalid_event_response", "Riwayat belum tersedia.", True) from None
        rows = value if many else [value.get("event") if isinstance(value, dict) else None]
        if (not isinstance(rows, list) or (not many and (not isinstance(value, dict) or type(value.get("replayed")) is not bool))
                or any(not isinstance(row, dict) or not isinstance(row.get("result"), dict)
                       or any(not isinstance(row.get(key), str) for key in ("id", "created_at", "payload_hash"))
                       for row in rows)):
            raise DatasetError(503, "invalid_event_response", "Riwayat belum tersedia.", True)
        return rows if many else (rows[0], value["replayed"])

    def register_model(self, metadata):
        body = {"model_version": metadata["model_version"], "artifact_hash": metadata["artifact_hash"],
                "labels": metadata["labels"], "feature_version": metadata["feature_version"],
                "preprocess_hash": metadata["preprocess_hash"], "release_stage": metadata["release_stage"]}
        self.gateway.request("POST", "/rest/v1/rpc/word_register_model", service=True,
                             operation="word_register_model", json={"p_model": body})

    def get_attempt(self, actor, attempt_id, payload_hash):
        response = self.gateway.request("GET", "/rest/v1/word_recognition_events", token=actor.token,
                                    params={"user_id": "eq." + str(actor.id), "attempt_id": "eq." + str(attempt_id),
                                            "select": "*", "limit": "1"})
        rows = self.decode(response, many=True)
        return check_replay(rows[0] if rows else None, payload_hash)

    def record(self, actor, attempt_id, payload_hash, result):
        response = self.gateway.request("POST", "/rest/v1/rpc/word_record_event", service=True,
            operation="word_record_event", json={"p_user_id": str(actor.id), "p_attempt_id": str(attempt_id),
                "p_payload_hash": payload_hash, "p_model_version": result["model_version"], "p_result": result})
        return self.decode(response)

    def list(self, actor, limit, offset):
        response = self.gateway.request("GET", "/rest/v1/word_recognition_events", token=actor.token,
            params={"user_id": "eq." + str(actor.id), "order": "created_at.desc,id.desc",
                    "limit": str(limit + 1), "offset": str(offset), "select": "*"})
        return self.decode(response, many=True)


def public_event(row, replayed=False):
    return {**row["result"], "event_id": row["id"], "created_at": row["created_at"], "replayed": replayed}
