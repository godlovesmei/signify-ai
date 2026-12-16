"""Post-approval FFmpeg+Python preprocessing, integrity checks, Admin retry, and worker tests."""
import hashlib
import io
import json
import tarfile
import threading
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from app.config.dataset_settings import DatasetSettings
from app.services.dataset_errors import DatasetError
from app.services.dataset_gateway import BUCKET, PREPROCESSED_BUCKET
from app.services.dataset_media import VideoInspector
from app.services.dataset_preprocessing import DatasetPreprocessor, verify_preprocessed_bundle
from dataset_main import create_app
from test_dataset_api import FFMPEG, FFPROBE, LABEL, SECRET, UID, FakeSupabase, token


def _make_synthetic_video(inspector: VideoInspector, target, *, size="1280x720", fps="30", duration="3"):
    inspector.run_tool(
        FFMPEG,
        [
            "-v", "error", "-cpucount", "1", "-f", "lavfi",
            "-i", f"testsrc2=s={size}:r={fps}",
            "-t", duration, "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8",
            "-threads", "1", "-f", "webm", str(target),
        ],
        target.parent,
        "make-synth-" + target.stem,
        file_limit=20 * 1024 * 1024,
        timeout_seconds=30,
    )
    return target


def test_real_ffmpeg_preprocessing_standardizes_hd_and_portrait_without_upscaling(tmp_path):
    settings = DatasetSettings(
        _env_file=None, work_dir=tmp_path, ffmpeg=FFMPEG, ffprobe=FFPROBE,
        preprocess_short_side_px=360, preprocess_target_fps=15, preprocess_min_frames=10,
    )
    inspector = VideoInspector(settings)

    class _DummyGateway:
        pass

    gw = _DummyGateway()
    gw.settings = settings
    preprocessor = DatasetPreprocessor(gw, inspector)

    # 1. HD landscape 1280x720 @ 30fps, 3s -> 640x360 @ 15fps (~45 frames)
    hd_src = _make_synthetic_video(inspector, tmp_path / "hd.webm", size="1280x720", fps="30", duration="3")
    hd_bytes = hd_src.read_bytes()
    hd_job = {
        "contribution_id": str(uuid4()), "review_id": str(uuid4()),
        "preprocess_version": "bisindo.frames.v1", "source_sha256": hashlib.sha256(hd_bytes).hexdigest(),
        "size_bytes": len(hd_bytes), "duration_ms": 3000, "width": 1280, "height": 720, "fps": 30.0,
        "mime_type": "video/webm", "container": "matroska,webm", "codec": "vp8",
        "signer_pseudonym": "pseudo-hd", "final_label_id": LABEL,
        "final_label_code": "terima_kasih", "final_label_display_name": "Terima Kasih",
    }
    hd_work = tmp_path / "work-hd"
    hd_work.mkdir()
    result = preprocessor.preprocess_local_video(hd_src, hd_job, hd_work)
    assert (result.output_width, result.output_height) == (640, 360)
    assert 40 <= result.frame_count <= 50
    assert result.frame_format == "jpeg"
    assert result.artifact_size_bytes > 0
    doc = verify_preprocessed_bundle(result.bundle_path, expected_frames_json_sha256=result.frames_json_sha256)
    assert doc["schema_version"] == "bisindo.frames.v1"
    assert doc["landmarks"] is None
    assert doc["extensions"]["landmarks_contract"] == "bisindo.xy49.v2"
    assert doc["final_label"]["code"] == "terima_kasih"
    assert len(doc["frames"]) == result.frame_count
    assert doc["frames"][0]["timestamp_ms"] == 0.0

    # 2. Portrait 720x1280 -> 360x640
    port_src = _make_synthetic_video(inspector, tmp_path / "portrait.webm", size="720x1280", fps="15", duration="2")
    port_job = {**hd_job, "contribution_id": str(uuid4()), "width": 720, "height": 1280}
    port_work = tmp_path / "work-port"
    port_work.mkdir()
    port_res = preprocessor.preprocess_local_video(port_src, port_job, port_work)
    assert (port_res.output_width, port_res.output_height) == (360, 640)

    # 3. Small video 64x48 -> stays 64x48 (never upscaled)
    small_src = _make_synthetic_video(inspector, tmp_path / "small.webm", size="64x48", fps="15", duration="2")
    small_job = {**hd_job, "contribution_id": str(uuid4()), "width": 64, "height": 48}
    small_work = tmp_path / "work-small"
    small_work.mkdir()
    small_res = preprocessor.preprocess_local_video(small_src, small_job, small_work)
    assert (small_res.output_width, small_res.output_height) == (64, 48)


