"""Fail-closed Google Drive API v3 raw video archiver (OAuth2 refresh token + resumable upload).

Security properties:
- Uses strictly hardcoded Google HTTPS endpoints (no dynamic URL bases, no redirects, trust_env=False).
- Never sends OAuth credentials in URL parameters and never logs secrets or tokens.
- Validates resumable upload session URLs against exact scheme/host/path allow-list.
- Streams files in bounded 256 KiB-aligned chunks to stay safely within serverless RAM limits.
- Verifies Google Drive server-computed SHA-256 checksum and byte size before confirming backup.
"""
from dataclasses import dataclass
import logging
from pathlib import Path
import re
import threading
import time
from urllib.parse import urlsplit
from uuid import UUID
import httpx
from app.config.dataset_settings import DatasetSettings, normalize_google_drive_folder_id, strip_matching_quotes
from app.services.dataset_errors import DatasetError

logger = logging.getLogger(__name__)

GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
GOOGLE_DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
GOOGLE_DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder"
GOOGLE_DRIVE_ROOT_ROLE = "raw_video_archive_root"
GOOGLE_DRIVE_APP_TAG = "signify-ai"

FOLDER_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,128}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
LABEL_CODE_RE = re.compile(r"^[a-z0-9]+(?:_[a-z0-9]+)*$")
SIGNER_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
FOLDER_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}$")

MIME_EXTENSION_ALLOWLIST = {
    "video/webm": ".webm",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-matroska": ".mkv",
}
CONTAINER_EXTENSION_ALLOWLIST = {
    "webm": (".webm", "video/webm"),
    "mp4": (".mp4", "video/mp4"),
    "mov": (".mov", "video/quicktime"),
    "mkv": (".mkv", "video/x-matroska"),
    "matroska": (".mkv", "video/x-matroska"),
}


@dataclass(frozen=True)
class DriveArchiveRecord:
    file_id: str
    name: str
    sha256_checksum: str
    size_bytes: int
    already_existed: bool = False


@dataclass(frozen=True)
class DriveFolderInfo:
    folder_id: str
    name: str
    web_view_link: str
    created: bool


def _escape_drive_query_literal(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "\\'")


def _safe_label_code(value: str | None) -> str:
    candidate = str(value or "").strip().lower()
    return candidate[:64] if LABEL_CODE_RE.fullmatch(candidate) else "unlabeled"


def _safe_signer(value: str | None) -> str:
    candidate = str(value or "").strip()
    return candidate if SIGNER_RE.fullmatch(candidate) else "signer"


def _resolve_media_type(mime_type: str | None, container: str | None) -> tuple[str, str]:
    normalized_mime = str(mime_type or "").split(";", 1)[0].strip().lower()
    if normalized_mime in MIME_EXTENSION_ALLOWLIST:
        return normalized_mime, MIME_EXTENSION_ALLOWLIST[normalized_mime]
    normalized_container = str(container or "").strip().lower()
    if normalized_container in CONTAINER_EXTENSION_ALLOWLIST:
        ext, mapped_mime = CONTAINER_EXTENSION_ALLOWLIST[normalized_container]
        return mapped_mime, ext
    return "application/octet-stream", ".bin"


def _validated_folder_id(folder_id: str) -> str:
    try:
        candidate = normalize_google_drive_folder_id(folder_id)
    except ValueError:
        raise DatasetError(503, "drive_folder_invalid", "ID folder Google Drive tidak valid.") from None
    if not candidate:
        raise DatasetError(503, "drive_folder_invalid", "ID folder Google Drive tidak valid.")
    return candidate


def _validated_sha256(value: str) -> str:
    candidate = str(value or "").strip().lower()
    if not SHA256_RE.fullmatch(candidate):
        raise DatasetError(422, "drive_invalid_checksum", "Checksum SHA-256 sumber tidak valid.")
    return candidate


def _validated_upload_session_url(location: str | None) -> str:
    if not isinstance(location, str) or not location.strip():
        raise DatasetError(503, "drive_upload_session_missing", "Sesi unggahan Google Drive tidak tersedia.", True)
    parsed = urlsplit(location.strip())
    if (
        parsed.scheme != "https"
        or parsed.hostname != "www.googleapis.com"
        or parsed.port not in (None, 443)
        or parsed.username is not None
        or parsed.password is not None
        or not parsed.path.startswith("/upload/drive/v3/files")
    ):
        raise DatasetError(503, "drive_upload_url_rejected", "URL sesi unggahan Google Drive ditolak.")
    return location.strip()


