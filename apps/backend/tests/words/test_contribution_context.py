import io
import json
from types import SimpleNamespace
from uuid import uuid4
import httpx
import pytest
from pydantic import SecretStr
from app.config.dataset_settings import DatasetSettings
from app.schemas.dataset import ContributionInput
from app.services.dataset_auth import DatasetActor
from app.services.dataset_errors import DatasetError
from app.services.dataset_gateway import DatasetGateway
from app.services.dataset_service import DatasetService
from app.words.events import SupabaseEvents


def test_event_context_is_checked_with_owner_filter_and_caller_jwt():
    uid, event = uuid4(), uuid4()
    seen = []

    def handle(request):
        seen.append(request)
        assert request.url.path == "/rest/v1/word_recognition_events"
        assert request.url.params["user_id"] == "eq." + str(uid)
        assert request.headers["authorization"] == "Bearer synthetic-user-token"
        return httpx.Response(200, json=[])

    gateway = DatasetGateway(DatasetSettings(_env_file=None, anon_key="synthetic-public"), httpx.MockTransport(handle))
    try:
        with pytest.raises(DatasetError) as error:
            gateway.check_recognition_event(event, uid, "synthetic-user-token")
        assert error.value.code == "invalid_recognition_context" and len(seen) == 1
    finally:
        gateway.close()


def test_invalid_source_event_is_rejected_before_copy_or_video_decode(tmp_path):
    def deny(*_args):
        raise DatasetError(422, "invalid_recognition_context", "synthetic invalid context")

    gateway = SimpleNamespace(settings=SimpleNamespace(max_parallel_uploads=1,
        idempotency_secret=SecretStr("synthetic-idempotency-secret-at-least-32")),
        check_label=lambda *_args: None, check_recognition_event=deny)
    source = io.BytesIO(b"synthetic-not-decoded")
    service = DatasetService(gateway, None)
    metadata = ContributionInput(proposed_label_text="Makan", consent=True, consent_version="synthetic",
                                 recognition_event_id=uuid4())
    policy = SimpleNamespace(consent_version="synthetic")
    with pytest.raises(DatasetError) as err:
        service.upload(DatasetActor(uuid4(), "synthetic-token"), source, metadata, policy, "synthetic-operation-key")
    assert err.value.code == "invalid_recognition_context"
    assert source.tell() == 0


def test_supabase_model_registration_uses_trusted_atomic_rpc():
    seen = []

    def handle(request):
        seen.append(request)
        assert request.url.path == "/rest/v1/rpc/word_register_model"
        assert request.headers["apikey"] == "synthetic-service"
        return httpx.Response(204)

    settings = DatasetSettings(_env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service")
    gateway = DatasetGateway(settings, httpx.MockTransport(handle))
    try:
        SupabaseEvents(gateway).register_model({"model_version": "test", "artifact_hash": "a" * 64,
            "labels": [str(i) for i in range(40)], "feature_version": "test",
            "preprocess_hash": "b" * 64, "release_stage": "experimental"})
        assert len(seen) == 1
    finally:
        gateway.close()


def test_supabase_events_use_owner_reads_and_trusted_idempotent_write():
    uid, attempt, event = uuid4(), uuid4(), uuid4()
    actor = DatasetActor(uid, "synthetic-user-token")
    row = {"id": str(event), "user_id": str(uid), "attempt_id": str(attempt), "payload_hash": "a" * 64,
           "created_at": "2026-11-17T00:00:00Z", "result": {"model_version": "test", "decision": "UNRECOGNIZED"}}

    def handle(request):
        if request.method == "GET":
            assert request.headers["authorization"] == "Bearer synthetic-user-token"
            assert request.url.params["user_id"] == "eq." + str(uid)
            return httpx.Response(200, json=[row])
        assert request.url.path == "/rest/v1/rpc/word_record_event"
        assert request.headers["apikey"] == "synthetic-service"
        sent = json.loads(request.content)
        assert sent["p_user_id"] == str(uid) and sent["p_attempt_id"] == str(attempt)
        assert sent["p_payload_hash"] == "a" * 64
        return httpx.Response(200, json={"event": row, "replayed": True})

    gateway = DatasetGateway(DatasetSettings(_env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service"),
                             httpx.MockTransport(handle))
    try:
        events = SupabaseEvents(gateway)
        assert events.get_attempt(actor, attempt, "a" * 64) == row
        assert events.list(actor, 20, 0) == [row]
        assert events.record(actor, attempt, "a" * 64, row["result"]) == (row, True)
    finally:
        gateway.close()


@pytest.mark.parametrize("many,content", [(True, b"html error"), (True, b"{}"), (True, b"[null]"),
                                         (False, b"[]"), (False, b"{}"), (False, b"null")])
def test_malformed_event_store_responses_are_retryable_service_errors(many, content):
    with pytest.raises(DatasetError) as error:
        SupabaseEvents.decode(httpx.Response(200, content=content), many=many)
    assert error.value.status == 503 and error.value.retryable is True
