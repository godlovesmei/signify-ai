from collections import Counter
import json
import numpy as np
import pytest
import torch
from app.words.contract import FEATURE_COUNT_V2, FEATURE_VERSION_V2, LABELS
from training.words.augment import augment_sequence, build_synthetic_negatives
from training.words.data import prepare, grouped_split, load_manifest
from app.words.model import MaskedOnnxWrapper, TemporalClassifier, build_word_model, require_cuda
from training.words.training import _fit, compute_signer_balanced_weights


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


@pytest.mark.parametrize("architecture", ["lstm", "gru", "mean", "mstcn_attn", "conformer_lite", "bilstm_attn", "bigru_attn"])
def test_padded_steps_do_not_change_model_prediction(architecture):
    # Inference-only CPU unit check, not a training run.
    torch.manual_seed(7)
    model = build_word_model(architecture, input_size=FEATURE_COUNT_V2, hidden_size=64).eval()
    wrapper = MaskedOnnxWrapper(model).eval()
    values = torch.randn((1, 12, FEATURE_COUNT_V2))
    padded = torch.cat([values, torch.randn((1, 10, FEATURE_COUNT_V2))], 1)
    mask_short = torch.ones((1, 12), dtype=torch.float32)
    mask_padded = torch.cat([torch.ones((1, 12)), torch.zeros((1, 10))], 1)
    with torch.inference_mode():
        out_short = model(values, torch.tensor([12]))
        out_padded = model(padded, torch.tensor([12]))
        torch.testing.assert_close(out_short, out_padded, atol=1e-5, rtol=1e-5)
        torch.testing.assert_close(wrapper(values, mask_short), wrapper(padded, mask_padded), atol=1e-5, rtol=1e-5)
        torch.testing.assert_close(out_short, wrapper(values, mask_short), atol=1e-5, rtol=1e-5)


def test_augment_sequence_and_synthetic_negatives_preserve_contracts():
    rng = np.random.default_rng(42)
    seq_a = np.zeros((24, FEATURE_COUNT_V2), dtype=np.float32)
    seq_a[:, 0:147:3] = 0.25
    seq_a[:, 1:147:3] = -0.15
    seq_a[:, 2:147:3] = 1.0
    seq_b = seq_a.copy()
    seq_b[:, 0:147:3] = -0.25
    aug = augment_sequence(seq_a, rng, feature_version=FEATURE_VERSION_V2)
    assert aug.dtype == np.float32
    assert aug.shape[1] == FEATURE_COUNT_V2 and aug.shape[0] >= 4
    assert np.isfinite(aug).all()
    assert float(np.max(np.abs(aug))) <= 5.0
    negatives = build_synthetic_negatives(
        [(seq_a, 0, "a"), (seq_b, 1, "b")],
        feature_version=FEATURE_VERSION_V2,
        seed=7,
    )
    assert len(negatives) >= 4
    for neg, neg_label, _ in negatives:
        assert neg_label == -1
        assert neg.shape[1] == FEATURE_COUNT_V2 and neg.shape[0] >= 4
        assert np.isfinite(neg).all()


def test_v3_augmentation_synthesizes_resting_hand_and_stays_bounded():
    rng = np.random.default_rng(123)
    # Single-handed right-hand sequence (left hand completely absent, mask 0)
    seq = np.zeros((28, FEATURE_COUNT_V2), dtype=np.float32)
    seq[:, 21 * 3 : 42 * 3 : 3] = -0.25
    seq[:, 21 * 3 + 1 : 42 * 3 : 3] = 0.15
    seq[:, 21 * 3 + 2 : 42 * 3 : 3] = 1.0
    seq[:, 42 * 3 + 2 : 49 * 3 : 3] = 1.0

    saw_resting_left = False
    for _ in range(20):
        aug = augment_sequence(seq, rng, feature_version=FEATURE_VERSION_V2, profile="v3")
        assert aug.dtype == np.float32
        assert aug.shape[1] == FEATURE_COUNT_V2 and aug.shape[0] >= 8
        assert np.isfinite(aug).all()
        assert float(np.max(np.abs(aug))) <= 5.0
        if float(aug[:, 2 : 21 * 3 : 3].mean()) > 0.3:
            saw_resting_left = True
    assert saw_resting_left


def test_signer_balanced_weights_equalize_classes_and_signers():
    meta = (
        [{"class_index": 0, "signer_id": "kaggle_s0"}] * 35
        + [{"class_index": 0, "signer_id": "contrib:meiske"}] * 10
        + [{"class_index": 0, "signer_id": "contrib:bunga"}] * 10
        + [{"class_index": 1, "signer_id": "kaggle_s0"}] * 35
        + [{"class_index": 1, "signer_id": "contrib:meiske"}] * 10
        + [{"class_index": 1, "signer_id": "contrib:bunga"}] * 10
        + [{"class_index": 1, "signer_id": "wl_signer_00"}] * 10
    )
    weights = compute_signer_balanced_weights(meta)
    assert np.isclose(weights.sum(), 1.0)
    cls0 = sum(w for w, m in zip(weights, meta) if m["class_index"] == 0)
    cls1 = sum(w for w, m in zip(weights, meta) if m["class_index"] == 1)
    assert np.isclose(cls0, 0.5) and np.isclose(cls1, 0.5)
    # Within class 0 (3 signers), Kaggle (35 clips) and Meiske (10 clips) must carry identical total mass (1/6 each).
    k0 = sum(w for w, m in zip(weights, meta) if m["class_index"] == 0 and m["signer_id"] == "kaggle_s0")
    m0 = sum(w for w, m in zip(weights, meta) if m["class_index"] == 0 and m["signer_id"] == "contrib:meiske")
    assert np.isclose(k0, 1.0 / 6.0) and np.isclose(m0, 1.0 / 6.0)


def test_training_never_falls_back_to_cpu(monkeypatch):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    with pytest.raises(RuntimeError, match="CPU fallback is disabled"):
        require_cuda("cuda:0")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    with pytest.raises(RuntimeError, match="CPU fallback is disabled"):
        require_cuda("cpu")