def test_verify_preprocessed_bundle_detects_tampered_frame_checksum(tmp_path):
    bundle = tmp_path / "tampered.tar.gz"
    frame_bytes = b"\xff\xd8fake-jpeg-data\xff\xd9"
    doc = {
        "schema_version": "bisindo.frames.v1",
        "frames": [{
            "index": 0, "timestamp_ms": 0.0, "path": "frames/frame_0001.jpg",
            "width": 64, "height": 48, "size_bytes": len(frame_bytes),
            "sha256": hashlib.sha256(b"different-bytes").hexdigest(),
        }],
    }
    raw_json = json.dumps(doc).encode()
    with tarfile.open(bundle, "w:gz") as tar:
        info = tarfile.TarInfo("frames.json")
        info.size = len(raw_json)
        tar.addfile(info, io.BytesIO(raw_json))
        finfo = tarfile.TarInfo("frames/frame_0001.jpg")
        finfo.size = len(frame_bytes)
        tar.addfile(finfo, io.BytesIO(frame_bytes))
    with pytest.raises(DatasetError) as exc:
        verify_preprocessed_bundle(bundle)
    assert exc.value.code == "preprocess_frame_checksum_mismatch"


def test_worker_processes_queued_job_end_to_end_and_preserves_raw_on_failure(tmp_path):
    settings = DatasetSettings(
        _env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
        jwt_hs256_secret=SECRET, idempotency_secret="synthetic-idempotency-secret-at-least-32",
        work_dir=tmp_path, ffmpeg=FFMPEG, ffprobe=FFPROBE,
        preprocess_min_frames=10, max_parallel_uploads=1,
    )
    inspector = VideoInspector(settings)
    video_file = _make_synthetic_video(inspector, tmp_path / "clip.webm", size="480x360", fps="15", duration="2")
    raw_bytes = video_file.read_bytes()
    raw_sha = hashlib.sha256(raw_bytes).hexdigest()
    cid = str(uuid4())
    review_id = str(uuid4())
    raw_path = f"{UID}/{cid}/video"

    state = {
        "objects": {
            BUCKET + "/" + raw_path: raw_bytes,
        },
        "job": {
            "contribution_id": cid, "review_id": review_id, "status": "QUEUED",
            "preprocess_version": "bisindo.frames.v1", "video_bucket_id": BUCKET,
            "video_object_path": raw_path, "size_bytes": len(raw_bytes),
            "duration_ms": 2000, "width": 480, "height": 360, "fps": 15.0,
            "mime_type": "video/webm", "container": "matroska,webm", "codec": "vp8",
            "source_sha256": raw_sha, "signer_pseudonym": "pseudo-001",
            "final_label_id": LABEL, "final_label_code": "halo", "final_label_display_name": "Halo",
        },
        "completed": None,
        "failed": None,
    }
    upstream = FakeSupabase()

    def handle(request: httpx.Request):
        path = request.url.path
        if path == "/rest/v1/rpc/dataset_claim_next_preprocessing_job":
            body = json.loads(request.read())
            if state["job"]["status"] == "QUEUED":
                state["job"]["status"] = "PROCESSING"
                state["job"]["worker_lease_id"] = body["p_lease_id"]
                return httpx.Response(200, json=state["job"])
            return httpx.Response(200, json=None)
        if path == "/rest/v1/rpc/dataset_claim_next_export_job":
            return httpx.Response(200, json=None)
        if path == "/rest/v1/rpc/dataset_complete_preprocessing_job":
            state["completed"] = json.loads(request.read())
            state["job"]["status"] = "READY"
            return httpx.Response(200, json=True)
        if path == "/rest/v1/rpc/dataset_fail_preprocessing_job":
            state["failed"] = json.loads(request.read())
            state["job"]["status"] = "FAILED"
            return httpx.Response(200, json=True)
        if path.startswith("/storage/v1/object/"):
            rel = path.split("/storage/v1/object/", 1)[1]
            if request.method == "POST":
                state["objects"][rel] = request.read()
                return httpx.Response(200, json={})
            if rel in state["objects"]:
                return httpx.Response(200, content=state["objects"][rel])
            return httpx.Response(404, json={"error": "NoSuchKey"})
        return upstream(request)

    app = create_app(settings, httpx.MockTransport(handle), start_worker=False)
    try:
        assert app.state.dataset_worker.run_once() is True
        assert state["job"]["status"] == "READY"
        assert state["completed"] is not None
        assert state["completed"]["p_frame_count"] >= 25
        artifact_key = PREPROCESSED_BUCKET + "/" + state["completed"]["p_artifact_object_path"]
        assert artifact_key in state["objects"]
        # Raw video is still retained until verified export completes.
        assert BUCKET + "/" + raw_path in state["objects"]

        # Failure path: tampered raw object fails preprocessing without deleting raw video.
        state["job"]["status"] = "QUEUED"
        state["objects"][BUCKET + "/" + raw_path] = b"corrupted-video-bytes"
        assert app.state.dataset_worker.run_once() is True
        assert state["job"]["status"] == "FAILED"
        assert state["failed"]["p_error_code"] == "storage_integrity_mismatch"
        assert BUCKET + "/" + raw_path in state["objects"]
    finally:
        app.state.dataset_gateway.close()


