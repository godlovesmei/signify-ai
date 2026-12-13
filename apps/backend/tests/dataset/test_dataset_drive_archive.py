"""Hermetic tests for Google Drive raw video auto-backup, fail-closed purge, and folder init."""
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import parse_qs
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient

from app.config.dataset_settings import DatasetSettings
from app.services.dataset_drive_archive import (
    DatasetDriveArchiver,
    GOOGLE_DRIVE_FILES_URL,
    GOOGLE_DRIVE_FOLDER_MIME,
    GOOGLE_DRIVE_UPLOAD_URL,
    GOOGLE_TOKEN_URL,
)
from app.services.dataset_errors import DatasetError
from app.services.dataset_exports import DatasetExporter
from app.services.dataset_gateway import BUCKET, DatasetGateway, PREPROCESSED_BUCKET
from app.services.dataset_preprocessing import DatasetPreprocessor
from dataset_main import create_app
from scripts import init_google_drive_folder


ROOT_FOLDER_ID = "1SignifyRootFolderID12345"
SECRET_CLIENT_SECRET = "synthetic-google-client-secret-value"
SECRET_REFRESH_TOKEN = "synthetic-google-refresh-token-value"


class FakeGoogleDrive:
    """In-memory Google OAuth2 + Drive API v3 stub supporting resumable chunked uploads."""

    def __init__(self, *, root_folder_id: str | None = ROOT_FOLDER_ID):
        self.token_calls = 0
        self.upload_inits = 0
        self.upload_chunks = 0
        self.deleted_files: list[str] = []
        self.files: dict[str, dict] = {}
        self.sessions: dict[str, dict] = {}
        self.fail_next_drive_status: int | None = None
        self.force_401_once = False
        self.corrupt_sha_on_finalize = False
        self.override_upload_location: str | None = None
        self._id_counter = 0
        if root_folder_id:
            self.files[root_folder_id] = {
                "id": root_folder_id,
                "name": "Signify-AI-Raw-Videos",
                "mimeType": GOOGLE_DRIVE_FOLDER_MIME,
                "trashed": False,
                "parents": [],
                "appProperties": {"signify_app": "signify-ai", "signify_role": "raw_video_archive_root"},
                "webViewLink": f"https://drive.google.com/drive/folders/{root_folder_id}",
            }

    def _next_id(self, prefix: str) -> str:
        self._id_counter += 1
        return f"1{prefix}SyntheticID{self._id_counter:06d}"

    def __call__(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url == GOOGLE_TOKEN_URL and request.method == "POST":
            # Credentials must be in POST body, never URL query string.
            assert not request.url.query
            form = parse_qs(request.read().decode("utf-8"))
            assert form.get("grant_type") == ["refresh_token"]
            assert form.get("client_secret") == [SECRET_CLIENT_SECRET]
            assert form.get("refresh_token") == [SECRET_REFRESH_TOKEN]
            self.token_calls += 1
            return httpx.Response(200, json={"access_token": f"access-tok-{self.token_calls}", "expires_in": 3600})

        if self.fail_next_drive_status is not None:
            return httpx.Response(self.fail_next_drive_status, json={"error": {"message": "injected failure"}})

        if self.force_401_once:
            self.force_401_once = False
            return httpx.Response(401, json={"error": {"message": "expired"}})

        assert request.headers.get("authorization", "").startswith("Bearer access-tok-")

        # Resumable upload initiation
        if request.method == "POST" and url.startswith(GOOGLE_DRIVE_UPLOAD_URL):
            self.upload_inits += 1
            if self.override_upload_location is not None:
                return httpx.Response(200, headers={"Location": self.override_upload_location})
            metadata = json.loads(request.read())
            total = int(request.headers["x-upload-content-length"])
            mime = request.headers["x-upload-content-type"]
            session_id = f"sess-{self.upload_inits}"
            self.sessions[session_id] = {
                "metadata": metadata,
                "total": total,
                "mime": mime,
                "buffer": bytearray(),
            }
            location = f"{GOOGLE_DRIVE_UPLOAD_URL}?uploadType=resumable&upload_id={session_id}"
            return httpx.Response(200, headers={"Location": location})

        # Resumable upload chunk PUT
        if request.method == "PUT" and url.startswith(GOOGLE_DRIVE_UPLOAD_URL):
            self.upload_chunks += 1
            session_id = request.url.params.get("upload_id", "")
            session = self.sessions[session_id]
            chunk = request.read()
            content_range = request.headers["content-range"]
            match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", content_range)
            assert match is not None
            start, end, total = int(match.group(1)), int(match.group(2)), int(match.group(3))
            assert start == len(session["buffer"])
            assert end == start + len(chunk) - 1
            assert total == session["total"]
            session["buffer"].extend(chunk)
            if len(session["buffer"]) < total:
                return httpx.Response(308, headers={"Range": f"bytes=0-{end}"})
            raw = bytes(session["buffer"])
            sha = "0" * 64 if self.corrupt_sha_on_finalize else hashlib.sha256(raw).hexdigest()
            fid = self._next_id("File")
            meta = session["metadata"]
            record = {
                "id": fid,
                "name": meta["name"],
                "mimeType": session["mime"],
                "parents": meta.get("parents", []),
                "appProperties": meta.get("appProperties", {}),
                "size": str(len(raw)),
                "sha256Checksum": sha,
                "trashed": False,
                "content": raw,
            }
            self.files[fid] = record
            return httpx.Response(200, json={
                "id": fid,
                "name": record["name"],
                "size": record["size"],
                "sha256Checksum": record["sha256Checksum"],
            })

        # Files list
        if request.method == "GET" and request.url.path == "/drive/v3/files":
            q = request.url.params.get("q", "")
            matched = []
            for entry in self.files.values():
                if entry.get("trashed"):
                    continue
                if "signify_role" in q:
                    if entry.get("mimeType") != GOOGLE_DRIVE_FOLDER_MIME:
                        continue
                    if entry.get("appProperties", {}).get("signify_role") != "raw_video_archive_root":
                        continue
                elif "signify_contribution_id" in q:
                    m = re.search(r"value='([^']+)'", q)
                    if not m or entry.get("appProperties", {}).get("signify_contribution_id") != m.group(1):
                        continue
                elif "in parents" in q:
                    parent_match = re.search(r"'([^']+)' in parents", q)
                    name_match = re.search(r"name = '([^']+)'", q)
                    if not parent_match or parent_match.group(1) not in entry.get("parents", []):
                        continue
                    if name_match and entry.get("name") != name_match.group(1):
                        continue
                    if entry.get("mimeType") != GOOGLE_DRIVE_FOLDER_MIME:
                        continue
                matched.append({k: v for k, v in entry.items() if k != "content"})
            return httpx.Response(200, json={"files": matched})

        # Create folder
        if request.method == "POST" and request.url.path == "/drive/v3/files":
            body = json.loads(request.read())
            for parent in body.get("parents", []):
                if parent not in self.files:
                    return httpx.Response(404, json={"error": {"message": "parent not found"}})
            fid = self._next_id("Folder")
            entry = {
                "id": fid,
                "name": body["name"],
                "mimeType": body["mimeType"],
                "parents": body.get("parents", []),
                "appProperties": body.get("appProperties", {}),
                "trashed": False,
                "webViewLink": f"https://drive.google.com/drive/folders/{fid}",
            }
            self.files[fid] = entry
            return httpx.Response(200, json=entry)

        # Get / Delete file by ID
        if request.url.path.startswith("/drive/v3/files/"):
            fid = request.url.path.rsplit("/", 1)[-1]
            if request.method == "GET":
                entry = self.files.get(fid)
                if not entry:
                    return httpx.Response(404, json={"error": {"message": "not found"}})
                return httpx.Response(200, json={k: v for k, v in entry.items() if k != "content"})
            if request.method == "DELETE":
                self.deleted_files.append(fid)
                self.files.pop(fid, None)
                return httpx.Response(204)

        raise AssertionError(f"Unexpected Google Drive request: {request.method} {url}")


def _drive_settings(tmp_path: Path, **overrides) -> DatasetSettings:
    defaults = dict(
        _env_file=None,
        anon_key="synthetic-public",
        service_role_key="synthetic-service",
        jwt_hs256_secret="synthetic-jwt-secret-at-least-32-chars",
        idempotency_secret="synthetic-idempotency-secret-at-least-32",
        work_dir=tmp_path,
        google_client_id="synthetic-client-id.apps.googleusercontent.com",
        google_client_secret=SECRET_CLIENT_SECRET,
        google_refresh_token=SECRET_REFRESH_TOKEN,
        google_drive_folder_id=ROOT_FOLDER_ID,
    )
    defaults.update(overrides)
    return DatasetSettings(**defaults)


def test_settings_reads_vercel_google_env_vars_and_redacts_secrets(tmp_path, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "vercel-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", SECRET_CLIENT_SECRET)
    monkeypatch.setenv("GOOGLE_REFRESH_TOKEN", SECRET_REFRESH_TOKEN)
    monkeypatch.setenv("GOOGLE_DRIVE_FOLDER_ID", f"  {ROOT_FOLDER_ID}  ")

    settings = DatasetSettings(_env_file=None, work_dir=tmp_path)
    assert settings.google_client_id == "vercel-client-id.apps.googleusercontent.com"
    assert settings.google_drive_folder_id == ROOT_FOLDER_ID
    assert settings.google_drive_any_configured is True
    assert settings.google_drive_oauth_ready is True
    assert settings.google_drive_ready is True
    rendered = repr(settings)
    assert SECRET_CLIENT_SECRET not in rendered
    assert SECRET_REFRESH_TOKEN not in rendered

    # Partial config (folder ID missing) stays non-crashing at startup, but marks incomplete.
    monkeypatch.delenv("GOOGLE_DRIVE_FOLDER_ID")
    partial = DatasetSettings(_env_file=None, work_dir=tmp_path)
    assert partial.google_drive_any_configured is True
    assert partial.google_drive_oauth_ready is True
    assert partial.google_drive_ready is False

    # Malformed or untrusted folder IDs/URLs are rejected; canonical forms normalize cleanly.
    for valid_folder in (
        ROOT_FOLDER_ID,
        f'"{ROOT_FOLDER_ID}"',
        f"'{ROOT_FOLDER_ID}'",
        f"GOOGLE_DRIVE_FOLDER_ID={ROOT_FOLDER_ID}",
        f"https://drive.google.com/drive/folders/{ROOT_FOLDER_ID}",
        f"https://drive.google.com/drive/u/0/folders/{ROOT_FOLDER_ID}?usp=sharing",
    ):
        normalized = DatasetSettings(_env_file=None, work_dir=tmp_path, google_drive_folder_id=valid_folder)
        assert normalized.google_drive_folder_id == ROOT_FOLDER_ID

    for invalid_folder in (
        "../evil' or 1=1",
        f"https://evil.example/drive/folders/{ROOT_FOLDER_ID}",
        f"http://drive.google.com/drive/folders/{ROOT_FOLDER_ID}",
    ):
        with pytest.raises(ValueError):
            DatasetSettings(_env_file=None, work_dir=tmp_path, google_drive_folder_id=invalid_folder)


def test_drive_archiver_token_refresh_caching_and_401_retry(tmp_path):
    drive = FakeGoogleDrive()
    settings = _drive_settings(tmp_path)
    archiver = DatasetDriveArchiver(settings, transport=httpx.MockTransport(drive))
    try:
        info1 = archiver.verify_folder_access()
        assert info1.folder_id == ROOT_FOLDER_ID
        assert drive.token_calls == 1

        # Cached token reused on second call.
        info2 = archiver.verify_folder_access()
        assert info2.folder_id == ROOT_FOLDER_ID
        assert drive.token_calls == 1

        # 401 triggers single token refresh and succeeds.
        drive.force_401_once = True
        info3 = archiver.verify_folder_access()
        assert info3.folder_id == ROOT_FOLDER_ID
        assert drive.token_calls == 2
    finally:
        archiver.close()


def test_init_google_drive_folder_cli_creates_once_reuses_and_never_prints_secrets(tmp_path, monkeypatch, capsys):
    drive = FakeGoogleDrive(root_folder_id=None)
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cli-client.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", SECRET_CLIENT_SECRET)
    monkeypatch.setenv("GOOGLE_REFRESH_TOKEN", SECRET_REFRESH_TOKEN)
    monkeypatch.delenv("GOOGLE_DRIVE_FOLDER_ID", raising=False)

    transport = httpx.MockTransport(drive)
    rc1 = init_google_drive_folder.run_init(["--folder-name", "Signify-AI-Raw-Videos"], transport=transport)
    out1 = capsys.readouterr()
    assert rc1 == 0
    assert "Created new app-owned folder" in out1.out
    assert SECRET_CLIENT_SECRET not in out1.out + out1.err
    assert SECRET_REFRESH_TOKEN not in out1.out + out1.err
    match = re.search(r"Value:\s+([A-Za-z0-9_-]+)", out1.out)
    assert match is not None
    created_id = match.group(1)

    # Second run reuses existing app-owned folder instead of duplicating.
    rc2 = init_google_drive_folder.run_init(["--folder-name", "Signify-AI-Raw-Videos"], transport=transport)
    out2 = capsys.readouterr()
    assert rc2 == 0
    assert "Reused existing app-owned folder" in out2.out
    assert f"Value: {created_id}" in out2.out

    # Verify-only mode succeeds when GOOGLE_DRIVE_FOLDER_ID is provided via --env-file.
    env_file = tmp_path / "drive.env"
    env_file.write_text(f"GOOGLE_DRIVE_FOLDER_ID={created_id}\n", encoding="utf-8")
    rc3 = init_google_drive_folder.run_init(["--env-file", str(env_file), "--verify-only"], transport=transport)
    out3 = capsys.readouterr()
    assert rc3 == 0
    assert "Verified existing accessible folder" in out3.out


def test_chunked_resumable_upload_integrity_and_idempotency(tmp_path):
    drive = FakeGoogleDrive()
    settings = _drive_settings(tmp_path, google_drive_upload_chunk_bytes=256 * 1024)
    video_bytes = b"WEBM-CHUNK-TEST-" * 38400  # 614,400 bytes = 2 full 256 KiB chunks + 1 final 88 KiB chunk
    video_sha = hashlib.sha256(video_bytes).hexdigest()
    video_path = tmp_path / "clip.webm"
    video_path.write_bytes(video_bytes)
    cid = str(uuid4())

    archiver = DatasetDriveArchiver(settings, transport=httpx.MockTransport(drive))
    try:
        first = archiver.archive_raw_video(
            source_path=video_path,
            contribution_id=cid,
            source_sha256=video_sha,
            size_bytes=len(video_bytes),
            mime_type="video/webm;codecs=vp8",
            container="webm",
            label_code="terima_kasih",
            signer_pseudonym="signer_meiske",
        )
        assert first.already_existed is False
        assert first.sha256_checksum == video_sha
        assert first.size_bytes == len(video_bytes)
        assert first.name == f"terima_kasih__signer_meiske__{cid[:8]}__{video_sha[:8]}.webm"
        assert drive.upload_inits == 1
        assert drive.upload_chunks == 3
        stored = drive.files[first.file_id]
        assert stored["content"] == video_bytes
        label_folder_id = stored["parents"][0]
        assert drive.files[label_folder_id]["name"] == "terima_kasih"
        assert drive.files[label_folder_id]["parents"] == [ROOT_FOLDER_ID]

        # Second call is idempotent (no new upload).
        second = archiver.archive_raw_video(
            source_path=video_path,
            contribution_id=cid,
            source_sha256=video_sha,
            size_bytes=len(video_bytes),
            mime_type="video/webm",
            label_code="terima_kasih",
            signer_pseudonym="signer_meiske",
        )
        assert second.already_existed is True
        assert second.file_id == first.file_id
        assert drive.upload_inits == 1
    finally:
        archiver.close()


def test_security_guards_reject_untrusted_upload_url_checksum_mismatch_and_symlink(tmp_path):
    drive = FakeGoogleDrive()
    settings = _drive_settings(tmp_path)
    video_bytes = b"secure-raw-video-content"
    video_sha = hashlib.sha256(video_bytes).hexdigest()
    video_path = tmp_path / "video.webm"
    video_path.write_bytes(video_bytes)
    symlink_path = tmp_path / "link.webm"
    symlink_path.symlink_to(video_path)
    cid = str(uuid4())

    archiver = DatasetDriveArchiver(settings, transport=httpx.MockTransport(drive))
    try:
        # Symlink source rejected.
        with pytest.raises(DatasetError) as exc_sym:
            archiver.archive_raw_video(
                source_path=symlink_path,
                contribution_id=cid,
                source_sha256=video_sha,
                size_bytes=len(video_bytes),
            )
        assert exc_sym.value.code == "drive_source_invalid"

        # Untrusted resumable upload Location rejected (SSRF / token exfiltration defense).
        drive.override_upload_location = "https://evil.example/upload/drive/v3/files?upload_id=1"
        with pytest.raises(DatasetError) as exc_url:
            archiver.archive_raw_video(
                source_path=video_path,
                contribution_id=cid,
                source_sha256=video_sha,
                size_bytes=len(video_bytes),
            )
        assert exc_url.value.code == "drive_upload_url_rejected"
        assert drive.upload_chunks == 0

        # Server checksum mismatch fails closed and deletes corrupt remote file.
        drive.override_upload_location = None
        drive.corrupt_sha_on_finalize = True
        with pytest.raises(DatasetError) as exc_sha:
            archiver.archive_raw_video(
                source_path=video_path,
                contribution_id=cid,
                source_sha256=video_sha,
                size_bytes=len(video_bytes),
            )
        assert exc_sha.value.code == "drive_archive_integrity_mismatch"
        assert len(drive.deleted_files) == 1
    finally:
        archiver.close()


class _StubInspector:
    """Writes valid minimal JPEG frames so preprocessing tests run without local ffmpeg."""

    def extract_standardized_frames(self, _source: Path, frames_dir: Path):
        frames_dir.mkdir(parents=True, exist_ok=True)
        minimal_jpg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
        for idx in range(1, 16):
            (frames_dir / f"frame_{idx:04d}.jpg").write_bytes(minimal_jpg)

    def inspect_frame(self, _frame_path: Path):
        return {"width": 640, "height": 360}


def test_preprocessing_auto_backs_up_raw_and_export_purge_uses_fast_path(tmp_path):
    raw_bytes = b"approved-bisindo-raw-video-bytes" * 100
    raw_sha = hashlib.sha256(raw_bytes).hexdigest()
    cid = str(uuid4())
    uid = str(uuid4())
    export_id = str(uuid4())
    raw_path = f"{uid}/{cid}/video"

    state = {
        "objects": {f"{BUCKET}/{raw_path}": raw_bytes},
        "events": [],
        "raw_downloads": 0,
    }

    def supa_handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == f"/storage/v1/object/{BUCKET}/{raw_path}" and request.method == "GET":
            state["raw_downloads"] += 1
            return httpx.Response(200, content=state["objects"][f"{BUCKET}/{raw_path}"])
        if path.startswith(f"/storage/v1/object/{PREPROCESSED_BUCKET}/"):
            rel = path.split("/storage/v1/object/", 1)[1]
            if request.method == "POST":
                state["objects"][rel] = request.read()
                return httpx.Response(200, json={})
            return httpx.Response(200, content=state["objects"][rel])
        if path == "/rest/v1/rpc/dataset_complete_preprocessing_job":
            state["events"].append("preprocess_completed")
            return httpx.Response(200, json=True)
        if path == "/rest/v1/rpc/dataset_mark_raw_purge_pending":
            return httpx.Response(200, json=[{"contribution_id": cid, "video_object_path": raw_path}])
        if path == f"/storage/v1/object/{BUCKET}" and request.method == "DELETE":
            for prefix in json.loads(request.read())["prefixes"]:
                state["objects"].pop(f"{BUCKET}/{prefix}", None)
            state["events"].append("supabase_raw_deleted")
            return httpx.Response(200, json=[])
        if path == "/rest/v1/rpc/dataset_confirm_raw_purged":
            state["events"].append("confirm_purged")
            return httpx.Response(200, json=True)
        raise AssertionError(f"Unexpected Supabase request: {request.method} {path}")

    settings = _drive_settings(tmp_path, preprocess_min_frames=10)
    drive = FakeGoogleDrive()
    gateway = DatasetGateway(settings, httpx.MockTransport(supa_handle))
    archiver = DatasetDriveArchiver(settings, transport=httpx.MockTransport(drive))
    try:
        preprocessor = DatasetPreprocessor(gateway, _StubInspector(), drive_archiver=archiver)
        ok = preprocessor.process_claimed_job({
            "contribution_id": cid,
            "review_id": str(uuid4()),
            "worker_lease_id": str(uuid4()),
            "preprocess_version": "bisindo.frames.v1",
            "video_bucket_id": BUCKET,
            "video_object_path": raw_path,
            "source_sha256": raw_sha,
            "size_bytes": len(raw_bytes),
            "duration_ms": 2000,
            "width": 640,
            "height": 360,
            "fps": 15.0,
            "mime_type": "video/webm",
            "container": "webm",
            "codec": "vp8",
            "signer_pseudonym": "pseudo_bunga",
            "final_label_id": str(uuid4()),
            "final_label_code": "makan",
            "final_label_display_name": "Makan",
        })
        assert ok is True
        assert drive.upload_inits == 1
        assert state["raw_downloads"] == 1

        # Retention purge uses fast-path metadata verification in Drive (no second raw download or upload).
        exporter = DatasetExporter(gateway, drive_archiver=archiver)
        purged, failed = exporter.run_retention_purge_for_export(
            export_id,
            items_by_cid={
                cid: {
                    "contribution_id": cid,
                    "source_sha256": raw_sha,
                    "metadata_snapshot": {"size_bytes": len(raw_bytes), "label_code": "makan", "signer_pseudonym": "pseudo_bunga"},
                },
            },
        )
        assert (purged, failed) == (1, 0)
        assert drive.upload_inits == 1
        assert state["raw_downloads"] == 1
        assert f"{BUCKET}/{raw_path}" not in state["objects"]
        assert state["events"] == ["preprocess_completed", "supabase_raw_deleted", "confirm_purged"]
    finally:
        archiver.close()
        gateway.close()


def test_export_purge_catchup_backs_up_before_delete_and_fails_closed_on_outage_or_incomplete(tmp_path):
    raw_bytes = b"legacy-ready-video-needing-catchup" * 50
    raw_sha = hashlib.sha256(raw_bytes).hexdigest()
    cid = str(uuid4())
    uid = str(uuid4())
    export_id = str(uuid4())
    raw_path = f"{uid}/{cid}/video"

    state = {
        "objects": {f"{BUCKET}/{raw_path}": raw_bytes},
        "events": [],
        "purge_failures": 0,
        "retention_state": "RETAINED",
    }

    def supa_handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/rest/v1/rpc/dataset_mark_raw_purge_pending":
            state["retention_state"] = "PURGE_PENDING"
            return httpx.Response(200, json=[{"contribution_id": cid, "video_object_path": raw_path}])
        if path == "/rest/v1/dataset_contributions":
            if request.url.params.get("raw_retention_state") == "eq.PURGE_PENDING":
                if state["retention_state"] != "PURGE_PENDING":
                    return httpx.Response(200, json=[])
                return httpx.Response(200, json=[{
                    "id": cid,
                    "video_bucket_id": BUCKET,
                    "video_object_path": raw_path,
                    "size_bytes": len(raw_bytes),
                    "source_sha256": raw_sha,
                    "mime_type": "video/webm",
                    "container": "webm",
                    "signer_pseudonym": "pseudo_meiske",
                    "items": [{
                        "export_id": export_id,
                        "source_sha256": raw_sha,
                        "metadata_snapshot": {"label_code": "halo", "size_bytes": len(raw_bytes)},
                        "export": {"id": export_id, "processing_state": "READY", "verified_at": "2026-12-13T00:00:00Z"},
                    }],
                }])
            return httpx.Response(200, json=[{
                "id": cid,
                "video_bucket_id": BUCKET,
                "video_object_path": raw_path,
                "size_bytes": len(raw_bytes),
                "source_sha256": raw_sha,
                "mime_type": "video/webm",
                "container": "webm",
                "signer_pseudonym": "pseudo_meiske",
                "final_label_id": str(uuid4()),
            }])
        if path == f"/storage/v1/object/{BUCKET}/{raw_path}" and request.method == "GET":
            return httpx.Response(200, content=state["objects"][f"{BUCKET}/{raw_path}"])
        if path == "/rest/v1/rpc/dataset_record_raw_purge_failure":
            state["purge_failures"] += 1
            return httpx.Response(200, json=None)
        if path == f"/storage/v1/object/{BUCKET}" and request.method == "DELETE":
            # Raw video MUST already exist intact in Drive before Supabase deletion runs.
            state["events"].append("supabase_raw_deleted")
            state["objects"].pop(f"{BUCKET}/{raw_path}", None)
            return httpx.Response(200, json=[])
        if path == "/rest/v1/rpc/dataset_confirm_raw_purged":
            state["retention_state"] = "PURGED"
            state["events"].append("confirm_purged")
            return httpx.Response(200, json=True)
        raise AssertionError(f"Unexpected Supabase request: {request.method} {path}")

    # Part A: Incomplete Drive config (GOOGLE_DRIVE_FOLDER_ID empty) fails closed on purge and reports incomplete health.
    incomplete_settings = _drive_settings(tmp_path, google_drive_folder_id="")
    with TestClient(create_app(incomplete_settings, httpx.MockTransport(supa_handle), start_worker=False)) as client:
        health = client.get("/health").json()
        assert health["drive_archive"] == "incomplete"
        purged, failed = client.app.state.dataset_exporter.run_retention_purge_for_export(export_id)
        assert (purged, failed) == (0, 1)
        assert state["purge_failures"] == 1
        assert f"{BUCKET}/{raw_path}" in state["objects"]
        assert state["events"] == []

    # Part B: Drive outage (503) fails closed during recovery; once Drive recovers, catch-up archives THEN deletes raw.
    drive = FakeGoogleDrive()
    drive.fail_next_drive_status = 503
    ready_settings = _drive_settings(tmp_path)
    with TestClient(
        create_app(
            ready_settings,
            httpx.MockTransport(supa_handle),
            start_worker=False,
            drive_transport=httpx.MockTransport(drive),
        )
    ) as client:
        assert client.get("/health").json()["drive_archive"] == "enabled"
        assert client.app.state.dataset_exporter.recover_pending_raw_purges() == 0
        assert f"{BUCKET}/{raw_path}" in state["objects"]

        # Drive recovers -> catch-up uploads to Drive, verifies SHA-256, then deletes Supabase raw.
        drive.fail_next_drive_status = None
        assert client.app.state.dataset_exporter.recover_pending_raw_purges() == 1
        assert drive.upload_inits == 1
        assert f"{BUCKET}/{raw_path}" not in state["objects"]
        assert state["retention_state"] == "PURGED"
        assert state["events"] == ["supabase_raw_deleted", "confirm_purged"]
        archived = [f for f in drive.files.values() if f.get("appProperties", {}).get("signify_contribution_id") == cid]
        assert len(archived) == 1
        assert archived[0]["sha256Checksum"] == raw_sha
        assert archived[0]["content"] == raw_bytes