def _parse_json(response: httpx.Response, code: str, message: str) -> dict:
    try:
        payload = response.json()
    except ValueError:
        raise DatasetError(503, code, message) from None
    if not isinstance(payload, dict):
        raise DatasetError(503, code, message)
    return payload


class DatasetDriveArchiver:
    """Archives raw contribution videos into Google Drive with SHA-256 verification."""

    def __init__(self, settings: DatasetSettings, transport=None):
        self.settings = settings
        self.client = httpx.Client(
            timeout=settings.google_drive_timeout_seconds,
            trust_env=False,
            follow_redirects=False,
            transport=transport,
        )
        self._token_lock = threading.Lock()
        self._access_token: str | None = None
        self._access_token_expires_at: float = 0.0
        self._folder_lock = threading.Lock()
        self._label_folder_cache: dict[tuple[str, str], str] = {}

    def close(self):
        self.client.close()

    @property
    def is_configured(self) -> bool:
        return self.settings.google_drive_any_configured

    @property
    def is_oauth_ready(self) -> bool:
        return self.settings.google_drive_oauth_ready

    @property
    def is_ready(self) -> bool:
        return self.settings.google_drive_ready

    @property
    def is_partially_configured(self) -> bool:
        return self.is_configured and not self.is_ready

    @property
    def health_status(self) -> str:
        if self.is_ready:
            return "enabled"
        if self.is_partially_configured:
            return "incomplete"
        return "disabled"

    def _require_oauth(self):
        if not self.is_oauth_ready:
            raise DatasetError(
                503,
                "drive_not_configured",
                "Kredensial OAuth Google Drive belum lengkap (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN).",
            )

    def _require_ready(self) -> str:
        self._require_oauth()
        if not self.settings.google_drive_folder_id:
            raise DatasetError(
                503,
                "drive_folder_not_configured",
                "GOOGLE_DRIVE_FOLDER_ID belum dikonfigurasi; arsip mentah ditahan agar tidak terhapus.",
            )
        return _validated_folder_id(self.settings.google_drive_folder_id)

    def _get_access_token(self, *, force_refresh: bool = False) -> str:
        self._require_oauth()
        with self._token_lock:
            now = time.monotonic()
            if not force_refresh and self._access_token and now < self._access_token_expires_at:
                return self._access_token

            # Credentials stay in POST form body over HTTPS; never placed in URL query params or logs.
            try:
                response = self.client.post(
                    GOOGLE_TOKEN_URL,
                    data={
                        "client_id": self.settings.google_client_id,
                        "client_secret": strip_matching_quotes(self.settings.google_client_secret.get_secret_value()),
                        "refresh_token": strip_matching_quotes(self.settings.google_refresh_token.get_secret_value()),
                        "grant_type": "refresh_token",
                    },
                )
            except httpx.HTTPError:
                raise DatasetError(503, "drive_token_unavailable", "Layanan token Google Drive belum dapat dijangkau.", True) from None

            if response.is_redirect or response.status_code != 200:
                logger.warning("google_drive_token_refresh_failed status=%s", response.status_code)
                raise DatasetError(
                    503,
                    "drive_auth_failed",
                    "Gagal memperbarui akses Google Drive; periksa kredensial OAuth dan refresh token.",
                    retryable=response.status_code >= 500 or response.status_code == 429,
                )

            try:
                payload = response.json()
            except ValueError:
                raise DatasetError(503, "drive_token_invalid", "Respons token Google Drive tidak valid.") from None

            access_token = payload.get("access_token") if isinstance(payload, dict) else None
            expires_in = payload.get("expires_in", 3600) if isinstance(payload, dict) else 3600
            if not isinstance(access_token, str) or not access_token.strip():
                raise DatasetError(503, "drive_token_invalid", "Access token Google Drive tidak ditemukan.")
            try:
                ttl = max(60.0, float(expires_in) - 60.0)
            except (TypeError, ValueError):
                ttl = 300.0

            self._access_token = access_token.strip()
            self._access_token_expires_at = now + ttl
            return self._access_token

    def _drive_request(
        self,
        method: str,
        url: str,
        *,
        allow_retry_auth: bool = True,
        allow_308: bool = False,
        **kwargs,
    ) -> httpx.Response:
        token = self._get_access_token()
        extra_headers = dict(kwargs.pop("headers", {}) or {})
        extra_headers["Authorization"] = f"Bearer {token}"
        try:
            response = self.client.request(method, url, headers=extra_headers, **kwargs)
        except httpx.HTTPError:
            raise DatasetError(503, "drive_unavailable", "Layanan Google Drive belum dapat dijangkau.", True) from None

        if response.status_code == 401 and allow_retry_auth:
            token = self._get_access_token(force_refresh=True)
            extra_headers["Authorization"] = f"Bearer {token}"
            try:
                response = self.client.request(method, url, headers=extra_headers, **kwargs)
            except httpx.HTTPError:
                raise DatasetError(503, "drive_unavailable", "Layanan Google Drive belum dapat dijangkau.", True) from None

        if response.is_redirect and not (allow_308 and response.status_code == 308):
            raise DatasetError(503, "drive_redirect_rejected", "Pengalihan dari Google Drive ditolak.")
        return response

    def ensure_root_folder(self, folder_name: str = "Signify-AI-Raw-Videos") -> DriveFolderInfo:
        """Create (or idempotently reuse) the app-owned root folder under drive.file scope."""
        self._require_oauth()
        clean_name = str(folder_name or "").strip()
        if not FOLDER_NAME_RE.fullmatch(clean_name):
            raise DatasetError(422, "drive_folder_name_invalid", "Nama folder Google Drive tidak valid.")

        query = (
            f"mimeType = '{GOOGLE_DRIVE_FOLDER_MIME}' and trashed = false "
            f"and appProperties has {{ key='signify_role' and value='{GOOGLE_DRIVE_ROOT_ROLE}' }}"
        )
        list_resp = self._drive_request(
            "GET",
            GOOGLE_DRIVE_FILES_URL,
            params={
                "q": query,
                "spaces": "drive",
                "pageSize": "5",
                "fields": "files(id,name,webViewLink,trashed)",
            },
        )
        if list_resp.status_code != 200:
            logger.warning("google_drive_list_root_failed status=%s", list_resp.status_code)
            raise DatasetError(
                503,
                "drive_init_failed",
                "Gagal memeriksa folder Google Drive yang ada.",
                retryable=list_resp.status_code >= 500 or list_resp.status_code == 429,
            )
        list_body = _parse_json(list_resp, "drive_init_invalid", "Respons Google Drive tidak valid.")
        files = list_body.get("files")
        if isinstance(files, list) and files:
            existing = files[0]
            folder_id = _validated_folder_id(existing.get("id", ""))
            return DriveFolderInfo(
                folder_id=folder_id,
                name=str(existing.get("name") or clean_name),
                web_view_link=str(existing.get("webViewLink") or f"https://drive.google.com/drive/folders/{folder_id}"),
                created=False,
            )

        create_resp = self._drive_request(
            "POST",
            GOOGLE_DRIVE_FILES_URL,
            params={"fields": "id,name,webViewLink"},
            json={
                "name": clean_name,
                "mimeType": GOOGLE_DRIVE_FOLDER_MIME,
                "description": "Signify AI verified BISINDO raw video archive (managed automatically).",
                "appProperties": {
                    "signify_app": GOOGLE_DRIVE_APP_TAG,
                    "signify_role": GOOGLE_DRIVE_ROOT_ROLE,
                },
            },
        )
        if create_resp.status_code not in (200, 201):
            logger.warning("google_drive_create_root_failed status=%s", create_resp.status_code)
            raise DatasetError(
                503,
                "drive_init_failed",
                "Gagal membuat folder root arsip di Google Drive.",
                retryable=create_resp.status_code >= 500 or create_resp.status_code == 429,
            )
        created = _parse_json(create_resp, "drive_init_invalid", "Respons pembuatan folder Google Drive tidak valid.")
        folder_id = _validated_folder_id(created.get("id", ""))
        return DriveFolderInfo(
            folder_id=folder_id,
            name=str(created.get("name") or clean_name),
            web_view_link=str(created.get("webViewLink") or f"https://drive.google.com/drive/folders/{folder_id}"),
            created=True,
        )

    def verify_folder_access(self, folder_id: str | None = None) -> DriveFolderInfo:
        """Verify that the configured folder exists, is not trashed, and is accessible by this app."""
        self._require_oauth()
        target_id = _validated_folder_id(folder_id or self.settings.google_drive_folder_id)
        resp = self._drive_request(
            "GET",
            f"{GOOGLE_DRIVE_FILES_URL}/{target_id}",
            params={"fields": "id,name,mimeType,trashed,webViewLink"},
        )
        if resp.status_code == 404:
            raise DatasetError(
                503,
                "drive_folder_inaccessible",
                "Folder Google Drive tidak ditemukan atau tidak dibuat oleh aplikasi ini (scope drive.file).",
            )
        if resp.status_code != 200:
            logger.warning("google_drive_verify_folder_failed status=%s", resp.status_code)
            raise DatasetError(
                503,
                "drive_folder_inaccessible",
                "Folder Google Drive tidak dapat diakses.",
                retryable=resp.status_code >= 500 or resp.status_code == 429,
            )
        body = _parse_json(resp, "drive_folder_invalid", "Respons verifikasi folder Google Drive tidak valid.")
        if body.get("trashed") is True or body.get("mimeType") != GOOGLE_DRIVE_FOLDER_MIME:
            raise DatasetError(503, "drive_folder_invalid", "Target Google Drive bukan folder aktif yang valid.")
        return DriveFolderInfo(
            folder_id=target_id,
            name=str(body.get("name") or target_id),
            web_view_link=str(body.get("webViewLink") or f"https://drive.google.com/drive/folders/{target_id}"),
            created=False,
        )

    def _ensure_label_folder(self, root_folder_id: str, label_code: str) -> str:
        safe_label = _safe_label_code(label_code)
        cache_key = (root_folder_id, safe_label)
        with self._folder_lock:
            cached = self._label_folder_cache.get(cache_key)
            if cached:
                return cached

            escaped_root = _escape_drive_query_literal(root_folder_id)
            escaped_label = _escape_drive_query_literal(safe_label)
            query = (
                f"'{escaped_root}' in parents and mimeType = '{GOOGLE_DRIVE_FOLDER_MIME}' "
                f"and trashed = false and name = '{escaped_label}'"
            )
            list_resp = self._drive_request(
                "GET",
                GOOGLE_DRIVE_FILES_URL,
                params={"q": query, "spaces": "drive", "pageSize": "5", "fields": "files(id,name)"},
            )
            if list_resp.status_code != 200:
                logger.warning("google_drive_label_folder_list_failed status=%s", list_resp.status_code)
                raise DatasetError(
                    503,
                    "drive_folder_lookup_failed",
                    "Gagal mencari subfolder label di Google Drive.",
                    retryable=list_resp.status_code >= 500 or list_resp.status_code == 429,
                )
            list_body = _parse_json(list_resp, "drive_folder_lookup_failed", "Respons pencarian subfolder Google Drive tidak valid.")
            files = list_body.get("files")
            if isinstance(files, list) and files:
                folder_id = _validated_folder_id(files[0].get("id", ""))
                self._label_folder_cache[cache_key] = folder_id
                return folder_id

            create_resp = self._drive_request(
                "POST",
                GOOGLE_DRIVE_FILES_URL,
                params={"fields": "id,name"},
                json={
                    "name": safe_label,
                    "mimeType": GOOGLE_DRIVE_FOLDER_MIME,
                    "parents": [root_folder_id],
                    "appProperties": {
                        "signify_app": GOOGLE_DRIVE_APP_TAG,
                        "signify_label_code": safe_label,
                    },
                },
            )
            if create_resp.status_code == 404:
                raise DatasetError(
                    503,
                    "drive_folder_inaccessible",
                    "Folder root GOOGLE_DRIVE_FOLDER_ID tidak dapat diakses oleh scope drive.file.",
                )
            if create_resp.status_code not in (200, 201):
                logger.warning("google_drive_label_folder_create_failed status=%s", create_resp.status_code)
                raise DatasetError(
                    503,
                    "drive_folder_create_failed",
                    "Gagal membuat subfolder label di Google Drive.",
                    retryable=create_resp.status_code >= 500 or create_resp.status_code == 429,
                )
            created_body = _parse_json(create_resp, "drive_folder_create_failed", "Respons pembuatan subfolder Google Drive tidak valid.")
            folder_id = _validated_folder_id(created_body.get("id", ""))
            self._label_folder_cache[cache_key] = folder_id
            return folder_id

    def _get_file_integrity(self, file_id: str) -> dict:
        clean_id = _validated_folder_id(file_id)
        resp = self._drive_request(
            "GET",
            f"{GOOGLE_DRIVE_FILES_URL}/{clean_id}",
            params={"fields": "id,name,size,sha256Checksum,trashed"},
        )
        if resp.status_code != 200:
            raise DatasetError(503, "drive_verify_failed", "Gagal memverifikasi integritas file di Google Drive.", True)
        body = _parse_json(resp, "drive_verify_failed", "Respons verifikasi file Google Drive tidak valid.")
        if body.get("trashed") is True:
            raise DatasetError(503, "drive_verify_failed", "File arsip Google Drive tidak ditemukan saat verifikasi.")
        return body

    def _delete_corrupt_file_best_effort(self, file_id: str):
        if not FOLDER_ID_RE.fullmatch(str(file_id or "")):
            return
        try:
            self._drive_request("DELETE", f"{GOOGLE_DRIVE_FILES_URL}/{file_id}", allow_retry_auth=False)
        except DatasetError:
            logger.warning("google_drive_corrupt_cleanup_failed file_id=%s", file_id)

    def find_archived_video(
        self,
        contribution_id: str | UUID,
        *,
        expected_sha256: str,
        expected_size: int | None = None,
    ) -> DriveArchiveRecord | None:
        """Check whether an intact archived copy already exists in Google Drive."""
        self._require_ready()
        cid = str(UUID(str(contribution_id)))
        sha256 = _validated_sha256(expected_sha256)
        query = (
            f"trashed = false and appProperties has {{ key='signify_contribution_id' and value='{cid}' }}"
        )
        resp = self._drive_request(
            "GET",
            GOOGLE_DRIVE_FILES_URL,
            params={
                "q": query,
                "spaces": "drive",
                "pageSize": "10",
                "fields": "files(id,name,size,sha256Checksum,trashed)",
            },
        )
        if resp.status_code != 200:
            logger.warning("google_drive_find_failed contribution_id=%s status=%s", cid, resp.status_code)
            raise DatasetError(
                503,
                "drive_lookup_failed",
                "Gagal memeriksa arsip video mentah di Google Drive.",
                retryable=resp.status_code >= 500 or resp.status_code == 429,
            )
        body = _parse_json(resp, "drive_lookup_failed", "Respons pencarian arsip Google Drive tidak valid.")
        files = body.get("files")
        if not isinstance(files, list):
            return None
        for entry in files:
            if not isinstance(entry, dict) or entry.get("trashed") is True:
                continue
            remote_sha = str(entry.get("sha256Checksum") or "").strip().lower()
            try:
                remote_size = int(entry.get("size") or 0)
            except (TypeError, ValueError):
                remote_size = 0
            if remote_sha == sha256 and (expected_size is None or remote_size == int(expected_size)):
                return DriveArchiveRecord(
                    file_id=_validated_folder_id(entry.get("id", "")),
                    name=str(entry.get("name") or ""),
                    sha256_checksum=remote_sha,
                    size_bytes=remote_size,
                    already_existed=True,
                )
        return None

    def archive_raw_video(
        self,
        *,
        source_path: Path,
        contribution_id: str | UUID,
        source_sha256: str,
        size_bytes: int,
        mime_type: str | None = None,
        container: str | None = None,
        label_code: str | None = None,
        signer_pseudonym: str | None = None,
    ) -> DriveArchiveRecord:
        """Idempotently stream a verified raw video to Google Drive and confirm server SHA-256."""
        root_folder_id = self._require_ready()
        cid = str(UUID(str(contribution_id)))
        sha256 = _validated_sha256(source_sha256)
        if not isinstance(source_path, Path) or source_path.is_symlink() or not source_path.is_file():
            raise DatasetError(422, "drive_source_invalid", "Sumber video mentah untuk arsip tidak valid.")
        actual_size = source_path.stat().st_size
        if actual_size <= 0 or actual_size != int(size_bytes) or actual_size > self.settings.playback_max_bytes:
            raise DatasetError(422, "drive_source_size_invalid", "Ukuran video mentah tidak sesuai catatan integritas.")

        existing = self.find_archived_video(cid, expected_sha256=sha256, expected_size=actual_size)
        if existing is not None:
            return existing

        safe_label = _safe_label_code(label_code)
        safe_signer = _safe_signer(signer_pseudonym)
        resolved_mime, ext = _resolve_media_type(mime_type, container)
        parent_folder_id = self._ensure_label_folder(root_folder_id, safe_label)
        filename = f"{safe_label}__{safe_signer}__{cid[:8]}__{sha256[:8]}{ext}"

        metadata = {
            "name": filename,
            "parents": [parent_folder_id],
            "description": f"Signify AI raw BISINDO video contribution {cid} (label={safe_label}, sha256={sha256})",
            "appProperties": {
                "signify_app": GOOGLE_DRIVE_APP_TAG,
                "signify_contribution_id": cid,
                "signify_source_sha256": sha256,
                "signify_label_code": safe_label,
                "signify_signer": safe_signer,
            },
        }
        init_resp = self._drive_request(
            "POST",
            GOOGLE_DRIVE_UPLOAD_URL,
            params={"uploadType": "resumable", "fields": "id,name,size,sha256Checksum"},
            headers={
                "X-Upload-Content-Type": resolved_mime,
                "X-Upload-Content-Length": str(actual_size),
            },
            json=metadata,
        )
        if init_resp.status_code not in (200, 201):
            logger.warning("google_drive_resumable_init_failed contribution_id=%s status=%s", cid, init_resp.status_code)
            raise DatasetError(
                503,
                "drive_upload_init_failed",
                "Gagal memulai sesi unggahan arsip ke Google Drive.",
                retryable=init_resp.status_code >= 500 or init_resp.status_code == 429,
            )

        upload_url = _validated_upload_session_url(init_resp.headers.get("location"))
        chunk_size = int(self.settings.google_drive_upload_chunk_bytes)
        final_body = None
        with source_path.open("rb") as handle:
            offset = 0
            while offset < actual_size:
                chunk = handle.read(chunk_size)
                if not chunk:
                    raise DatasetError(503, "drive_upload_truncated", "Pembacaan berkas video mentah terputus.")
                end = offset + len(chunk) - 1
                is_final = (offset + len(chunk)) == actual_size
                put_resp = self._drive_request(
                    "PUT",
                    upload_url,
                    allow_retry_auth=False,
                    allow_308=not is_final,
                    headers={
                        "Content-Type": resolved_mime,
                        "Content-Range": f"bytes {offset}-{end}/{actual_size}",
                    },
                    content=chunk,
                )
                if not is_final:
                    if put_resp.status_code != 308:
                        logger.warning(
                            "google_drive_chunk_failed contribution_id=%s offset=%s status=%s",
                            cid, offset, put_resp.status_code,
                        )
                        raise DatasetError(
                            503,
                            "drive_upload_chunk_failed",
                            "Pengiriman potongan video ke Google Drive gagal.",
                            retryable=put_resp.status_code >= 500 or put_resp.status_code == 429,
                        )
                else:
                    if put_resp.status_code not in (200, 201):
                        logger.warning(
                            "google_drive_finalize_failed contribution_id=%s status=%s",
                            cid, put_resp.status_code,
                        )
                        raise DatasetError(
                            503,
                            "drive_upload_failed",
                            "Penyelesaian unggahan arsip ke Google Drive gagal.",
                            retryable=put_resp.status_code >= 500 or put_resp.status_code == 429,
                        )
                    try:
                        final_body = put_resp.json()
                    except ValueError:
                        raise DatasetError(503, "drive_upload_invalid_response", "Respons Google Drive tidak valid.") from None
                offset += len(chunk)

        if not isinstance(final_body, dict) or not final_body.get("id"):
            raise DatasetError(503, "drive_upload_invalid_response", "ID berkas Google Drive tidak ditemukan setelah unggahan.")

        file_id = _validated_folder_id(final_body["id"])
        remote_sha = str(final_body.get("sha256Checksum") or "").strip().lower()
        remote_size_raw = final_body.get("size")
        if not remote_sha or remote_size_raw is None:
            verified = self._get_file_integrity(file_id)
            remote_sha = str(verified.get("sha256Checksum") or "").strip().lower()
            remote_size_raw = verified.get("size")
            final_body = verified

        try:
            remote_size = int(remote_size_raw or 0)
        except (TypeError, ValueError):
            remote_size = 0

        if remote_sha != sha256 or remote_size != actual_size:
            self._delete_corrupt_file_best_effort(file_id)
            raise DatasetError(
                503,
                "drive_archive_integrity_mismatch",
                "Verifikasi checksum SHA-256 arsip Google Drive tidak cocok.",
                retryable=True,
            )

        logger.info("google_drive_raw_archived contribution_id=%s file_id=%s bytes=%s", cid, file_id, remote_size)
        return DriveArchiveRecord(
            file_id=file_id,
            name=str(final_body.get("name") or filename),
            sha256_checksum=remote_sha,
            size_bytes=remote_size,
            already_existed=False,
        )