def test_curator_preprocessing_monitoring_and_retry_authorization(tmp_path):
    cid = str(uuid4())
    role_state = {"admin": False, "curator": False}
    retried = []
    upstream = FakeSupabase()

    def handle(request: httpx.Request):
        path = request.url.path
        if path == "/rest/v1/rpc/dataset_access_info":
            return httpx.Response(200, json={
                "is_admin": role_state["admin"], "is_curator": role_state["curator"], "review_available": True,
            })
        if path == "/rest/v1/dataset_contributions":
            return httpx.Response(200, headers={"Content-Range": "*/1"}, json=[{
                "id": cid, "user_id": UID, "status": "APPROVED", "revision": 2,
                "size_bytes": 2000000, "duration_ms": 4000, "width": 1280, "height": 720, "fps": 30,
                "mime_type": "video/webm", "container": "webm", "codec": "vp8",
                "source_sha256": "a" * 64, "video_policy_id": str(uuid4()), "consent_version": "v1",
                "consented_at": "2026-12-01T00:00:00Z", "created_at": "2026-12-01T00:00:00Z",
                "updated_at": "2026-12-01T01:00:00Z", "raw_retention_state": "RETAINED",
                "preprocessing": {
                    "status": "FAILED", "attempt_count": 2, "error_code": "invalid_video",
                    "error_message": "Gagal ekstrak", "artifact_size_bytes": None, "frame_count": None,
                },
            }])
        if path == "/rest/v1/rpc/dataset_retry_preprocessing":
            retried.append(json.loads(request.read()))
            return httpx.Response(200, json={"contribution_id": cid, "status": "QUEUED", "attempt_count": 2, "last_retry_at": "2026-12-02T00:00:00Z"})
        return upstream(request)

    settings = DatasetSettings(
        _env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
        jwt_hs256_secret=SECRET, work_dir=tmp_path,
    )
    headers = {"Authorization": "Bearer " + token()}
    with TestClient(create_app(settings, httpx.MockTransport(handle), start_worker=False)) as client:
        # Unauthenticated rejected
        assert client.get("/api/v1/dataset/preprocessing").status_code == 401
        assert client.post(f"/api/v1/dataset/preprocessing/{cid}/retry").status_code == 401
        # Regular users are rejected
        role_state["curator"] = False
        assert client.get("/api/v1/dataset/preprocessing", headers=headers).status_code == 403
        assert client.get("/api/v1/dataset/preprocessing/summary", headers=headers).status_code == 403
        assert client.post(f"/api/v1/dataset/preprocessing/{cid}/retry", headers=headers).status_code == 403
        # Curator succeeds
        role_state.update(admin=False, curator=True)
        summary = client.get("/api/v1/dataset/preprocessing/summary", headers=headers)
        assert summary.status_code == 200
        assert summary.json()["FAILED"] == 1
        assert summary.json()["approved_total"] == 1
        listed = client.get("/api/v1/dataset/preprocessing?status=FAILED", headers=headers)
        assert listed.status_code == 200
        assert listed.json()["items"][0]["preprocessing"]["status"] == "FAILED"
        retry = client.post(f"/api/v1/dataset/preprocessing/{cid}/retry", headers=headers)
        assert retry.status_code == 200 and retry.json()["status"] == "QUEUED"
        assert retried == [{"p_contribution_id": cid}]
        role_state["curator"] = False
        assert client.get("/api/v1/dataset/preprocessing", headers=headers).status_code == 403
        assert client.post(f"/api/v1/dataset/preprocessing/{cid}/retry", headers=headers).status_code == 403


