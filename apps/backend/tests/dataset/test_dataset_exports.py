"""Verified streaming dataset export, Admin-only authorization, and post-export raw retention purge tests."""
import csv
import hashlib
import io
import json
from uuid import uuid4
import zipfile
import httpx
import pytest
from fastapi.testclient import TestClient
from app.config.dataset_settings import DatasetSettings
from app.services.dataset_gateway import BUCKET, EXPORT_BUCKET, PREPROCESSED_BUCKET
from app.services.dataset_media import VideoInspector
from app.services.dataset_preprocessing import DatasetPreprocessor
from dataset_main import create_app
from test_dataset_api import FFMPEG, FFPROBE, LABEL, SECRET, UID, FakeSupabase, token
from test_dataset_preprocessing import _make_synthetic_video


def test_verified_export_builds_valid_zip_purges_raw_after_verification_and_allows_download(tmp_path):
    settings = DatasetSettings(
        _env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
        jwt_hs256_secret=SECRET, idempotency_secret="synthetic-idempotency-secret-at-least-32",
        work_dir=tmp_path, ffmpeg=FFMPEG, ffprobe=FFPROBE, preprocess_min_frames=10,
    )
    inspector = VideoInspector(settings)
    video_path = _make_synthetic_video(inspector, tmp_path / "src.webm", size="640x360", fps="15", duration="2")
    raw_bytes = video_path.read_bytes()
    raw_sha = hashlib.sha256(raw_bytes).hexdigest()

    cid = str(uuid4())
    review_id = str(uuid4())
    export_id = str(uuid4())
    raw_object_path = f"{UID}/{cid}/video"

    class _GW:
        pass

    gw = _GW()
    gw.settings = settings
    prep_work = tmp_path / "prep-work"
    prep_work.mkdir()
    prep_result = DatasetPreprocessor(gw, inspector).preprocess_local_video(video_path, {
        "contribution_id": cid, "review_id": review_id, "preprocess_version": "bisindo.frames.v1",
        "source_sha256": raw_sha, "size_bytes": len(raw_bytes), "duration_ms": 2000,
        "width": 640, "height": 360, "fps": 15.0, "mime_type": "video/webm",
        "container": "webm", "codec": "vp8", "signer_pseudonym": "pseudo-exp",
        "final_label_id": LABEL, "final_label_code": "makan", "final_label_display_name": "Makan",
    }, prep_work)
    bundle_bytes = prep_result.bundle_path.read_bytes()

    state = {
        "objects": {
            BUCKET + "/" + raw_object_path: raw_bytes,
            PREPROCESSED_BUCKET + "/" + prep_result.artifact_object_path: bundle_bytes,
        },
        "contribution": {
            "id": cid, "user_id": UID, "status": "APPROVED", "revision": 2,
            "video_bucket_id": BUCKET, "video_object_path": raw_object_path,
            "size_bytes": len(raw_bytes), "duration_ms": 2000, "width": 640, "height": 360, "fps": 15,
            "mime_type": "video/webm", "container": "webm", "codec": "vp8",
            "source_sha256": raw_sha, "video_policy_id": str(uuid4()),
            "consent_version": "v1", "consented_at": "2026-12-01T00:00:00Z",
            "created_at": "2026-12-01T00:00:00Z", "updated_at": "2026-12-01T01:00:00Z",
            "raw_retention_state": "RETAINED", "raw_video_purged_at": None, "raw_video_purged_by_export_id": None,
        },
        "export": None,
        "export_items": [],
        "events": [],
    }
    upstream = FakeSupabase()

    def handle(request: httpx.Request):
        path = request.url.path
        if path == "/rest/v1/rpc/dataset_access_info":
            return httpx.Response(200, json={"is_admin": False, "is_curator": True, "review_available": True})
        if path == "/rest/v1/rpc/dataset_create_export":
            body = json.loads(request.read())
            state["export"] = {
                "id": export_id, "requested_by": UID, "processing_state": "QUEUED",
                "manifest_version": body["p_manifest_version"], "item_count": 1,
                "total_source_bytes": len(raw_bytes), "total_preprocessed_bytes": prep_result.artifact_size_bytes,
                "archive_object_path": None, "archive_sha256": None, "archive_size_bytes": None,
                "purge_raw_on_verify": body["p_purge_raw_on_verify"],
                "raw_purge_completed_count": 0, "raw_purge_failed_count": 0,
                "error_message": None, "created_at": "2026-12-02T00:00:00Z", "verified_at": None, "completed_at": None,
            }
            state["export_items"] = [{
                "export_id": export_id, "contribution_id": cid, "review_id": review_id,
                "final_label_id": LABEL, "source_sha256": raw_sha, "consent_version": "v1",
                "preprocessing_version": "bisindo.frames.v1",
                "artifact_object_path": prep_result.artifact_object_path,
                "artifact_sha256": prep_result.artifact_sha256,
                "artifact_size_bytes": prep_result.artifact_size_bytes,
                "frame_count": prep_result.frame_count,
                "metadata_snapshot": {
                    "size_bytes": len(raw_bytes), "duration_ms": 2000, "label_code": "makan",
                    "label_display_name": "Makan", "target_fps": 15,
                    "output_width": prep_result.output_width, "output_height": prep_result.output_height,
                    "frame_format": "jpeg", "frames_json_sha256": prep_result.frames_json_sha256,
                    "signer_pseudonym": "pseudo-exp", "approved_at": "2026-12-01T01:00:00Z",
                },
            }]
            return httpx.Response(200, json={"id": export_id, "processing_state": "QUEUED", "item_count": 1,
                                             "purge_raw_on_verify": body["p_purge_raw_on_verify"]})
        if path == "/rest/v1/rpc/dataset_claim_next_preprocessing_job":
            return httpx.Response(200, json=None)
        if path == "/rest/v1/rpc/dataset_claim_next_export_job":
            if state["export"] and state["export"]["processing_state"] == "QUEUED":
                body = json.loads(request.read())
                state["export"]["processing_state"] = "PROCESSING"
                state["export"]["worker_lease_id"] = body["p_lease_id"]
                return httpx.Response(200, json=state["export"])
            return httpx.Response(200, json=None)
        if path == "/rest/v1/dataset_export_items":
            return httpx.Response(200, json=state["export_items"])
        if path == "/rest/v1/dataset_exports":
            rows = [state["export"]] if state["export"] else []
            return httpx.Response(200, json=rows, headers={"Content-Range": f"*/{len(rows)}"})
        if path == "/rest/v1/dataset_contributions":
            return httpx.Response(200, json=[state["contribution"]], headers={"Content-Range": "*/1"})
        if path == "/rest/v1/rpc/dataset_complete_export":
            body = json.loads(request.read())
            state["events"].append("export_completed")
            # Raw video must still exist at the exact moment export completes!
            assert BUCKET + "/" + raw_object_path in state["objects"]
            state["export"].update(
                processing_state="READY",
                archive_object_path=body["p_archive_object_path"],
                archive_sha256=body["p_archive_sha256"],
                archive_size_bytes=body["p_archive_size_bytes"],
                verified_at="2026-12-02T00:01:00Z",
                completed_at="2026-12-02T00:01:00Z",
            )
            return httpx.Response(200, json=True)
        if path == "/rest/v1/rpc/dataset_mark_raw_purge_pending":
            assert state["export"]["processing_state"] == "READY" and state["export"]["verified_at"] is not None
            state["events"].append("mark_purge_pending")
            state["contribution"]["raw_retention_state"] = "PURGE_PENDING"
            return httpx.Response(200, json=[{"contribution_id": cid, "video_object_path": raw_object_path}])
        if path == "/rest/v1/rpc/dataset_confirm_raw_purged":
            state["events"].append("confirm_purged")
            state["contribution"]["raw_retention_state"] = "PURGED"
            state["contribution"]["raw_video_purged_at"] = "2026-12-02T00:01:05Z"
            state["contribution"]["raw_video_purged_by_export_id"] = export_id
            state["export"]["raw_purge_completed_count"] += 1
            return httpx.Response(200, json=True)
        if path == "/storage/v1/object/" + BUCKET and request.method == "DELETE":
            for prefix in json.loads(request.read())["prefixes"]:
                state["objects"].pop(BUCKET + "/" + prefix, None)
            state["events"].append("raw_deleted")
            return httpx.Response(200, json=[])
        if path.startswith("/storage/v1/object/"):
            rel = path.split("/storage/v1/object/", 1)[1]
            if request.method == "POST":
                state["objects"][rel] = request.read()
                return httpx.Response(200, json={})
            if rel in state["objects"]:
                return httpx.Response(200, content=state["objects"][rel])
            return httpx.Response(404, json={"error": "NoSuchKey"})
        return upstream(request)

    headers = {"Authorization": "Bearer " + token()}
    with TestClient(create_app(settings, httpx.MockTransport(handle), start_worker=False)) as client:
        create = client.post("/api/v1/dataset-exports", headers=headers, json={
            "contribution_ids": [cid], "purge_raw_on_verify": True,
        })
        assert create.status_code == 201 and create.json()["processing_state"] == "QUEUED"

        assert client.app.state.dataset_worker.run_once() is True
        assert state["events"] == ["export_completed", "mark_purge_pending", "raw_deleted", "confirm_purged"]
        assert BUCKET + "/" + raw_object_path not in state["objects"]
        assert state["contribution"]["raw_retention_state"] == "PURGED"
        assert state["export"]["raw_purge_completed_count"] == 1

        # Streaming ZIP download still works after raw video is purged.
        dl = client.get(f"/api/v1/dataset-exports/{export_id}/download", headers=headers)
        assert dl.status_code == 200
        assert dl.headers["content-type"] == "application/zip"
        assert "attachment; filename=" in dl.headers["content-disposition"]
        with zipfile.ZipFile(io.BytesIO(dl.content), "r") as zf:
            assert zf.testzip() is None
            names = set(zf.namelist())
            assert {"manifest.csv", "labels.json", "export_summary.json", "README.md"}.issubset(names)
            rows = list(csv.DictReader(io.StringIO(zf.read("manifest.csv").decode("utf-8"))))
            assert len(rows) == 1 and rows[0]["contribution_id"] == cid and rows[0]["label_code"] == "makan"
            assert "distance_bucket" in rows[0] and "frame_orientation" in rows[0] and "recording_session_id" in rows[0]
            summary_doc = json.loads(zf.read("export_summary.json").decode("utf-8"))
            assert summary_doc["manifest_version"] == "bisindo.frames.v2"
            assert summary_doc["unique_signers"] == 1
            assert "condition_distributions" in summary_doc
            frames_doc = json.loads(zf.read(rows[0]["frames_json_path"]).decode("utf-8"))
            assert len(frames_doc["frames"]) == prep_result.frame_count
            assert frames_doc["landmarks"] is None
            assert f"samples/makan/{cid}/frames/frame_0001.jpg" in names

        # Raw video playback gracefully reports 410 raw_video_purged.
        pb = client.get(f"/api/v1/contributions/{cid}/video", headers=headers)
        assert pb.status_code == 410 and pb.json()["error"]["code"] == "raw_video_purged"


