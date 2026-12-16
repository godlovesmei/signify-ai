"""Private playback exercises the authenticated API with a synthetic storage object."""
import hashlib
import io
import json
import tarfile
from uuid import uuid4

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from app.config.dataset_settings import DatasetSettings
from app.services.dataset_gateway import PREPROCESSED_BUCKET
from dataset_main import create_app
from test_dataset_api import FakeSupabase, SECRET, UID, OTHER, token


@pytest.fixture
def preview(tmp_path):
    cid = str(uuid4())
    version = "bisindo.frames.v1"
    pictures = [b"\xff\xd8first\xff\xd9", b"\xff\xd8second\xff\xd9"]
    sha = lambda data: hashlib.sha256(data).hexdigest()
    frames = [{"index": i, "timestamp_ms": [0, 175][i], "path": f"frames/frame_{i+1:04d}.jpg",
               "size_bytes": len(data), "sha256": sha(data)} for i, data in enumerate(pictures)]
    doc = json.dumps({"contribution_id": cid, "frames": frames[::-1], "preprocessing": {"sampling_hz": 10}}).encode()
    compressed = io.BytesIO()
    with tarfile.open(fileobj=compressed, mode="w:gz") as archive:
        for name, data in [("frames.json", doc), *((f["path"], p) for f, p in zip(frames, pictures))]:
            member = tarfile.TarInfo(name)
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    bundle = compressed.getvalue()
    job = {"status": "READY", "integrity_verified_at": "2026-12-01", "preprocess_version": version,
           "artifact_sha256": sha(bundle), "artifact_size_bytes": len(bundle), "frames_json_sha256": sha(doc),
           "frame_count": 2}
    row = {"id": cid, "user_id": UID, "consented_at": "2026-12-01", "consent_version": "v1",
           "status": "APPROVED", "raw_retention_state": "PURGED", "preprocessing": job}
    state = {"role": False, "reads": 0, "object": bundle, "row": row}
    upstream = FakeSupabase()

    def handle(request):
        if request.url.path == "/auth/v1/user":
            claims = jwt.decode(request.headers["authorization"][7:], SECRET, algorithms=["HS256"], audience="authenticated")
            return httpx.Response(200, json={"id": claims["sub"]})
        if request.url.path == "/rest/v1/dataset_contributions":
            assert request.headers["apikey"] == "public" and request.headers["authorization"].startswith("Bearer ey")
            assert request.url.params["id"] == "eq." + cid and request.url.params["deleted_at"] == "is.null"
            return httpx.Response(200, json=[row])
        if request.url.path == "/rest/v1/rpc/dataset_access_info":
            assert request.headers["apikey"] == "public"
            return httpx.Response(200, json={"is_curator": state["role"], "review_available": True})
        if request.url.path == f"/storage/v1/object/{PREPROCESSED_BUCKET}/{cid}/{version}/preprocessed.tar.gz":
            assert request.method == "GET" and request.headers["apikey"] == "private"
            state["reads"] += 1
            return httpx.Response(200, content=state["object"])
        return upstream(request)

    settings = DatasetSettings(_env_file=None, anon_key="public", service_role_key="private",
                               jwt_hs256_secret=SECRET, work_dir=tmp_path)
    with TestClient(create_app(settings, httpx.MockTransport(handle))) as client:
        yield client, f"/api/v1/contributions/{cid}/sequence", state, pictures
    assert list(tmp_path.iterdir()) == []


def test_preview_requires_owner_or_current_curator_before_reading_storage(preview):
    client, url, state, pictures = preview
    assert client.get(url).status_code == 401
    other = {"Authorization": "Bearer " + token(sub=OTHER)}
    assert client.get(url, headers=other).status_code == 404
    assert state["reads"] == 0
    for actor in (UID, OTHER):
        state["role"] = actor == OTHER
        response = client.get(url, headers={"Authorization": "Bearer " + token(sub=actor)})
        assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
        data = response.content
        end = 4 + int.from_bytes(data[:4], "big")
        assert json.loads(data[4:end]) == {"frames": [[0, len(pictures[0])], [175, len(pictures[1])]],
                                           "duration_ms": 275}
        assert data[end:] == b"".join(pictures)
    assert state["reads"] == 2


@pytest.mark.parametrize("change", [{"status": "REJECTED"}, {"raw_retention_state": "RETAINED"},
                                    {"preprocessing": None}, {"deleted_at": "2026-12-02"}, {"consented_at": None}])
