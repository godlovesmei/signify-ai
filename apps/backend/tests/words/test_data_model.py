from collections import Counter
import json
import numpy as np
import pytest
import torch
from app.words.contract import LABELS
from training.words.data import prepare, grouped_split, load_manifest
from app.words.model import TemporalClassifier, require_cuda
from training.words.training import _fit


def test_recording_groups_do_not_cross_split_even_across_labels():
    rows = [{"id": f"{label}-{i}", "group_id": str(i), "label": label} for label in ("A", "B") for i in range(20)]
    result = grouped_split(rows, {"train": .7, "val": .15, "test": .15}, 17)
    for i in range(20):
        assert result[f"A-{i}"] == result[f"B-{i}"]
    assert result == grouped_split(rows, {"train": .7, "val": .15, "test": .15}, 17)


def test_private_training_path_refuses_cpu_before_optimizer_creation(tmp_path):
    with pytest.raises(RuntimeError, match="CUDA is mandatory"):
        _fit("lstm", [], [], tmp_path, 1, 16, 64, 17, "cpu")


def test_manifest_marks_unknown_parentage_and_detects_post_split_changes(tmp_path):
    raw, work = tmp_path / "raw", tmp_path / "work"
    for label in LABELS:
        (raw / label).mkdir(parents=True)
        for i in range(6):
            (raw / label / f"{i}.mp4").write_bytes(f"synthetic-manifest-only:{label}:{i}".encode())
    with pytest.raises(ValueError, match="Unknown recording parents"):
        prepare(raw, work)
    manifest = prepare(raw, work, allow_unverified=True)
    assert manifest["signer_independent"] is False
    assert manifest["split_status"] == "provisional_same_signer_file_split"
    for split in ("train", "validation", "test"):
        assert {r["label"] for r in manifest["rows"] if r["split"] == split} == set(LABELS)
    manifest["rows"][0]["label"] = "changed"
    (work / "manifest.json").write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="Manifest changed"):
        load_manifest(work)


@pytest.mark.parametrize("architecture", ["lstm", "gru", "mean"])
def test_padded_steps_do_not_change_model_prediction(architecture):
    # Inference-only CPU unit check, not a training run.
    torch.manual_seed(7)
    model = TemporalClassifier(architecture).eval()
    values = torch.randn((1, 12, 147))
    padded = torch.cat([values, torch.randn((1, 10, 147))], 1)
    with torch.inference_mode():
        torch.testing.assert_close(model(values, torch.tensor([12])), model(padded, torch.tensor([12])))


def test_training_never_falls_back_to_cpu(monkeypatch):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    with pytest.raises(RuntimeError, match="CPU fallback is disabled"):
        require_cuda("cuda:0")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    with pytest.raises(RuntimeError, match="CPU fallback is disabled"):
        require_cuda("cpu")