def test_failed_export_keeps_raw_and_users_cannot_export(tmp_path):
    cid = str(uuid4())
    export_id = str(uuid4())
    raw_path = f"{UID}/{cid}/video"
    state = {
        "admin": False, "curator": False,
        "objects": {
            BUCKET + "/" + raw_path: b"precious-raw-video",
            PREPROCESSED_BUCKET + f"/{cid}/bisindo.frames.v1/preprocessed.tar.gz": b"corrupted-tar",
        },
        "failed_msg": None,
        "purge_called": False,
    }
    upstream = FakeSupabase()

    def handle(request: httpx.Request):
        path = request.url.path
        if path == "/rest/v1/rpc/dataset_access_info":
            return httpx.Response(200, json={"is_admin": state["admin"], "is_curator": state["curator"], "review_available": True})
        if path == "/rest/v1/rpc/dataset_claim_next_preprocessing_job":
            return httpx.Response(200, json=None)
        if path == "/rest/v1/rpc/dataset_claim_next_export_job":
            if state["failed_msg"] is None:
                return httpx.Response(200, json={
                    "id": export_id, "requested_by": UID, "manifest_version": "bisindo.frames.v1",
                    "item_count": 1, "purge_raw_on_verify": True, "worker_lease_id": str(uuid4()),
                })
            return httpx.Response(200, json=None)
        if path == "/rest/v1/dataset_export_items":
            return httpx.Response(200, json=[{
                "export_id": export_id, "contribution_id": cid, "review_id": str(uuid4()),
                "final_label_id": LABEL, "source_sha256": "a" * 64, "consent_version": "v1",
                "preprocessing_version": "bisindo.frames.v1",
                "artifact_object_path": f"{cid}/bisindo.frames.v1/preprocessed.tar.gz",
                "artifact_sha256": hashlib.sha256(b"expected-different-tar").hexdigest(),
                "artifact_size_bytes": 13, "frame_count": 30, "metadata_snapshot": {"label_code": "halo"},
            }])
        if path == "/rest/v1/rpc/dataset_fail_export":
            state["failed_msg"] = json.loads(request.read())["p_error_message"]
            return httpx.Response(200, json=True)
        if path == "/rest/v1/rpc/dataset_mark_raw_purge_pending":
            state["purge_called"] = True
            return httpx.Response(200, json=[])
        if path.startswith("/storage/v1/object/"):
            rel = path.split("/storage/v1/object/", 1)[1]
            if rel in state["objects"]:
                return httpx.Response(200, content=state["objects"][rel])
            return httpx.Response(404, json={})
        return upstream(request)

    settings = DatasetSettings(
        _env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
        jwt_hs256_secret=SECRET, work_dir=tmp_path,
    )
    headers = {"Authorization": "Bearer " + token()}
    with TestClient(create_app(settings, httpx.MockTransport(handle), start_worker=False)) as client:
        # Regular users cannot create or list exports
        assert client.post("/api/v1/dataset-exports", headers=headers, json={"contribution_ids": [cid]}).status_code == 403
        assert client.get("/api/v1/dataset-exports", headers=headers).status_code == 403
        # Curator duplicate / empty / oversized batch IDs rejected with specific invalid_export_request code
        state.update(admin=False, curator=True)
        empty_resp = client.post("/api/v1/dataset-exports", headers=headers, json={"contribution_ids": []})
        assert empty_resp.status_code == 422 and empty_resp.json()["error"]["code"] == "invalid_export_request"
        dup_resp = client.post("/api/v1/dataset-exports", headers=headers, json={"contribution_ids": [cid, cid]})
        assert dup_resp.status_code == 422 and dup_resp.json()["error"]["code"] == "invalid_export_request"
        over_resp = client.post(
            "/api/v1/dataset-exports",
            headers=headers,
            json={"contribution_ids": [str(uuid4()) for _ in range(51)]},
        )
        assert over_resp.status_code == 422
        assert over_resp.json()["error"]["code"] == "invalid_export_request"
        assert over_resp.json()["error"]["details"] == {"max_items": 50}
        # Worker fails export on integrity mismatch and NEVER purges raw video
        assert client.app.state.dataset_worker.run_once() is True
        assert state["failed_msg"] is not None
        assert state["purge_called"] is False
        assert BUCKET + "/" + raw_path in state["objects"]