def test_unavailable_sequence_never_opens_storage(preview, change):
    client, url, state, _ = preview
    state["row"].update(change)
    assert client.get(url, headers={"Authorization": "Bearer " + token()}).status_code in (403, 404)
    assert state["reads"] == 0


def test_corrupted_bundle_returns_safe_error_before_stream(preview):
    client, url, state, _ = preview
    state["object"] = b"corrupt"
    r = client.get(url, headers={"Authorization": "Bearer " + token()})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "storage_integrity_mismatch"


def test_content_addressed_sequence_path_validation_and_signed_cdn_recovery(tmp_path):
    cid = str(uuid4())
    version = "bisindo.frames.v1"
    pictures = [b"\xff\xd8first\xff\xd9", b"\xff\xd8second\xff\xd9"]
    sha = lambda data: hashlib.sha256(data).hexdigest()
    frames = [{"index": i, "timestamp_ms": [0, 175][i], "path": f"frames/frame_{i+1:04d}.jpg",
               "size_bytes": len(data), "sha256": sha(data)} for i, data in enumerate(pictures)]
    doc = json.dumps({"contribution_id": cid, "frames": frames, "preprocessing": {"sampling_hz": 10}}).encode()
    compressed = io.BytesIO()
    with tarfile.open(fileobj=compressed, mode="w:gz") as archive:
        for name, data in [("frames.json", doc), *((f["path"], p) for f, p in zip(frames, pictures))]:
            member = tarfile.TarInfo(name)
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    bundle = compressed.getvalue()
    bundle_sha = sha(bundle)
    hashed_path = f"{cid}/{version}/{bundle_sha[:16]}/preprocessed.tar.gz"
    job = {"status": "READY", "integrity_verified_at": "2026-12-01", "preprocess_version": version,
           "artifact_object_path": hashed_path, "artifact_sha256": bundle_sha,
           "artifact_size_bytes": len(bundle), "frames_json_sha256": sha(doc), "frame_count": 2}
    row = {"id": cid, "user_id": UID, "consented_at": "2026-12-01", "consent_version": "v1",
           "status": "APPROVED", "raw_retention_state": "PURGED", "preprocessing": job}
    state = {"stale_cdn": True, "signed_reads": 0, "object_reads": 0}
    upstream = FakeSupabase()

    def handle(request):
        if request.url.path == "/auth/v1/user":
            return httpx.Response(200, json={"id": UID})
        if request.url.path == "/rest/v1/dataset_contributions":
            return httpx.Response(200, json=[row])
        if request.url.path == f"/storage/v1/object/sign/{PREPROCESSED_BUCKET}/{hashed_path}":
            if request.method == "POST":
                return httpx.Response(200, json={"signedURL": f"/object/sign/{PREPROCESSED_BUCKET}/{hashed_path}?token=fresh"})
            state["signed_reads"] += 1
            return httpx.Response(200, content=bundle, headers={"cf-cache-status": "MISS"})
        if request.url.path == f"/storage/v1/object/{PREPROCESSED_BUCKET}/{hashed_path}":
            state["object_reads"] += 1
            if state["stale_cdn"]:
                return httpx.Response(200, content=b"stale-cached-bundle", headers={"cf-cache-status": "HIT"})
            return httpx.Response(200, content=bundle, headers={"cf-cache-status": "MISS"})
        return upstream(request)

    settings = DatasetSettings(_env_file=None, anon_key="public", service_role_key="private",
                               jwt_hs256_secret=SECRET, work_dir=tmp_path)
    with TestClient(create_app(settings, httpx.MockTransport(handle))) as client:
        # Stale CDN HIT recovers cleanly via signed origin fetch
        ok = client.get(f"/api/v1/contributions/{cid}/sequence", headers={"Authorization": "Bearer " + token()})
        assert ok.status_code == 200
        assert state["object_reads"] == 1 and state["signed_reads"] == 1

        # Public row endpoint never exposes artifact_object_path
        detail = client.get(f"/api/v1/contributions/{cid}", headers={"Authorization": "Bearer " + token()})
        assert detail.status_code == 200
        assert "artifact_object_path" not in detail.json()["preprocessing"]

        # Tampered artifact_object_path is rejected before touching storage
        job["artifact_object_path"] = f"{cid}/{version}/0000000000000000/preprocessed.tar.gz"
        bad = client.get(f"/api/v1/contributions/{cid}/sequence", headers={"Authorization": "Bearer " + token()})
        assert bad.status_code == 422
        assert bad.json()["error"]["code"] == "sequence_unavailable"
        assert state["object_reads"] == 1

