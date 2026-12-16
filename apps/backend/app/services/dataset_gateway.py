"""Configured Supabase HTTP adapter. No automatic retry, redirect, or proxy."""
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from uuid import UUID
import hashlib
import json
import logging
import re
import httpx
from app.config.dataset_settings import DatasetSettings
from app.services.dataset_errors import DatasetError, upstream_error

logger = logging.getLogger(__name__)

BUCKET = "dataset-contribution-videos"
PREPROCESSED_BUCKET = "dataset-preprocessed-artifacts"
EXPORT_BUCKET = "dataset-export-archives"
CONTRIBUTION_SELECT = (
    "*,policy:dataset_video_policies(review_target_days),preprocessing:dataset_preprocessing_jobs("
    "status,preprocess_version,attempt_count,frame_count,target_fps,"
    "output_width,output_height,frame_format,artifact_object_path,artifact_size_bytes,"
    "artifact_sha256,frames_json_sha256,integrity_verified_at,"
    "error_code,error_message,started_at,completed_at,last_retry_at,updated_at)"
)


class DatasetGateway:
    def __init__(self, settings: DatasetSettings, transport=None):
        self.settings = settings
        self.client = httpx.Client(timeout=settings.upstream_timeout_seconds, trust_env=False,
                                   follow_redirects=False, transport=transport)

    def close(self):
        self.client.close()

    def _storage_timeout(self) -> httpx.Timeout:
        base = float(self.settings.upstream_timeout_seconds)
        transfer = max(120.0, base)
        return httpx.Timeout(connect=max(10.0, base), read=transfer, write=transfer, pool=max(10.0, base))

    def headers(self, token: str | None = None, service: bool = False):
        key = (self.settings.service_role_key if service else self.settings.anon_key).get_secret_value()
        if not key:
            raise DatasetError(503, "dataset_not_configured", "Konfigurasi dataset belum tersedia.")
        headers = {"apikey": key}
        bearer = key if service else token or key
        # Opaque API keys belong only in apikey; user JWTs stay in Authorization.
        if not bearer.startswith(("sb_publishable_", "sb_secret_")):
            headers["Authorization"] = "Bearer " + bearer
        return headers

    def url(self, path: str):
        if not path.startswith("/") or path.startswith("//") or "\\" in path or "://" in path:
            raise DatasetError(503, "invalid_upstream_path", "Konfigurasi layanan tidak valid.")
        return self.settings.supabase_url + path

    def request(self, method, path, *, token=None, service=False, operation="", exact_count=False, **kwargs):
        headers = self.headers(token, service)
        if exact_count:
            headers["Prefer"] = "count=exact"
        try:
            response = self.client.request(method, self.url(path), headers=headers, **kwargs)
        except httpx.HTTPError:
            if operation == "dataset_review_contribution":
                raise DatasetError(503, "review_commit_unknown", "Hasil peninjauan belum pasti; muat ulang antrean sebelum bertindak lagi.") from None
            code = "database_write_uncertain" if operation == "contribution_insert" else "upstream_unavailable"
            raise DatasetError(503, code, "Layanan dataset belum dapat dijangkau.", True) from None
        if response.is_redirect:
            code = "database_write_uncertain" if operation == "contribution_insert" else "upstream_redirect_rejected"
            raise DatasetError(503, code, "Pengalihan layanan ditolak.")
        if response.is_error:
            try:
                body = response.json()
            except ValueError:
                body = {}
            body = body if isinstance(body, dict) else {}
            if operation == "dataset_review_contribution" and response.status_code >= 500 and not re.fullmatch(r"[0-9A-Z]{5}", str(body.get("code", ""))):
                raise DatasetError(503, "review_commit_unknown", "Hasil peninjauan belum pasti; muat ulang antrean sebelum bertindak lagi.")
            # A PostgreSQL error response confirms transaction failure. A proxy
            # timeout/error does not establish whether its upstream write stopped.
            if operation == "contribution_insert" and not re.fullmatch(r"[0-9A-Z]{5}", str(body.get("code", ""))):
                raise DatasetError(503, "database_write_uncertain", "Hasil penulisan belum dapat dipastikan.", True)
            raise upstream_error(response.status_code, body, operation)
        return response

    def policy(self, token):
        from app.schemas.dataset import VideoPolicy
        from pydantic import ValidationError
        rows = self.request("GET", "/rest/v1/dataset_video_policies", token=token,
                            params={"select": "*", "is_active": "eq.true"}).json()
        if not isinstance(rows, list) or len(rows) != 1:
            raise DatasetError(503, "video_policy_unavailable", "Konfigurasi unggahan video belum tersedia.")
        try:
            return VideoPolicy.model_validate(rows[0])
        except ValidationError:
            raise DatasetError(503, "video_policy_invalid", "Konfigurasi unggahan video tidak lengkap.") from None

    def row(self, cid: UUID, uid: UUID, token: str, *, service=False, owner_only=True, include_deleted=False):
        params = {"id": "eq." + str(cid), "select": CONTRIBUTION_SELECT, "limit": "1"}
        if not include_deleted:
            params["deleted_at"] = "is.null"
        if owner_only:
            params["user_id"] = "eq." + str(uid)
        rows = self.request("GET", "/rest/v1/dataset_contributions", token=token, service=service,
                            params=params).json()
        if not isinstance(rows, list):
            raise DatasetError(503, "invalid_upstream_response", "Respons layanan tidak valid.")
        return rows[0] if rows else None

    @staticmethod
    def _order_created_at(sort: str) -> str:
        return "created_at.asc,id.asc" if sort == "asc" else "created_at.desc,id.desc"

    @staticmethod
    def _parse_iso_day(value: str | None) -> date | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cleaned):
            raise DatasetError(422, "invalid_date_range", "Format tanggal tidak valid. Gunakan YYYY-MM-DD.")
        try:
            parsed = date.fromisoformat(cleaned)
        except ValueError:
            raise DatasetError(422, "invalid_date_range", "Tanggal yang dipilih tidak valid.") from None
        if not (1970 <= parsed.year <= 2100):
            raise DatasetError(422, "invalid_date_range", "Rentang tahun tanggal tidak didukung.")
        return parsed

    @classmethod
    def _apply_date_range(
        cls,
        params: dict[str, str],
        date_from: str | None = None,
        date_to: str | None = None,
        tz_offset_minutes: int = 0,
    ) -> None:
        parsed_from = cls._parse_iso_day(date_from)
        parsed_to = cls._parse_iso_day(date_to)
        if parsed_from is None and parsed_to is None:
            return
        if parsed_from is not None and parsed_to is not None and parsed_from > parsed_to:
            raise DatasetError(422, "invalid_date_range", "Tanggal mulai tidak boleh lebih besar dari tanggal akhir.")
        if not isinstance(tz_offset_minutes, int) or not (-840 <= tz_offset_minutes <= 840):
            raise DatasetError(422, "invalid_date_range", "Offset zona waktu tidak valid.")
        tz = timezone(timedelta(minutes=tz_offset_minutes))
        clauses: list[str] = []
        if parsed_from is not None:
            start_utc = datetime(parsed_from.year, parsed_from.month, parsed_from.day, 0, 0, 0, tzinfo=tz).astimezone(timezone.utc)
            clauses.append("created_at.gte." + start_utc.strftime("%Y-%m-%dT%H:%M:%SZ"))
        if parsed_to is not None:
            end_utc = (datetime(parsed_to.year, parsed_to.month, parsed_to.day, 0, 0, 0, tzinfo=tz) + timedelta(days=1)).astimezone(timezone.utc)
            clauses.append("created_at.lt." + end_utc.strftime("%Y-%m-%dT%H:%M:%SZ"))
        if len(clauses) == 2:
            params["and"] = "(" + ",".join(clauses) + ")"
        elif len(clauses) == 1:
            params["created_at"] = clauses[0].removeprefix("created_at.")

    def list_rows(self, uid, token, limit, offset, *, status=None, search="",
                  sort="desc", date_from=None, date_to=None, tz_offset_minutes=0):
        params = {"user_id": "eq." + str(uid), "deleted_at": "is.null",
                  "order": self._order_created_at(sort), "limit": str(limit + 1),
                  "offset": str(offset), "select": CONTRIBUTION_SELECT}
        if status:
            params["status"] = "eq." + status
        self._apply_date_range(params, date_from, date_to, tz_offset_minutes)
        self._search_filter(params, token, search)
        response = self.request("GET", "/rest/v1/dataset_contributions", token=token,
                                params=params, exact_count=True)
        total = response.headers.get("content-range", "").rsplit("/", 1)[-1]
        if not total.isascii() or not total.isdigit():
            raise DatasetError(503, "invalid_upstream_response", "Jumlah kontribusi belum tersedia.")
        return response.json(), int(total)

    def _search_filter(self, params, token, search):
        if search:
            # Double-quoted PostgREST values prevent filter grammar injection.
            # Search wildcards have their usual ilike meaning; ownership is
            # always a separate AND filter, enforced again by the caller's RLS.
            pattern = "*" + search + "*"
            matches = self.request("GET", "/rest/v1/dataset_labels", token=token,
                                   params={"select": "id", "display_name": "ilike." + pattern}).json()
            ids = ",".join(str(UUID(row["id"])) for row in matches)
            clauses = ["proposed_label_text.ilike." + json.dumps(pattern, ensure_ascii=False)]
            if ids:
                clauses += ["proposed_label_id.in.(" + ids + ")", "final_label_id.in.(" + ids + ")"]
            params["or"] = "(" + ",".join(clauses) + ")"

    def summary(self, uid, token):
        counts = {}
        for status in ("PENDING", "APPROVED", "REJECTED"):
            response = self.request("HEAD", "/rest/v1/dataset_contributions", token=token, exact_count=True,
                                    params={"user_id": "eq." + str(uid), "deleted_at": "is.null",
                                            "status": "eq." + status, "select": "id", "limit": "0"})
            total = response.headers.get("content-range", "").rsplit("/", 1)[-1]
            if not total.isascii() or not total.isdigit():
                raise DatasetError(503, "invalid_upstream_response", "Ringkasan kontribusi belum tersedia.")
            counts[status] = int(total)
        return {"total": sum(counts.values()), **counts}

    def labels(self, token):
        return self.request("GET", "/rest/v1/dataset_labels", token=token,
                            params={"select": "id,code,display_name,description",
                                    "is_active": "eq.true", "order": "display_name.asc,id.asc"}).json()

    def access(self, token):
        result = self.request("POST", "/rest/v1/rpc/dataset_access_info", token=token, json={}).json()
        if not isinstance(result, dict) or any(type(result.get(key)) is not bool for key in ("is_curator", "review_available")):
            raise DatasetError(503, "invalid_upstream_response", "Informasi akses belum tersedia.")
        return result

    def review_queue(self, token, limit, offset, search="", status="PENDING"):
        params = {"deleted_at": "is.null", "select": CONTRIBUTION_SELECT,
                  "order": "created_at.desc,id.desc", "limit": str(limit + 1), "offset": str(offset)}
        if status != "ALL":
            params["status"] = "eq." + status
        self._search_filter(params, token, search)
        response = self.request("GET", "/rest/v1/dataset_contributions", token=token, exact_count=True, params=params)
        total = response.headers.get("content-range", "").rsplit("/", 1)[-1]
        if not total.isascii() or not total.isdigit():
            raise DatasetError(503, "invalid_upstream_response", "Jumlah antrean belum tersedia.")
        return response.json(), int(total)

    def review_sla_summary(self, token):
        result = self.request("POST", "/rest/v1/rpc/dataset_review_sla_summary", token=token, json={}).json()
        if (not isinstance(result, dict) or type(result.get("target_days")) is not int
                or type(result.get("overdue_pending")) is not int or not isinstance(result.get("cutoff_at"), str)):
            raise DatasetError(503, "invalid_upstream_response", "Ringkasan keterlambatan kurasi belum tersedia.")
        return result

    def review_summary(self, token):
        counts = {}
        for status in ("PENDING", "APPROVED", "REJECTED"):
            response = self.request("HEAD", "/rest/v1/dataset_contributions", token=token, exact_count=True,
                params={"deleted_at": "is.null", "status": "eq." + status, "select": "id", "limit": "0"})
            total = response.headers.get("content-range", "").rsplit("/", 1)[-1]
            if not total.isascii() or not total.isdigit():
                raise DatasetError(503, "invalid_upstream_response", "Ringkasan kurasi belum tersedia.")
            counts[status] = int(total)
        return {"total": sum(counts.values()), **counts}

    def review(self, cid, token, review):
        payload = {"p_contribution_id": str(cid), "p_expected_revision": review.expected_revision,
            "p_decision": review.decision, "p_final_label_id": str(review.final_label_id) if review.final_label_id else None,
            "p_reason": review.reason}
        if review.final_label_text is not None:
            payload["p_final_label_text"] = review.final_label_text
        return self.request("POST", "/rest/v1/rpc/dataset_review_contribution", token=token,
            operation="dataset_review_contribution", json=payload).json()

    def update_proposed_label(self, cid, token, update_input):
        payload = {
            "p_contribution_id": str(cid),
            "p_expected_revision": update_input.expected_revision,
            "p_proposed_label_id": str(update_input.proposed_label_id) if update_input.proposed_label_id else None,
            "p_proposed_label_text": update_input.proposed_label_text,
        }
        return self.request("POST", "/rest/v1/rpc/dataset_update_proposed_label", token=token,
            operation="dataset_update_proposed_label", json=payload).json()

    def check_label(self, label: UUID | None, token):
        if label:
            rows = self.request("GET", "/rest/v1/dataset_labels", token=token,
                                params={"id": "eq." + str(label), "is_active": "eq.true",
                                        "select": "id"}).json()
            if not rows:
                raise DatasetError(422, "label_unavailable", "Label kontribusi tidak tersedia.")

    def check_recognition_event(self, event_id, user_id, token):
        rows = self.request("GET", "/rest/v1/word_recognition_events", token=token,
                            params={"id": "eq." + str(event_id), "user_id": "eq." + str(user_id),
                                    "select": "id", "limit": "1"}).json()
        if not isinstance(rows, list) or len(rows) != 1:
            raise DatasetError(422, "invalid_recognition_context", "Peristiwa pengenalan tidak ditemukan atau bukan milik pengguna.")

    def insert(self, row):
        return self.request("POST", "/rest/v1/dataset_contributions", service=True,
                            operation="contribution_insert", json=row)

    def upload_bucket_object(self, bucket: str, path: str, source: Path, mime: str, *, upsert: bool = False):
        try:
            with source.open("rb") as data:
                response = self.client.post(
                    self.url("/storage/v1/object/" + bucket + "/" + path),
                    headers={**self.headers(service=True), "Content-Type": mime,
                             "x-upsert": "true" if upsert else "false"},
                    content=data,
                    timeout=self._storage_timeout(),
                )
        except httpx.HTTPError:
            raise DatasetError(503, "storage_write_uncertain", "Hasil penyimpanan belum dapat dipastikan.", True) from None
        if response.status_code >= 300:
            logger.warning("storage_upload_failed bucket=%s status=%s", bucket, response.status_code)
            if bucket == EXPORT_BUCKET and response.status_code == 413:
                raise DatasetError(
                    422,
                    "export_archive_too_large",
                    "Ukuran arsip ekspor melebihi batas penyimpanan. Bagi menjadi paket dengan lebih sedikit klip.",
                )
            raise DatasetError(503, "storage_write_uncertain", "Hasil penyimpanan belum dapat dipastikan.", True)

    def upload(self, path, source: Path, mime):
        # No upsert: a retry must never overwrite an already committed source.
        self.upload_bucket_object(BUCKET, path, source, mime, upsert=False)

    def _signed_read_url(self, bucket: str, path: str) -> str | None:
        expected_prefix = f"/storage/v1/object/sign/{bucket}/{path}"
        try:
            response = self.client.post(
                self.url("/storage/v1/object/sign/" + bucket + "/" + path),
                headers={**self.headers(service=True), "Content-Type": "application/json"},
                json={"expiresIn": 60},
                timeout=self._storage_timeout(),
            )
        except httpx.HTTPError:
            return None
        if response.status_code != 200 or response.is_redirect:
            return None
        try:
            body = response.json()
        except ValueError:
            return None
        if not isinstance(body, dict):
            return None
        signed_rel = body.get("signedURL") or body.get("signedUrl")
        if not isinstance(signed_rel, str):
            return None
        if signed_rel.startswith("/object/sign/"):
            signed_path = "/storage/v1" + signed_rel
        elif signed_rel.startswith("/storage/v1/object/sign/"):
            signed_path = signed_rel
        else:
            return None
        path_only, sep, query = signed_path.partition("?")
        if path_only != expected_prefix or not sep or not query:
            return None
        try:
            return self.url(signed_path)
        except DatasetError:
            return None

    def _stream_object_digest(self, url: str, maximum: int, *, headers: dict | None = None):
        req_headers = {"Accept-Encoding": "identity", **(headers or {})}
        with self.client.stream("GET", url, headers=req_headers, timeout=self._storage_timeout()) as response:
            if response.status_code in (400, 404):
                if response.status_code == 404:
                    return None, ""
                raw = response.read()
                try:
                    body = json.loads(raw)
                except ValueError:
                    body = {}
                if body.get("error") == "NoSuchKey" or str(body.get("statusCode")) == "404":
                    return None, ""
                raise DatasetError(503, "storage_read_uncertain", "Keadaan objek belum dapat dipastikan.", True)
            if response.status_code != 200:
                raise DatasetError(503, "storage_read_uncertain", "Keadaan objek belum dapat dipastikan.", True)
            digest, total = hashlib.sha256(), 0
            for block in response.iter_bytes(65536):
                total += len(block)
                if total > maximum:
                    raise DatasetError(409, "idempotency_conflict", "Idempotency key sudah dipakai untuk data berbeda.")
                digest.update(block)
            return digest.hexdigest(), response.headers.get("cf-cache-status", "")

    def object_digest(self, path, maximum, *, bucket: str = BUCKET, expected_digest: str | None = None):
        try:
            digest, cf_cache = self._stream_object_digest(
                self.url("/storage/v1/object/" + bucket + "/" + path),
                maximum,
                headers=self.headers(service=True),
            )
            if expected_digest is not None and digest != expected_digest:
                logger.warning(
                    "storage_digest_mismatch_retrying_signed bucket=%s cf_cache=%s",
                    bucket, cf_cache or "unknown",
                )
                signed_url = self._signed_read_url(bucket, path)
                if signed_url:
                    try:
                        fresh_digest, _ = self._stream_object_digest(signed_url, maximum)
                        if fresh_digest is not None:
                            return fresh_digest
                    except (DatasetError, httpx.HTTPError):
                        pass
            return digest
        except httpx.HTTPError:
            raise DatasetError(503, "storage_read_uncertain", "Keadaan objek belum dapat dipastikan.", True) from None

    def delete_object(self, path, *, bucket: str = BUCKET):
        self.request("DELETE", "/storage/v1/object/" + bucket, service=True, json={"prefixes": [path]})

    def _stream_download_to_file(self, url: str, target: Path, *, max_bytes: int, headers: dict | None = None):
        req_headers = {"Accept-Encoding": "identity", **(headers or {})}
        with self.client.stream("GET", url, headers=req_headers, timeout=self._storage_timeout()) as response:
            if response.status_code != 200:
                raise DatasetError(403 if response.status_code in (400, 401, 403, 404) else 503,
                                   "storage_object_unavailable", "Berkas penyimpanan belum dapat dimuat.")
            size, digest = 0, hashlib.sha256()
            with target.open("wb") as output:
                for block in response.iter_bytes(65536):
                    size += len(block)
                    if size > max_bytes:
                        raise DatasetError(413, "storage_object_too_large", "Ukuran berkas melebihi batas pemrosesan.")
                    digest.update(block)
                    output.write(block)
            if not size:
                raise DatasetError(422, "storage_object_empty", "Berkas penyimpanan kosong.")
            return digest.hexdigest(), size, response.headers.get("cf-cache-status", "")

    def download_bucket_object(self, bucket: str, path: str, target: Path, *, max_bytes: int,
                               expected_size: int | None = None, expected_sha256: str | None = None,
                               token: str | None = None, service: bool = False):
        try:
            digest_hex, size, cf_cache = self._stream_download_to_file(
                self.url("/storage/v1/object/" + bucket + "/" + path),
                target,
                max_bytes=max_bytes,
                headers=self.headers(token, service=service),
            )
            size_mismatch = expected_size is not None and size != expected_size
            sha_mismatch = expected_sha256 is not None and digest_hex != expected_sha256
            if service and (size_mismatch or sha_mismatch):
                logger.warning(
                    "storage_download_integrity_mismatch_retrying_signed bucket=%s cf_cache=%s",
                    bucket, cf_cache or "unknown",
                )
                signed_url = self._signed_read_url(bucket, path)
                if signed_url:
                    try:
                        digest_hex, size, _ = self._stream_download_to_file(
                            signed_url, target, max_bytes=max_bytes,
                        )
                        size_mismatch = expected_size is not None and size != expected_size
                        sha_mismatch = expected_sha256 is not None and digest_hex != expected_sha256
                    except (DatasetError, httpx.HTTPError):
                        pass
            if size_mismatch:
                raise DatasetError(422, "storage_integrity_mismatch", "Ukuran berkas tidak sesuai catatan integritas.")
            if sha_mismatch:
                raise DatasetError(422, "storage_integrity_mismatch", "Checksum berkas tidak sesuai catatan integritas.")
            return digest_hex, size
        except httpx.HTTPError:
            raise DatasetError(503, "storage_object_unavailable", "Berkas penyimpanan belum dapat dimuat.", True) from None

    def download_raw_for_service(self, job: dict, target: Path):
        if job.get("video_bucket_id", BUCKET) != BUCKET:
            raise DatasetError(422, "invalid_object_reference", "Bucket video sumber tidak valid.")
        return self.download_bucket_object(
            BUCKET,
            str(job["video_object_path"]),
            target,
            max_bytes=self.settings.playback_max_bytes,
            expected_size=int(job["size_bytes"]),
            expected_sha256=str(job["source_sha256"]),
            service=True,
        )

    def video_reference(self, row):
        if row.get("raw_retention_state") == "PURGED" or row.get("raw_video_purged_at"):
            raise DatasetError(
                410, "raw_video_purged",
                "Video mentah telah dihapus sesuai kebijakan retensi setelah preprocessing dan ekspor terverifikasi.",
            )
        expected = str(UUID(row["user_id"])) + "/" + str(UUID(row["id"])) + "/video"
        if row["video_object_path"] != expected or row["video_bucket_id"] != BUCKET:
            raise DatasetError(503, "invalid_object_reference", "Referensi video tidak valid.")
        if not row.get("consent_version") or not row.get("consented_at") or row.get("deleted_at"):
            raise DatasetError(403, "operation_forbidden", "Persetujuan video tidak tersedia.")
        return expected

    # --- Preprocessing & Export Admin + Worker Gateway Operations ---

    def preprocessing_list(self, token, limit, offset, *, status=None, retention=None, search=""):
        select = (
            "*,policy:dataset_video_policies(review_target_days),preprocessing:dataset_preprocessing_jobs!inner("
            "status,preprocess_version,attempt_count,frame_count,target_fps,"
            "output_width,output_height,frame_format,artifact_object_path,artifact_size_bytes,"
            "artifact_sha256,frames_json_sha256,integrity_verified_at,"
            "error_code,error_message,started_at,completed_at,last_retry_at,updated_at)"
            if status else CONTRIBUTION_SELECT
        )
        params = {
            "deleted_at": "is.null",
            "status": "eq.APPROVED",
            "order": "updated_at.desc,id.desc",
            "limit": str(limit + 1),
            "offset": str(offset),
            "select": select,
        }
        if status:
            params["dataset_preprocessing_jobs.status"] = "eq." + status
        if retention:
            params["raw_retention_state"] = "eq." + retention
        self._search_filter(params, token, search)
        response = self.request("GET", "/rest/v1/dataset_contributions", token=token, exact_count=True, params=params)
        total = response.headers.get("content-range", "").rsplit("/", 1)[-1]
        if not total.isascii() or not total.isdigit():
            raise DatasetError(503, "invalid_upstream_response", "Jumlah daftar preprocessing belum tersedia.")
        return response.json(), int(total)

    def preprocessing_summary(self, token):
        rows = self.request(
            "GET", "/rest/v1/dataset_contributions", token=token,
            params={
                "deleted_at": "is.null",
                "status": "eq.APPROVED",
                "select": "size_bytes,raw_retention_state,preprocessing:dataset_preprocessing_jobs(status,artifact_size_bytes,frame_count)",
                "limit": "2000",
            },
        ).json()
        if not isinstance(rows, list):
            raise DatasetError(503, "invalid_upstream_response", "Ringkasan preprocessing belum tersedia.")
        counts = {"QUEUED": 0, "PROCESSING": 0, "READY": 0, "FAILED": 0, "NOT_STARTED": 0}
        retention = {"RETAINED": 0, "PURGE_PENDING": 0, "PURGED": 0}
        total_source_bytes = 0
        total_preprocessed_bytes = 0
        total_frames = 0
        ready_source_bytes = 0
        for row in rows:
            src = int(row.get("size_bytes") or 0)
            total_source_bytes += src
            ret = str(row.get("raw_retention_state") or "RETAINED")
            if ret in retention:
                retention[ret] += 1
            prep = row.get("preprocessing")
            if isinstance(prep, list):
                prep = prep[0] if prep else None
            pstatus = str(prep.get("status")) if isinstance(prep, dict) and prep.get("status") else "NOT_STARTED"
            if pstatus in counts:
                counts[pstatus] += 1
            if pstatus == "READY" and isinstance(prep, dict):
                ready_source_bytes += src
                total_preprocessed_bytes += int(prep.get("artifact_size_bytes") or 0)
                total_frames += int(prep.get("frame_count") or 0)
        return {
            "approved_total": len(rows),
            **counts,
            "ready_for_export": counts["READY"],
            "raw_retained": retention["RETAINED"],
            "raw_purge_pending": retention["PURGE_PENDING"],
            "raw_purged": retention["PURGED"],
            "total_source_bytes": total_source_bytes,
            "ready_source_bytes": ready_source_bytes,
            "total_preprocessed_bytes": total_preprocessed_bytes,
            "total_frames": total_frames,
        }

    def retry_preprocessing(self, contribution_id: UUID, token: str):
        return self.request(
            "POST", "/rest/v1/rpc/dataset_retry_preprocessing", token=token,
            operation="dataset_retry_preprocessing",
            json={"p_contribution_id": str(contribution_id)},
        ).json()

    def create_export(self, token: str, contribution_ids: list[UUID], purge_raw_on_verify: bool):
        return self.request(
            "POST", "/rest/v1/rpc/dataset_create_export", token=token,
            operation="dataset_create_export",
            json={
                "p_contribution_ids": [str(cid) for cid in contribution_ids],
                "p_purge_raw_on_verify": bool(purge_raw_on_verify),
                "p_manifest_version": self.settings.export_manifest_version,
            },
        ).json()

    def list_exports(
        self,
        token: str,
        limit: int,
        offset: int,
        *,
        sort: str = "desc",
        date_from: str | None = None,
        date_to: str | None = None,
        tz_offset_minutes: int = 0,
    ):
        params = {
            "order": self._order_created_at(sort),
            "limit": str(limit + 1),
            "offset": str(offset),
            "select": "*",
        }
        self._apply_date_range(params, date_from, date_to, tz_offset_minutes)
        response = self.request(
            "GET", "/rest/v1/dataset_exports", token=token, exact_count=True,
            params=params,
        )
        total = response.headers.get("content-range", "").rsplit("/", 1)[-1]
        if not total.isascii() or not total.isdigit():
            raise DatasetError(503, "invalid_upstream_response", "Jumlah riwayat ekspor belum tersedia.")
        return response.json(), int(total)

    def get_export(self, export_id: UUID, token: str | None = None, *, service: bool = False):
        rows = self.request(
            "GET", "/rest/v1/dataset_exports", token=token, service=service,
            params={"id": "eq." + str(export_id), "select": "*", "limit": "1"},
        ).json()
        if not isinstance(rows, list):
            raise DatasetError(503, "invalid_upstream_response", "Detail ekspor tidak valid.")
        return rows[0] if rows else None

    def export_items(self, export_id: str | UUID, token: str | None = None, *, service: bool = False):
        rows = self.request(
            "GET", "/rest/v1/dataset_export_items", token=token, service=service,
            params={"export_id": "eq." + str(export_id), "order": "created_at.asc,contribution_id.asc", "select": "*"},
        ).json()
        if not isinstance(rows, list):
            raise DatasetError(503, "invalid_upstream_response", "Daftar item ekspor tidak valid.")
        return rows

    def open_export_archive_stream(self, export_row: dict, token: str):
        path = export_row.get("archive_object_path")
        expected = str(UUID(str(export_row["requested_by"]))) + "/" + str(UUID(str(export_row["id"]))) + "/archive.zip"
        if export_row.get("processing_state") != "READY" or not export_row.get("verified_at") or path != expected:
            raise DatasetError(409, "export_not_ready", "Arsip ekspor belum siap atau belum terverifikasi.")
        request = self.client.build_request(
            "GET", self.url("/storage/v1/object/" + EXPORT_BUCKET + "/" + expected),
            headers=self.headers(token),
            timeout=self._storage_timeout(),
        )
        try:
            response = self.client.send(request, stream=True)
        except httpx.HTTPError:
            raise DatasetError(503, "export_download_unavailable", "Arsip ekspor belum dapat diunduh.", True) from None
        if response.status_code != 200:
            response.close()
            raise DatasetError(
                403 if response.status_code in (400, 401, 403, 404) else 503,
                "export_download_forbidden",
                "Arsip ekspor tidak tersedia atau sudah tidak memenuhi ketentuan integritas.",
            )
        return response

    def claim_next_preprocessing_job(self, *, lease_id: str, lease_seconds: int, max_attempts: int):
        response = self.request(
            "POST", "/rest/v1/rpc/dataset_claim_next_preprocessing_job", service=True,
            json={"p_lease_id": lease_id, "p_lease_seconds": lease_seconds, "p_max_attempts": max_attempts},
        )
        return response.json() if response.content.strip() else None

    def complete_preprocessing_job(
        self, *, contribution_id: str, lease_id: str, preprocess_version: str,
        artifact_object_path: str, artifact_sha256: str, artifact_size_bytes: int,
        frame_count: int, target_fps: float, output_width: int, output_height: int,
        frame_format: str, frames_json_sha256: str,
    ):
        return self.request(
            "POST", "/rest/v1/rpc/dataset_complete_preprocessing_job", service=True,
            json={
                "p_contribution_id": contribution_id, "p_lease_id": lease_id,
                "p_preprocess_version": preprocess_version, "p_artifact_object_path": artifact_object_path,
                "p_artifact_sha256": artifact_sha256, "p_artifact_size_bytes": artifact_size_bytes,
                "p_frame_count": frame_count, "p_target_fps": target_fps,
                "p_output_width": output_width, "p_output_height": output_height,
                "p_frame_format": frame_format, "p_frames_json_sha256": frames_json_sha256,
            },
        ).json()

    def fail_preprocessing_job(self, contribution_id: str, lease_id: str, error_code: str, error_message: str):
        return self.request(
            "POST", "/rest/v1/rpc/dataset_fail_preprocessing_job", service=True,
            json={"p_contribution_id": contribution_id, "p_lease_id": lease_id,
                  "p_error_code": error_code[:80], "p_error_message": error_message[:500]},
        ).json()

    def claim_next_export_job(self, *, lease_id: str, lease_seconds: int):
        response = self.request(
            "POST", "/rest/v1/rpc/dataset_claim_next_export_job", service=True,
            json={"p_lease_id": lease_id, "p_lease_seconds": lease_seconds},
        )
        return response.json() if response.content.strip() else None

    def complete_export(
        self, *, export_id: str, lease_id: str, archive_object_path: str, archive_sha256: str,
        archive_size_bytes: int, item_count: int, total_source_bytes: int, total_preprocessed_bytes: int,
    ):
        return self.request(
            "POST", "/rest/v1/rpc/dataset_complete_export", service=True,
            json={
                "p_export_id": export_id, "p_lease_id": lease_id,
                "p_archive_object_path": archive_object_path, "p_archive_sha256": archive_sha256,
                "p_archive_size_bytes": archive_size_bytes, "p_item_count": item_count,
                "p_total_source_bytes": total_source_bytes, "p_total_preprocessed_bytes": total_preprocessed_bytes,
            },
        ).json()

    def fail_export(self, export_id: str, lease_id: str, error_message: str):
        return self.request(
            "POST", "/rest/v1/rpc/dataset_fail_export", service=True,
            json={"p_export_id": export_id, "p_lease_id": lease_id, "p_error_message": error_message[:500]},
        ).json()

    def mark_raw_purge_pending(self, export_id: str):
        result = self.request(
            "POST", "/rest/v1/rpc/dataset_mark_raw_purge_pending", service=True,
            json={"p_export_id": export_id},
        ).json()
        return result if isinstance(result, list) else []

    def confirm_raw_purged(self, contribution_id: str, export_id: str):
        return self.request(
            "POST", "/rest/v1/rpc/dataset_confirm_raw_purged", service=True,
            json={"p_contribution_id": contribution_id, "p_export_id": export_id},
        ).json()

    def record_raw_purge_failure(self, export_id: str):
        self.request(
            "POST", "/rest/v1/rpc/dataset_record_raw_purge_failure", service=True,
            json={"p_export_id": export_id},
        )

    def raw_archive_metadata(self, contribution_id: str | UUID) -> dict | None:
        cid = str(UUID(str(contribution_id)))
        rows = self.request(
            "GET",
            "/rest/v1/dataset_contributions",
            service=True,
            params={
                "id": "eq." + cid,
                "deleted_at": "is.null",
                "select": "id,video_bucket_id,video_object_path,size_bytes,source_sha256,mime_type,container,signer_pseudonym,final_label_id",
                "limit": "1",
            },
        ).json()
        if not isinstance(rows, list):
            raise DatasetError(503, "invalid_upstream_response", "Metadata video mentah tidak valid.")
        return rows[0] if rows else None

    def list_pending_raw_purges(self):
        rows = self.request(
            "GET", "/rest/v1/dataset_contributions", service=True,
            params={
                "raw_retention_state": "eq.PURGE_PENDING",
                "status": "eq.APPROVED",
                "deleted_at": "is.null",
                "select": (
                    "id,video_bucket_id,video_object_path,size_bytes,source_sha256,mime_type,container,signer_pseudonym,"
                    "items:dataset_export_items(export_id,source_sha256,metadata_snapshot,"
                    "export:dataset_exports(id,processing_state,verified_at))"
                ),
                "limit": "50",
            },
        ).json()
        if not isinstance(rows, list):
            return []
        targets = []
        for row in rows:
            export_id = None
            matched_item = None
            for item in row.get("items") or []:
                exp = item.get("export")
                if isinstance(exp, dict) and exp.get("processing_state") == "READY" and exp.get("verified_at"):
                    export_id = str(exp["id"])
                    matched_item = item
                    break
            if export_id:
                meta_snapshot = (matched_item or {}).get("metadata_snapshot") or {}
                targets.append({
                    "contribution_id": str(row["id"]),
                    "video_bucket_id": row.get("video_bucket_id") or BUCKET,
                    "video_object_path": str(row["video_object_path"]),
                    "export_id": export_id,
                    "source_sha256": row.get("source_sha256") or (matched_item or {}).get("source_sha256"),
                    "size_bytes": row.get("size_bytes") or meta_snapshot.get("size_bytes"),
                    "mime_type": row.get("mime_type"),
                    "container": row.get("container"),
                    "signer_pseudonym": row.get("signer_pseudonym") or meta_snapshot.get("signer_pseudonym"),
                    "label_code": meta_snapshot.get("label_code"),
                })
        return targets

    def download_video(self, row, token, target):
        expected = self.video_reference(row)
        try:
            with self.client.stream("GET", self.url("/storage/v1/object/" + BUCKET + "/" + expected),
                                    headers=self.headers(token)) as response:
                if response.status_code != 200:
                    raise DatasetError(403 if response.status_code in (400, 401, 403, 404) else 503,
                                       "video_unavailable", "Video belum dapat dimuat.")
                size, digest = 0, hashlib.sha256()
                with target.open("xb") as output:
                    for block in response.iter_bytes(65536):
                        size += len(block)
                        if size > self.settings.playback_max_bytes:
                            raise DatasetError(413, "video_too_large", "Video melebihi batas pemutaran.")
                        digest.update(block)
                        output.write(block)
                if not size or size != row["size_bytes"] or digest.hexdigest() != row["source_sha256"]:
                    raise DatasetError(422, "video_source_changed", "Sumber video tidak sesuai rekaman kontribusi.")
        except httpx.HTTPError:
            raise DatasetError(503, "video_unavailable", "Video belum dapat dimuat.", True) from None

    def video_access(self, row, token):
        expected = self.video_reference(row)
        result = self.request("POST", "/storage/v1/object/sign/" + BUCKET + "/" + expected, token=token,
                              json={"expiresIn": self.settings.signed_url_seconds}).json()
        signed = result.get("signedURL") or result.get("signedUrl")
        if not isinstance(signed, str):
            raise DatasetError(503, "invalid_upstream_response", "Respons layanan tidak valid.")
        url = urljoin(self.settings.supabase_url + "/storage/v1/", signed.lstrip("/"))
        if signed.startswith("/object/"):
            url = self.settings.supabase_url + "/storage/v1" + signed
        parsed, base = urlsplit(url), urlsplit(self.settings.supabase_url)
        if (parsed.scheme, parsed.netloc) != (base.scheme, base.netloc) or parsed.username:
            raise DatasetError(503, "remote_url_rejected", "URL video di luar layanan Supabase yang dikonfigurasi ditolak.")
        return {"url": url, "expires_in": self.settings.signed_url_seconds}