def test_preprocessing_embeds_assessment_metadata_in_frames_json(tmp_path):
    settings = DatasetSettings(
        _env_file=None, work_dir=tmp_path, ffmpeg=FFMPEG, ffprobe=FFPROBE,
        preprocess_short_side_px=360, preprocess_target_fps=15, preprocess_min_frames=10,
    )
    inspector = VideoInspector(settings)

    class _DummyGateway:
        pass

    gw = _DummyGateway()
    gw.settings = settings
    preprocessor = DatasetPreprocessor(gw, inspector)
    src = _make_synthetic_video(inspector, tmp_path / "assessed.webm", size="640x360", fps="15", duration="2")
    raw = src.read_bytes()
    session_id = str(uuid4())
    job = {
        "contribution_id": str(uuid4()), "review_id": str(uuid4()),
        "preprocess_version": "bisindo.frames.v1", "source_sha256": hashlib.sha256(raw).hexdigest(),
        "size_bytes": len(raw), "duration_ms": 2000, "width": 640, "height": 360, "fps": 15.0,
        "mime_type": "video/webm", "container": "webm", "codec": "vp8",
        "signer_pseudonym": "pseudo-assess", "final_label_id": LABEL,
        "final_label_code": "halo", "final_label_display_name": "Halo",
        "recording_session_id": session_id,
        "assessment_schema_version": "dataset.assessment.v1",
        "frame_count": 30, "frame_orientation": "landscape",
        "server_media_metrics": {
            "analyzer_version": "ffmpeg-framecrc-v1", "frame_drop_ratio": 0.0,
            "pts_jitter_ms": 0.8, "bitrate_kbps": 1200.0, "aspect_ratio": 1.7778, "unique_crc_ratio": 1.0,
        },
        "client_assessment_status": "measured", "distance_bucket": "medium",
        "lighting_bucket": "backlit", "orientation_bucket": "front",
        "background_bucket": "plain", "device_category": "desktop",
        "quality_tier": "challenging_usable", "hand_visibility_ratio": 0.85,
        "shoulder_visibility_ratio": 1.0,
        "client_assessment_metrics": {"analyzer_version": "browser-mp-0.10.21-v1", "flags": ["backlit_usable"]},
    }
    work = tmp_path / "work-assessed"
    work.mkdir()
    res = preprocessor.preprocess_local_video(src, job, work)
    doc = verify_preprocessed_bundle(res.bundle_path, expected_frames_json_sha256=res.frames_json_sha256)
    assert doc["assessment"]["schema_version"] == "dataset.assessment.v1"
    assert doc["assessment"]["recording_session_id"] == session_id
    assert doc["assessment"]["server_media"]["frame_orientation"] == "landscape"
    assert doc["assessment"]["server_media"]["bitrate_kbps"] == 1200.0
    assert doc["assessment"]["client_advisory"]["lighting_bucket"] == "backlit"
    assert doc["assessment"]["client_advisory"]["quality_tier"] == "challenging_usable"


