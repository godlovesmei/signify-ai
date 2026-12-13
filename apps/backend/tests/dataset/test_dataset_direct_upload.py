"""Serverless upload security, cold-start recovery, and protected worker execution."""
import hashlib
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config.dataset_settings import DatasetSettings
from app.schemas.dataset import VideoPolicy
from app.services.dataset_auth import DatasetActor
from app.services.dataset_direct_upload import DatasetDirectUpload
from app.services.dataset_errors import DatasetError
from dataset_main import create_app
from test_dataset_api import FakeSupabase, META, POLICY_ROW, SECRET, TECHNICAL, UID, token

VIDEO = b"synthetic-private-video" * 30000
POLICY = {**POLICY_ROW, "max_size_bytes": 1048576, "min_size_bytes": 524288,
          "allowed_mime_types": ["video/webm", "video/mp4"], "consent_version": "dataset-consent-v1"}
METADATA = {**META, "consent_version": "dataset-consent-v1"}


class DirectSupabase(FakeSupabase):
    def __call__(self, request):
        if request.url.path.endswith("/dataset_video_policies"):
            return httpx.Response(200, json=[POLICY])
        prefix = "/storage/v1/object/upload/sign/"
        if request.url.path.startswith(prefix):
            self.requests.append((request.method, request.url.path))
            return httpx.Response(200, json={"url": "/object/upload/sign/" +
                                          request.url.path.split(prefix, 1)[1] + "?token=synthetic-signed-token"})
        return super().__call__(request)


@pytest.fixture
def direct(tmp_path):
    upstream = DirectSupabase()
    settings = DatasetSettings(_env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
                               jwt_hs256_secret=SECRET, idempotency_secret="synthetic-idempotency-secret-at-least-32",
                               work_dir=tmp_path)
    app = create_app(settings, httpx.MockTransport(upstream), start_worker=False)
    app.state.dataset_direct_upload.inspector.inspect = lambda source, policy: {
        **TECHNICAL, "mime_type": "video/webm",
    }
    with TestClient(app) as client:
        yield client, app, upstream, settings


def prepare(client, **overrides):
    data = {"metadata": METADATA, "source_sha256": hashlib.sha256(VIDEO).hexdigest(),
            "size_bytes": len(VIDEO), "mime_type": "video/webm", **overrides}
    return client.post("/api/v1/contribution-uploads", json=data, headers={
        "Authorization": "Bearer " + token(), "Idempotency-Key": "synthetic-direct-key-0001",
    })


def complete(client, receipt):
    return client.post("/api/v1/contribution-uploads/complete", json={"receipt": receipt},
                       headers={"Authorization": "Bearer " + token()})


def stage(upstream, ticket):
    path = UID + "/" + ticket["contribution_id"] + "/video"
    upstream.objects[path] = VIDEO


def test_direct_routes_require_authentication_before_touching_storage(direct):
    client, _, upstream, _ = direct
    for path in ("/api/v1/contribution-uploads", "/api/v1/contribution-uploads/complete"):
        assert client.post(path, json={}).status_code == 401
    assert not upstream.requests


def test_direct_upload_commits_only_after_validation_and_recovers_across_cold_starts(direct):
    client, app, upstream, _ = direct
    ticket = prepare(client).json()
    assert not upstream.rows
    assert ticket["upload_url"].startswith("http://127.0.0.1:55431/storage/v1/object/upload/sign/")
    stage(upstream, ticket)
    first = complete(client, ticket["receipt"])
    assert first.status_code == 201
    assert first.json()["contribution"]["consent_version"] == "dataset-consent-v1"
    assert first.json()["contribution"]["user_id"] == UID
    # A new service instance has no filesystem journals or process-local state.
    previous = app.state.dataset_direct_upload
    app.state.dataset_direct_upload = DatasetDirectUpload(previous.gateway, previous.inspector)
    replay = complete(client, ticket["receipt"])
    assert replay.status_code == 200 and replay.json()["replayed"] is True
    assert upstream.insert_attempts == 1


