from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
import threading
from uuid import uuid4
import pytest
import torch
from app.services.dataset_auth import DatasetActor
from app.services.dataset_errors import DatasetError
from app.schemas.words import WordSequence
from app.words.contract import FEATURE_VERSION, canonical_hash
from app.words.events import SQLiteEvents
from app.words.runtime import WordRuntime, score_logits
from helpers import payload


def test_concurrent_final_retries_create_one_event_and_owners_are_isolated(tmp_path):
    events = SQLiteEvents(tmp_path / "events.sqlite")
    actor = DatasetActor(uuid4(), "test-token")
    attempt = uuid4()
    result = {"model_version": "test", "decision": "UNRECOGNIZED", "label": None}
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: events.record(actor, attempt, "a" * 64, result), range(8)))
    assert len({row["id"] for row, _ in results}) == 1
    assert sum(not replay for _, replay in results) == 1
    assert len(events.list(actor, 20, 0)) == 1
    other = DatasetActor(uuid4(), "other-token")
    assert events.list(other, 20, 0) == []
    assert events.get_attempt(other, attempt, "a" * 64) is None
    with pytest.raises(DatasetError) as error:
        events.record(actor, attempt, "b" * 64, result)
    assert error.value.status == 409


class ConstantModel(torch.nn.Module):
    def __init__(self, score):
        super().__init__()
        self.score = score

    def forward(self, values, lengths):
        logits = torch.zeros((len(values), 40), device=values.device)
        logits[:, 37] = self.score
        return logits


def runtime(score=10.):
    service = WordRuntime(SimpleNamespace(max_parallel_inference=1, inference_device="cpu"))
    service.model = ConstantModel(score)
    service.metadata = {"model_version": "test-v1", "architecture": "lstm", "release_stage": "experimental",
                        "extractor": {"test": True}, "policy": {"threshold": .8, "margin": .15,
                                                                  "status": "development_only"}}
    return service


def test_real_runtime_distinguishes_recognition_rejection_and_bad_input():
    service = runtime()
    body = payload(service.metadata)
    response = service.predict(WordSequence.model_validate(body))
    assert response["decision"] == "RECOGNIZED" and response["label"] == "Terima Kasih"
    assert response["release_stage"] == "experimental"
    service.model = ConstantModel(0.)
    assert service.predict(WordSequence.model_validate(body))["decision"] == "UNRECOGNIZED"
    body["mask"] = [[0] * 49 for _ in body["mask"]]
    assert service.predict(WordSequence.model_validate(body))["decision"] == "INVALID_INPUT"


def test_wrong_extractor_or_model_version_is_not_silently_accepted():
    service = runtime()
    body = payload(service.metadata)
    body["extractor_id"] = "f" * 64
    with pytest.raises(DatasetError) as error:
        service.predict(WordSequence.model_validate(body))
    assert error.value.status == 409


def test_inference_slot_stays_reserved_until_worker_actually_finishes():
    service = runtime()
    started, release = threading.Event(), threading.Event()

    class BlockingModel(ConstantModel):
        def forward(self, values, lengths):
            started.set()
            assert release.wait(5)
            return super().forward(values, lengths)

    service.model = BlockingModel(10.)
    body = WordSequence.model_validate(payload(service.metadata))
    with ThreadPoolExecutor() as pool:
        first = pool.submit(service.predict, body)
        assert started.wait(5)
        try:
            with pytest.raises(DatasetError) as error:
                service.predict(body)
            assert error.value.status == 429
        finally:
            release.set()
        assert first.result()["decision"] == "RECOGNIZED"


def test_score_logits_temperature_and_energy_gate_rejects_ood():
    logits = [0.0] * 40
    logits[37] = 5.0
    relaxed = score_logits(logits, {"threshold": 0.5, "margin": 0.1, "temperature": 1.0, "energy_threshold": None})
    assert relaxed["recognized"] is True
    assert relaxed["energy"] < -4.0

    # Same confident logit shape, but tighter energy threshold rejects OOD input.
    gated = score_logits(logits, {"threshold": 0.5, "margin": 0.1, "temperature": 1.0, "energy_threshold": -8.0})
    assert gated["recognized"] is False
    assert gated["reason"] == "high_ood_energy"

    # Temperature > 1 softens peak confidence.
    cooled = score_logits(logits, {"threshold": 0.5, "margin": 0.1, "temperature": 2.5, "energy_threshold": None})
    assert cooled["confidence"] < relaxed["confidence"]