def test_repreprocessing_after_label_edit_uses_unique_content_addressed_path_and_signed_cdn_fallback(tmp_path):
    settings = DatasetSettings(
        _env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
        jwt_hs256_secret=SECRET, idempotency_secret="synthetic-idempotency-secret-at-least-32",
        work_dir=tmp_path, ffmpeg=FFMPEG, ffprobe=FFPROBE,
        preprocess_min_frames=10, max_parallel_uploads=1,
    )
    inspector = VideoInspector(settings)
    video_file = _make_synthetic_video(inspector, tmp_path / "clip-reedit.webm", size="480x360", fps="15", duration="2")
    raw_bytes = video_file.read_bytes()
    raw_sha = hashlib.sha256(raw_bytes).hexdigest()
    cid = str(uuid4())
    raw_path = f"{UID}/{cid}/video"

    state = {
        "objects": {BUCKET + "/" + raw_path: raw_bytes},
        "stale_cdn_hit": False,
        "corrupt_origin": False,
        "signed_reads": 0,
        "job": {
            "contribution_id": cid, "review_id": str(uuid4()), "status": "QUEUED",
            "preprocess_version": "bisindo.frames.v1", "video_bucket_id": BUCKET,
            "video_object_path": raw_path, "size_bytes": len(raw_bytes),
            "duration_ms": 2000, "width": 480, "height": 360, "fps": 15.0,
            "mime_type": "video/webm", "container": "matroska,webm", "codec": "vp8",
            "source_sha256": raw_sha, "signer_pseudonym": "pseudo-reedit",
            "final_label_id": LABEL, "final_label_code": "berapa", "final_label_display_name": "Berapa",
        },
        "completed_runs": [],
        "failed": None,
    }
    upstream = FakeSupabase()

    def handle(request: httpx.Request):
        path = request.url.path
        if path == "/rest/v1/rpc/dataset_claim_next_preprocessing_job":
            body = json.loads(request.read())
            if state["job"]["status"] == "QUEUED":
                state["job"]["status"] = "PROCESSING"
                state["job"]["worker_lease_id"] = body["p_lease_id"]
                return httpx.Response(200, json=state["job"])
            return httpx.Response(200, json=None)
        if path == "/rest/v1/rpc/dataset_claim_next_export_job":
            return httpx.Response(200, json=None)
        if path == "/rest/v1/rpc/dataset_complete_preprocessing_job":
            payload = json.loads(request.read())
            state["completed_runs"].append(payload)
            state["job"]["status"] = "READY"
            return httpx.Response(200, json=True)
        if path == "/rest/v1/rpc/dataset_fail_preprocessing_job":
            state["failed"] = json.loads(request.read())
            state["job"]["status"] = "FAILED"
            return httpx.Response(200, json=True)
        if path.startswith("/storage/v1/object/sign/"):
            rel = path.split("/storage/v1/object/sign/", 1)[1]
            if request.method == "POST":
                return httpx.Response(200, json={"signedURL": f"/object/sign/{rel}?token=fresh-origin"})
            state["signed_reads"] += 1
            if state["corrupt_origin"]:
                return httpx.Response(200, content=b"genuinely-corrupted-origin")
            return httpx.Response(200, content=state["objects"][rel], headers={"cf-cache-status": "MISS"})
        if path.startswith("/storage/v1/object/"):
            rel = path.split("/storage/v1/object/", 1)[1]
            if request.method == "POST":
                state["objects"][rel] = request.read()
                return httpx.Response(200, json={})
            if rel in state["objects"]:
                if state["stale_cdn_hit"] and rel.startswith(PREPROCESSED_BUCKET + "/"):
                    return httpx.Response(200, content=b"stale-cloudflare-edge-copy", headers={"cf-cache-status": "HIT"})
                return httpx.Response(200, content=state["objects"][rel], headers={"cf-cache-status": "MISS"})
            return httpx.Response(404, json={"error": "NoSuchKey"})
        return upstream(request)

    app = create_app(settings, httpx.MockTransport(handle), start_worker=False)
    try:
        # Run 1: initial approval with label 'Berapa'
        assert app.state.dataset_worker.run_once() is True
        assert state["job"]["status"] == "READY"
        first = state["completed_runs"][-1]
        assert first["p_artifact_object_path"] == f"{cid}/bisindo.frames.v1/{first['p_artifact_sha256'][:16]}/preprocessed.tar.gz"
        assert state["signed_reads"] == 0

        # Run 2: curator edits label to 'Dimana' -> new immutable path never collides with Run 1
        state["job"].update({
            "review_id": str(uuid4()),
            "status": "QUEUED",
            "final_label_code": "dimana",
            "final_label_display_name": "Dimana",
        })
        assert app.state.dataset_worker.run_once() is True
        assert state["job"]["status"] == "READY"
        second = state["completed_runs"][-1]
        assert second["p_artifact_object_path"] == f"{cid}/bisindo.frames.v1/{second['p_artifact_sha256'][:16]}/preprocessed.tar.gz"
        assert second["p_artifact_object_path"] != first["p_artifact_object_path"]

        # Run 3: even if a CDN returns a stale HIT on standard GET, signed-URL fallback verifies fresh origin
        state["stale_cdn_hit"] = True
        state["job"].update({"review_id": str(uuid4()), "status": "QUEUED"})
        assert app.state.dataset_worker.run_once() is True
        assert state["job"]["status"] == "READY"
        assert state["signed_reads"] == 1

        # Run 4: genuinely corrupted origin STILL fails closed with preprocess_upload_integrity_mismatch
        state["corrupt_origin"] = True
        state["job"].update({"review_id": str(uuid4()), "status": "QUEUED"})
        assert app.state.dataset_worker.run_once() is True
        assert state["job"]["status"] == "FAILED"
        assert state["failed"]["p_error_code"] == "preprocess_upload_integrity_mismatch"
        assert state["signed_reads"] == 2
    finally:
        app.state.dataset_gateway.close()