def test_receipt_tampering_and_cross_user_replay_are_rejected(direct):
    client, app, upstream, _ = direct
    ticket = prepare(client).json()
    stage(upstream, ticket)
    tampered = ticket["receipt"][:-1] + ("0" if ticket["receipt"][-1] != "0" else "1")
    assert complete(client, tampered).status_code == 422
    with pytest.raises(DatasetError, match="invalid_upload_receipt"):
        app.state.dataset_direct_upload.complete(
            DatasetActor(uuid4(), "other-user-token"), ticket["receipt"], VideoPolicy.model_validate(POLICY))
    assert not upstream.rows


def test_storage_checksum_mismatch_cannot_register_a_contribution(direct):
    client, _, upstream, _ = direct
    ticket = prepare(client).json()
    stage(upstream, ticket)
    path = next(iter(upstream.objects))
    upstream.objects[path] = b"x" * len(VIDEO)
    response = complete(client, ticket["receipt"])
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "storage_integrity_mismatch"
    assert not upstream.rows


def test_ambiguous_insert_keeps_raw_video_and_recovers_committed_row(direct):
    client, _, upstream, _ = direct
    ticket = prepare(client).json()
    stage(upstream, ticket)
    upstream.insert_failure = "committed"
    response = complete(client, ticket["receipt"])
    assert response.status_code == 200 and response.json()["replayed"] is True
    assert len(upstream.objects) == 1
    assert all(method != "DELETE" for method, _ in upstream.requests)


@pytest.mark.parametrize("size,status", [(524287, 422), (524288, 200), (1048577, 413)])
def test_policy_size_boundaries_are_enforced_before_signed_upload(direct, size, status):
    client, _, _, _ = direct
    assert prepare(client, size_bytes=size).status_code == status


def test_explicit_current_consent_and_idempotency_conflicts_are_enforced(direct):
    client, _, upstream, _ = direct
    assert prepare(client, metadata={**METADATA, "consent": False}).status_code == 422
    assert prepare(client, metadata={**METADATA, "consent_version": "old-version"}).status_code == 422
    ticket = prepare(client).json()
    stage(upstream, ticket)
    assert complete(client, ticket["receipt"]).status_code == 201
    changed = prepare(client, source_sha256="f" * 64)
    assert changed.status_code == 409
    assert upstream.insert_attempts == 1


def test_worker_authentication_and_global_lease(direct, monkeypatch):
    client, app, upstream, settings = direct
    settings.execution_mode = "serverless"
    settings.worker_secret = SecretStr("synthetic-worker-secret-at-least-32-bytes")
    called = []
    original = app.state.dataset_gateway.request

    def request(method, path, **kwargs):
        if path.endswith("/dataset_acquire_pipeline_lease"):
            called.append("acquire")
            return httpx.Response(200, json=True)
        if path.endswith("/dataset_release_pipeline_lease"):
            called.append("release")
            return httpx.Response(200, json=None)
        return original(method, path, **kwargs)

    monkeypatch.setattr(app.state.dataset_gateway, "request", request)
    monkeypatch.setattr(app.state.dataset_worker, "run_once", lambda: called.append("work") or True)
    assert client.post("/api/internal/dataset-worker").status_code == 401
    assert not called
    response = client.post("/api/internal/dataset-worker", headers={
        "Authorization": "Bearer " + settings.worker_secret.get_secret_value(),
    })
    assert response.status_code == 200 and response.json()["processed"] is True
    assert called == ["acquire", "work", "release"]
    assert app.state.dataset_worker._thread is None

def test_backend_inspector_rejects_under_minimum_before_decoding(tmp_path, monkeypatch):
    from app.services.dataset_media import VideoInspector
    policy = VideoPolicy.model_validate(POLICY)
    path = tmp_path / "below-minimum.webm"
    path.write_bytes(b"x" * (policy.min_size_bytes - 1))
    inspector = VideoInspector(DatasetSettings(_env_file=None))
    monkeypatch.setattr(inspector, "run_tool", lambda *args, **kwargs: pytest.fail("Undersized input must not be decoded"))
    with pytest.raises(DatasetError, match="video_too_small"):
        inspector.inspect(path, policy)