def test_list_exports_supports_pagination_sort_and_date_range_filtering(tmp_path):
    queries = []
    upstream = FakeSupabase()

    def handle(request: httpx.Request):
        if request.url.path == "/rest/v1/rpc/dataset_access_info":
            return httpx.Response(200, json={"is_admin": False, "is_curator": True, "review_available": True})
        if request.url.path == "/rest/v1/dataset_exports":
            queries.append(dict(request.url.params))
            rows = [{"id": str(uuid4()), "requested_by": UID, "processing_state": "READY",
                     "manifest_version": "bisindo.frames.v2", "item_count": 10,
                     "total_source_bytes": 100, "total_preprocessed_bytes": 80,
                     "archive_size_bytes": 85, "archive_sha256": "a" * 64,
                     "purge_raw_on_verify": False, "raw_purge_completed_count": 0,
                     "raw_purge_failed_count": 0, "error_message": None,
                     "created_at": "2026-12-16T06:00:00Z", "verified_at": "2026-12-16T06:01:00Z",
                     "completed_at": "2026-12-16T06:01:00Z"} for _ in range(11)]
            return httpx.Response(200, json=rows, headers={"Content-Range": "0-10/13"})
        return upstream(request)

    settings = DatasetSettings(
        _env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
        jwt_hs256_secret=SECRET, work_dir=tmp_path,
    )
    headers = {"Authorization": "Bearer " + token()}
    with TestClient(create_app(settings, httpx.MockTransport(handle), start_worker=False)) as client:
        page1 = client.get(
            "/api/v1/dataset-exports",
            params={"limit": 10, "offset": 0, "sort": "asc", "date_from": "2026-12-15", "date_to": "2026-12-16", "tz_offset_minutes": 420},
            headers=headers,
        )
        assert page1.status_code == 200
        body = page1.json()
        assert body["total"] == 13 and body["next_offset"] == 10 and len(body["items"]) == 10
        assert queries[-1]["order"] == "created_at.asc,id.asc"
        assert queries[-1]["limit"] == "11" and queries[-1]["offset"] == "0"
        assert queries[-1]["and"] == "(created_at.gte.2026-12-14T17:00:00Z,created_at.lt.2026-12-16T17:00:00Z)"

        # Inverted date range rejected cleanly
        before = len(queries)
        bad = client.get(
            "/api/v1/dataset-exports",
            params={"date_from": "2026-12-16", "date_to": "2026-12-15"},
            headers=headers,
        )
        assert bad.status_code == 422
        assert bad.json()["error"]["code"] == "invalid_date_range"
        assert len(queries) == before

