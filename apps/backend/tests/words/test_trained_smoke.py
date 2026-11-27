"""Opt-in real-checkpoint ASGI smoke test using validation clips, never test tuning."""
import asyncio
import json
import os
from pathlib import Path
from uuid import uuid4
import httpx
import numpy as np
import pytest
from app.config.word_settings import WordSettings
from app.services.dataset_auth import DatasetActor
from app.words.artifacts import write_json
from app.words.contract import FEATURE_VERSION, canonical_hash
from word_main import create_app


@pytest.mark.skipif(not os.getenv("WORD_SMOKE_ARTIFACT_DIR"), reason="Opt-in real model/cache required")
def test_frozen_gpu_trained_artifact_serves_validation_sequences(tmp_path):
    directory = Path(os.environ["WORD_SMOKE_ARTIFACT_DIR"]).resolve()
    work = Path(os.environ["WORD_SMOKE_WORK_DIR"]).resolve()
    metadata = json.loads((directory / "manifest.json").read_text())
    assert metadata["gpu"]["training_parameter_device"].startswith("cuda:")
    assert metadata["gpu"]["cpu_fallback_allowed"] is False
    predictions = json.loads((directory / "validation_predictions.json").read_text())
    selected = max(predictions, key=lambda row: row["confidence"])
    uncertain = min(predictions, key=lambda row: row["confidence"])
    feature_version = metadata.get("feature_version", FEATURE_VERSION)

    def body(row, prefix_fraction=None):
        with np.load(work / "features" / (row["id"] + ".npz"), allow_pickle=False) as cache:
            ts = cache["timestamps_ms"]
            lm = cache["landmarks"]
            mk = cache["mask"]
            if prefix_fraction is not None:
                cut = max(10, int(len(ts) * prefix_fraction))
                ts, lm, mk = ts[:cut], lm[:cut], mk[:cut]
            return {"attempt_id": str(uuid4()), "model_version": metadata["model_version"],
                    "feature_version": feature_version, "extractor_id": canonical_hash(metadata["extractor"]),
                    "final": True, "orientation": "unmirrored", "width": int(cache["width"]),
                    "height": int(cache["height"]), "timestamps_ms": ts.tolist(),
                    "landmarks": lm.tolist(), "mask": mk.tolist()}

    actor = DatasetActor(uuid4(), "synthetic-smoke-session")

    class IsolatedAuth:
        def authenticate(self, header):
            assert header == "Bearer synthetic-smoke-session"
            return actor

    def no_network(_request):
        raise AssertionError("This smoke test must never contact a real service.")

    settings = WordSettings(_env_file=None, artifact_dir=directory, inference_device="cpu",
                            anon_key="synthetic-smoke-public", sqlite_path=tmp_path / "events.sqlite")
    app = create_app(settings, httpx.MockTransport(no_network), auth=IsolatedAuth())

    async def scenario():
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://smoke") as client:
                headers = {"Authorization": "Bearer synthetic-smoke-session"}
                assert (await client.get("/ready")).status_code == 200
                config = (await client.get("/api/v1/words/config", headers=headers)).json()
                assert len(config["labels"]) == 40 and config["event_store_ready"] is True
                timings, successful = [], []
                for _ in range(10):
                    sequence = body(selected)
                    response = await client.post("/api/v1/words/predict", headers=headers, json=sequence)
                    assert response.status_code == 200, response.text
                    result = response.json()
                    assert result["decision"] == "RECOGNIZED" and result["label"] == selected["prediction"]
                    timings.append({k: result[k] for k in ("inference_ms", "processing_ms")})
                    successful.append(result)
                retry = await client.post("/api/v1/words/predict", headers=headers, json=sequence)
                assert retry.json()["event_id"] == successful[-1]["event_id"] and retry.json()["replayed"] is True
                rejected_payload = (
                    body(uncertain)
                    if uncertain["confidence"] < metadata["policy"]["threshold"]
                    or metadata["policy"].get("energy_threshold") is not None
                    else body(selected, prefix_fraction=0.25)
                )
                rejected = await client.post("/api/v1/words/predict", headers=headers, json=rejected_payload)
                assert rejected.status_code == 200 and rejected.json()["decision"] == "UNRECOGNIZED"
                invalid = body(selected)
                invalid["mask"] = [[0] * 49 for _ in invalid["mask"]]
                missing = await client.post("/api/v1/words/predict", headers=headers, json=invalid)
                assert missing.status_code == 200 and missing.json()["decision"] == "INVALID_INPUT"
                history = (await client.get("/api/v1/words/events", headers=headers)).json()["items"]
                assert len(history) == 12
                report = {"artifact_hash": metadata["artifact_hash"], "source_subset": "validation",
                          "auth": "isolated fixture; real JWT validation tested separately", "event_store": "temporary SQLite",
                          "training_device": metadata["gpu"]["training_parameter_device"], "inference_device": "cpu",
                          "recognized_requests": 10, "replayed_without_duplicate": True,
                          "unrecognized_requests": 1, "invalid_input_requests": 1, "history_events": len(history),
                          "timings_ms": timings, "camera_to_render_measured": False,
                          "latency_summary_ms": {key: {"median": float(np.median([r[key] for r in timings])),
                                                       "p95": float(np.percentile([r[key] for r in timings], 95))}
                                                 for key in ("inference_ms", "processing_ms")}}
                if os.getenv("WORD_SMOKE_REPORT"):
                    write_json(os.environ["WORD_SMOKE_REPORT"], report)

    asyncio.run(scenario())