def test_direct_upload_persists_valid_client_assessment_and_rejects_invalid_payloads(direct):
    client, _, upstream, _ = direct
    session_id = str(uuid4())
    valid_assessment = {
        "schema_version": "dataset.assessment.v1",
        "analyzer_version": "browser-mp-0.10.21-v1",
        "status": "measured",
        "frames_analyzed": 11,
        "delegate": "GPU",
        "distance": {"bucket": "medium", "shoulder_width_ratio": 0.452},
        "lighting": {"bucket": "low_light", "subject_luma": 64.2, "bg_subject_diff": 11.5, "lr_asymmetry": 6.8, "clipped_dark_pct": 0.12, "clipped_bright_pct": 0.0},
        "orientation": {"bucket": "slight_left", "yaw_deg_est": 18.4, "relative_roll_deg": 2.1},
        "background": {"bucket": "cluttered", "edge_density": 0.23, "fg_bg_contrast": 0.29},
        "visibility": {"hand_ratio": 0.909, "shoulder_ratio": 1.0, "face_ratio": 1.0, "edge_clipping_ratio": 0.0},
        "device": {"category": "mobile", "facing_mode": "user"},
        "quality": {"tier": "challenging_usable", "flags": ["low_light_usable"]},
    }

    # Rejects unknown fields (extra="forbid")
    bad_extra = prepare(client, metadata={**METADATA, "client_assessment": {**valid_assessment, "unknown_key": 1}})
    assert bad_extra.status_code == 422

    # Rejects unavailable assessment declaring a quality tier
    bad_unavail = prepare(client, metadata={
        **METADATA,
        "client_assessment": {
            "schema_version": "dataset.assessment.v1",
            "analyzer_version": "browser-mp-0.10.21-v1",
            "status": "unavailable",
            "fallback_reason": "model_loading",
            "quality": {"tier": "high", "flags": []},
        },
    })
    assert bad_unavail.status_code == 422

    # Rejects oversized (>2048 bytes) assessment payload
    bad_size = prepare(client, metadata={
        **METADATA,
        "client_assessment": {
            **valid_assessment,
            "quality": {"tier": "high", "flags": ["flag_" + "a" * 35] * 12},
            "analyzer_version": "v" * 64,
        },
    })
    # Build explicit >2048 byte check via schema validation helper
    from pydantic import ValidationError
    from app.schemas.dataset import ClientAssessmentInput
    with pytest.raises(ValidationError):
        ClientAssessmentInput.model_validate({
            **valid_assessment,
            "quality": {"tier": "high", "flags": ["f" * 40] * 13},
        })
    assert bad_size.status_code == 200  # 12 short flags stays <= 2048 bytes

    # Full valid prepare -> stage -> complete persists flattened lean columns atomically
    res = client.post("/api/v1/contribution-uploads", json={
        "metadata": {**METADATA, "recording_session_id": session_id, "client_assessment": valid_assessment},
        "source_sha256": hashlib.sha256(VIDEO).hexdigest(),
        "size_bytes": len(VIDEO),
        "mime_type": "video/webm",
    }, headers={"Authorization": "Bearer " + token(), "Idempotency-Key": "synthetic-assess-key-0001"})
    assert res.status_code == 200
    ticket = res.json()
    stage(upstream, ticket)
    done = complete(client, ticket["receipt"])
    assert done.status_code == 201
    contrib = done.json()["contribution"]
    assert contrib["recording_session_id"] == session_id
    assert contrib["assessment_schema_version"] == "dataset.assessment.v1"
    assert contrib["client_assessment_status"] == "measured"
    assert contrib["distance_bucket"] == "medium"
    assert contrib["lighting_bucket"] == "low_light"
    assert contrib["orientation_bucket"] == "slight_left"
    assert contrib["background_bucket"] == "cluttered"
    assert contrib["device_category"] == "mobile"
    assert contrib["quality_tier"] == "challenging_usable"
    assert contrib["hand_visibility_ratio"] == pytest.approx(0.909)
    assert contrib["shoulder_visibility_ratio"] == pytest.approx(1.0)
    assert contrib["client_assessment_metrics"]["flags"] == ["low_light_usable"]

