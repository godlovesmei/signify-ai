import json
from types import SimpleNamespace
import pytest
import torch
from app.words.artifacts import file_hash, load_artifact, write_json
from app.words.contract import LABELS, PREPROCESS_HASH, canonical_hash
from app.words.model import TemporalClassifier
from app.words.runtime import WordRuntime


def artifact(directory):
    """Random forward-only fixture; this never fits or trains a model."""
    directory.mkdir()
    model = TemporalClassifier("gru", 64).eval()
    torch.save(model.state_dict(), directory / "model.pt")
    metadata = {"architecture": "gru", "hidden_size": 64, "dropout": .3,
                "labels": list(LABELS), "preprocess_hash": PREPROCESS_HASH,
                "checkpoint_sha256": file_hash(directory / "model.pt"),
                "model_version": "fixture-v1", "release_stage": "experimental",
                "extractor": {"fixture": True},
                "policy": {"status": "development_only", "threshold": .8, "margin": .15}}
    metadata["artifact_hash"] = canonical_hash(metadata)
    write_json(directory / "manifest.json", metadata)
    return model, metadata


def test_checkpoint_roundtrip_and_runtime_warmup(tmp_path):
    directory = tmp_path / "model"
    expected, metadata = artifact(directory)
    model, loaded = load_artifact(directory)
    values, lengths = torch.zeros((1, 8, 147)), torch.tensor([8])
    with torch.inference_mode():
        torch.testing.assert_close(model(values, lengths), expected(values, lengths))
    assert loaded == metadata
    runtime = WordRuntime(SimpleNamespace(artifact_dir=directory, inference_device="cpu",
                                         max_parallel_inference=1, max_body_bytes=524288))
    runtime.load()
    config = runtime.config()
    assert config["ready"] is True
    assert config["extractor_id"] == canonical_hash(metadata["extractor"])
    assert config["stream"]["per_word_buttons"] is False


@pytest.mark.parametrize("tamper", ["manifest", "labels", "preprocessing", "checkpoint"])
def test_artifact_corruption_fails_closed(tmp_path, tamper):
    directory = tmp_path / "model"
    _, metadata = artifact(directory)
    if tamper == "checkpoint":
        (directory / "model.pt").write_bytes(b"corrupt checkpoint")
    else:
        if tamper == "labels": metadata["labels"].reverse()
        if tamper == "preprocessing": metadata["preprocess_hash"] = "0" * 64
        if tamper == "manifest": metadata["hidden_size"] = 128
        else:
            metadata.pop("artifact_hash")
            metadata["artifact_hash"] = canonical_hash(metadata)
        write_json(directory / "manifest.json", metadata)
    with pytest.raises(ValueError, match="checksum|contract"):
        load_artifact(directory)
    runtime = WordRuntime(SimpleNamespace(artifact_dir=directory, inference_device="cpu", max_parallel_inference=1))
    runtime.load()
    assert runtime.model is None and runtime.metadata is None
    assert runtime.load_error == "ValueError"


def test_missing_model_exposes_not_ready_configuration(tmp_path):
    runtime = WordRuntime(SimpleNamespace(artifact_dir=tmp_path, inference_device="cpu",
                                         max_parallel_inference=1, max_body_bytes=524288))
    runtime.load()
    config = runtime.config()
    assert config["ready"] is False and config["release_stage"] == "not_ready"
    assert config["model_version"] is None and config["extractor_id"] is None
