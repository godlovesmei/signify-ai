"""Private direct uploads with signed receipts and database-backed idempotency.

No state survives in /tmp. Immutable Storage objects and deterministic database
IDs make completion recoverable across concurrent requests and cold starts.
"""
import base64
from datetime import datetime, timezone
import hashlib
import hmac
import json
from pathlib import Path
import re
import tempfile
import time
from uuid import UUID

from app.schemas.dataset import ContributionInput, flatten_assessment_for_row
from app.services.dataset_errors import DatasetError
from app.services.dataset_gateway import BUCKET


class DatasetDirectUpload:
    def __init__(self, gateway, inspector):
        self.gateway = gateway
        self.inspector = inspector
        self.settings = gateway.settings

    def _identity(self, actor, key):
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", key):
            raise DatasetError(422, "invalid_idempotency_key", "Idempotency-Key tidak valid.")
        secret = self.settings.idempotency_secret.get_secret_value()
        if len(secret) < 32:
            raise DatasetError(503, "idempotency_not_configured", "Konfigurasi unggahan belum tersedia.")
        digest = hmac.new(secret.encode(), f"operation:{actor.id}:{key}".encode(), hashlib.sha256).digest()
        cid = UUID(bytes=digest[:16], version=5)
        return cid, f"{actor.id}/{cid}/video"

    def _previous(self, actor, cid, canonical):
        row = self.gateway.row(cid, actor.id, actor.token, service=True, include_deleted=True)
        if not row:
            return None
        if row.get("deleted_at"):
            raise DatasetError(409, "idempotency_retired", "Kontribusi dengan key ini sudah dihapus.")
        keys = ("proposed_label_id", "proposed_label_text", "consent_version", "recognition_event_id", "source_sha256")
        if any(row.get(key) != canonical.get(key) for key in keys):
            raise DatasetError(409, "idempotency_conflict", "Idempotency key sudah dipakai untuk data berbeda.")
        return row

    def _sign(self, payload):
        encoded = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode()).rstrip(b"=").decode()
        signature = hmac.new(self.settings.idempotency_secret.get_secret_value().encode(),
                             ("direct-upload-v1:" + encoded).encode(), hashlib.sha256).hexdigest()
        return encoded + "." + signature

    def _verify(self, receipt, actor):
        try:
            encoded, _signature = receipt.rsplit(".", 1)
            data = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
            if not hmac.compare_digest(receipt, self._sign(data)):
                raise ValueError()
            if data["uid"] != str(actor.id) or data["expires"] < time.time() or data["v"] != 1:
                raise ValueError()
            cid, path = self._identity(actor, data["key"])
            if str(cid) != data["cid"] or path != data["path"]:
                raise ValueError()
            return data, cid, path
        except (ValueError, KeyError, TypeError, UnicodeError):
            raise DatasetError(422, "invalid_upload_receipt", "Sesi unggahan tidak valid atau sudah kedaluwarsa.") from None

    def prepare(self, actor, data, policy, key):
        cid, path = self._identity(actor, key)
        if data.size_bytes < policy.min_size_bytes:
            raise DatasetError(422, "video_too_small", "Ukuran video di bawah batas minimum policy.",
                               details={"size_bytes": data.size_bytes, "min_size_bytes": policy.min_size_bytes})
        if policy.consent_version and data.metadata.consent_version != policy.consent_version:
            raise DatasetError(422, "invalid_consent", "Persetujuan versi terbaru wajib diberikan.")
        if data.size_bytes > policy.max_size_bytes:
            raise DatasetError(413, "video_too_large", "Ukuran video melebihi policy aktif.",
                               details={"size_bytes": data.size_bytes, "max_size_bytes": policy.max_size_bytes})
        if data.mime_type not in policy.allowed_mime_types:
            raise DatasetError(422, "container_not_allowed", "Format video tidak diizinkan.")
        self.gateway.check_label(data.metadata.proposed_label_id, actor.token)
        if data.metadata.recognition_event_id:
            self.gateway.check_recognition_event(data.metadata.recognition_event_id, actor.id, actor.token)
        canonical = {**data.metadata.model_dump(mode="json", exclude_none=True), "source_sha256": data.source_sha256}
        for key_name in ("proposed_label_id", "proposed_label_text", "recognition_event_id", "recording_session_id"):
            canonical.setdefault(key_name, None)
        previous = self._previous(actor, cid, canonical)
        if previous:
            return {"contribution": previous, "replayed": True}
        response = self.gateway.request("POST", f"/storage/v1/object/upload/sign/{BUCKET}/{path}",
                                        service=True, json={}).json()
        raw_url = response.get("url", "")
        if not isinstance(raw_url, str) or not raw_url.startswith(f"/object/upload/sign/{BUCKET}/{path}?"):
            raise DatasetError(503, "invalid_upstream_response", "Sesi penyimpanan belum tersedia.")
        receipt = self._sign({"v": 1, "uid": str(actor.id), "cid": str(cid), "path": path, "key": key,
                              "canonical": canonical, "size": data.size_bytes, "mime": data.mime_type,
                              "policy_id": str(policy.id), "expires": int(time.time()) + 3600})
        return {"contribution_id": str(cid), "upload_url": self.settings.supabase_url + "/storage/v1" + raw_url,
                "receipt": receipt}

    def complete(self, actor, receipt, policy):
        data, cid, path = self._verify(receipt, actor)
        canonical = data["canonical"]
        previous = self._previous(actor, cid, canonical)
        if previous:
            return previous, True
        if data["policy_id"] != str(policy.id):
            raise DatasetError(409, "video_policy_changed", "Policy berubah; ulangi unggahan dengan policy terbaru.")
        metadata = ContributionInput.model_validate({key: value for key, value in canonical.items() if key != "source_sha256"})
        self.gateway.check_label(metadata.proposed_label_id, actor.token)
        if metadata.recognition_event_id:
            self.gateway.check_recognition_event(metadata.recognition_event_id, actor.id, actor.token)
        self.settings.work_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        with tempfile.TemporaryDirectory(dir=self.settings.work_dir, prefix="ingest-") as directory:
            source = Path(directory) / "source.bin"
            digest, size = self.gateway.download_bucket_object(
                BUCKET, path, source, max_bytes=policy.max_size_bytes,
                expected_size=data["size"], expected_sha256=canonical["source_sha256"], service=True)
            technical = self.inspector.inspect(source, policy)
            if technical["mime_type"] != data["mime"]:
                raise DatasetError(422, "container_not_allowed", "Isi video tidak sesuai format unggahan.")
        now = datetime.now(timezone.utc).isoformat()
        secret = self.settings.idempotency_secret.get_secret_value()
        row = {"id": str(cid), "user_id": str(actor.id), "video_bucket_id": BUCKET, "video_object_path": path,
               **{key: canonical.get(key) for key in ("proposed_label_id", "proposed_label_text", "recognition_event_id", "recording_session_id", "consent_version")},
               "consented_at": now, "validated_at": now, "source_sha256": digest, "size_bytes": size,
               "video_policy_id": str(policy.id),
               "signer_pseudonym": hmac.new(secret.encode(), f"signer:{actor.id}".encode(), hashlib.sha256).hexdigest()[:24],
               **flatten_assessment_for_row(metadata.client_assessment),
               **technical}
        try:
            self.gateway.insert(row)
        except DatasetError:
            # A timeout may occur after commit, or a parallel completion may win.
            # Never delete the source on an uncertain database write.
            committed = self._previous(actor, cid, canonical)
            if committed:
                return committed, True
            raise
        return self._previous(actor, cid, canonical) or {
            **row, "status": "PENDING", "revision": 1, "created_at": now, "updated_at": now,
        }, False
