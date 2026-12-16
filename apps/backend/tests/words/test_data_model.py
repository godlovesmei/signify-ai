from collections import Counter
import json
import numpy as np
import pytest
import torch
from app.words.contract import FEATURE_COUNT_V2, FEATURE_VERSION_V2, LABELS
from training.words.augment import augment_sequence, build_synthetic_negatives
from training.words.data import prepare, grouped_split, load_manifest
from app.words.model import MaskedOnnxWrapper, TemporalClassifier, build_word_model, require_cuda
from training.words.training import _fit, compute_signer_balanced_weights, select_policy, train_multisigner_models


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


def test_signer_balanced_weights_equalize_classes_and_dampen_with_cap():
    meta = (
        [{"class_index": 0, "signer_id": "kaggle_s0"}] * 100
        + [{"class_index": 0, "signer_id": "contrib:meiske"}] * 10
        + [{"class_index": 0, "signer_id": "contrib:tiny"}] * 1
        + [{"class_index": 1, "signer_id": "kaggle_s0"}] * 35
        + [{"class_index": 1, "signer_id": "contrib:meiske"}] * 10
        + [{"class_index": 1, "signer_id": "contrib:bunga"}] * 10
        + [{"class_index": 1, "signer_id": "wl_signer_00"}] * 10
    )
    # Default locked parameters: alpha=0.5, per_class_cap=6.0
    weights = compute_signer_balanced_weights(meta)
    assert np.isclose(weights.sum(), 1.0)
    cls0 = sum(w for w, m in zip(weights, meta) if m["class_index"] == 0)
    cls1 = sum(w for w, m in zip(weights, meta) if m["class_index"] == 1)
    assert np.isclose(cls0, 0.5) and np.isclose(cls1, 0.5)

    # Within class 0, tiny (1 clip) vs kaggle (100 clips) has raw sqrt ratio 10x, capped strictly to 6.0x.
    w_k0 = next(w for w, m in zip(weights, meta) if m["class_index"] == 0 and m["signer_id"] == "kaggle_s0")
    w_m0 = next(w for w, m in zip(weights, meta) if m["class_index"] == 0 and m["signer_id"] == "contrib:meiske")
    w_t0 = next(w for w, m in zip(weights, meta) if m["class_index"] == 0 and m["signer_id"] == "contrib:tiny")
    assert np.isclose(w_t0 / w_k0, 6.0)
    assert np.isclose(w_m0 / w_k0, np.sqrt(100.0 / 10.0))

    # Explicit alpha=1.0, per_class_cap=None reproduces exact equal signer mass (1/6 each in class 0).
    legacy = compute_signer_balanced_weights(meta, alpha=1.0, per_class_cap=None)
    k0_mass = sum(w for w, m in zip(legacy, meta) if m["class_index"] == 0 and m["signer_id"] == "kaggle_s0")
    t0_mass = sum(w for w, m in zip(legacy, meta) if m["class_index"] == 0 and m["signer_id"] == "contrib:tiny")
    assert np.isclose(k0_mass, 1.0 / 6.0) and np.isclose(t0_mass, 1.0 / 6.0)

    with pytest.raises(ValueError):
        compute_signer_balanced_weights(meta, alpha=1.5)
    with pytest.raises(ValueError):
        compute_signer_balanced_weights(meta, per_class_cap=0.5)


def test_training_never_falls_back_to_cpu(monkeypatch):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    with pytest.raises(RuntimeError, match="CPU fallback is disabled"):
        require_cuda("cuda:0")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    with pytest.raises(RuntimeError, match="CPU fallback is disabled"):
        require_cuda("cpu")


def test_fit_supports_lr_t_max_decoupled_from_refit_epochs(tmp_path):
    import inspect

    sig = inspect.signature(_fit)
    assert "lr_t_max" in sig.parameters
    if not torch.cuda.is_available():
        pytest.skip("CUDA required for _fit smoke check")
    seq = np.zeros((12, FEATURE_COUNT_V2), dtype=np.float32)
    samples = [(seq.copy(), i % len(LABELS), f"s{i}") for i in range(8)]
    _, info = _fit(
        "lstm",
        samples,
        None,
        tmp_path / "refit_t_max",
        epochs=2,
        batch_size=4,
        hidden_size=64,
        seed=17,
        device="cuda:0",
        stop_early=False,
        input_size=FEATURE_COUNT_V2,
        feature_version=FEATURE_VERSION_V2,
        augment=True,
        augment_profile="v3",
        lr_t_max=120,
    )
    assert info["epochs_run"] == 2
    assert info["lr_t_max"] == 120

    # Default lr_t_max=None anneals fully over refit epochs
    _, info_full = _fit(
        "lstm",
        samples,
        None,
        tmp_path / "refit_t_max_default",
        epochs=2,
        batch_size=4,
        hidden_size=64,
        seed=17,
        device="cuda:0",
        stop_early=False,
        input_size=FEATURE_COUNT_V2,
        feature_version=FEATURE_VERSION_V2,
        augment=True,
        augment_profile="v3",
    )
    assert info_full["epochs_run"] == 2
    assert info_full["lr_t_max"] == 2


def test_select_policy_uses_real_ood_guardrail_and_avoids_overly_tight_energy_cut():
    """Verify select_policy with real_ood_samples does not veto on synthetic prefixes,
    expands energy candidates toward real_ood_energy, and prefers looser/no energy cut
    when real_ood_val_far <= 0.08 is already satisfied.
    """
    class _ControlledLogitModel(torch.nn.Module):
        """Encodes controlled logit sharpness via feature[0, 0] marker."""
        def forward(self, values, lengths):
            batch = values.shape[0]
            out = torch.zeros((batch, len(LABELS)), dtype=torch.float32, device=values.device)
            for i in range(batch):
                tag = float(values[i, 0, 0].item())
                cls_id = int(round(float(values[i, 0, 1].item()))) % len(LABELS)
                if tag > 2.5:  # known validation: very sharp (energy ~ -7.0)
                    out[i, cls_id] = 7.0
                elif tag > 1.5:  # unseen signer: correct, moderate energy (~ -5.0)
                    out[i, cls_id] = 5.0
                elif tag > 0.5:  # real OOD (case A): flat/low confidence (energy ~ -3.7)
                    out[i, :] = 0.0
                else:  # real OOD (case B): high softmax conf, higher energy (~ -3.6 vs unseen -5.0)
                    out[i, :] = -2.0
                    out[i, 0] = 2.0
            return out

    def _make_sample(tag: float, cls_id: int, sid: str, steps: int = 20):
        arr = np.zeros((steps, FEATURE_COUNT_V2), dtype=np.float32)
        arr[:, 0] = tag
        arr[:, 1] = float(cls_id)
        return (arr, cls_id, sid)

    model = _ControlledLogitModel().eval()
    known = [_make_sample(3.0, i % len(LABELS), f"k{i}") for i in range(20)]
    unseen = [_make_sample(2.0, i % len(LABELS), f"u{i}") for i in range(10)]
    real_ood_flat = [_make_sample(1.0, -1, f"o{i}") for i in range(25)]

    # Case A: flat real OOD rejected cleanly by softmax alone -> should pick energy_threshold=None
    # even though synthetic prefixes built from `known` still trigger tag=3.0 (high synth acceptance).
    pol_a = select_policy(
        model,
        known,
        "cpu",
        feature_version=FEATURE_VERSION_V2,
        calibrate_ood=True,
        seed=17,
        unseen_val_samples=unseen,
        real_ood_samples=real_ood_flat,
    )
    assert pol_a["constraints_met"] is True
    assert pol_a["real_ood_val_far"] <= 0.08
    assert pol_a["unseen_val_final_success"] == 1.0
    assert pol_a["known_final_success"] == 1.0
    assert pol_a["energy_threshold"] is None
    assert pol_a["synthetic_prefix_acceptance"] is not None
    searched_thresholds = {c["threshold"] for c in pol_a["search"]}
    assert 0.88 in searched_thresholds and 0.92 in searched_thresholds

    # Case B: high-confidence real OOD requires an energy gate, while unseen_val sits between known and OOD.
    real_ood_sharp = [_make_sample(0.0, -1, f"os{i}") for i in range(25)]
    pol_b = select_policy(
        model,
        known,
        "cpu",
        feature_version=FEATURE_VERSION_V2,
        calibrate_ood=True,
        seed=17,
        unseen_val_samples=unseen,
        real_ood_samples=real_ood_sharp,
    )
    assert pol_b["constraints_met"] is True
    assert pol_b["real_ood_val_far"] <= 0.08
    assert pol_b["unseen_val_final_success"] == 1.0
    assert pol_b["known_final_success"] == 1.0
    assert pol_b["energy_threshold"] is not None


def test_train_multisigner_fixed_refit_epochs_validation_and_direct_refit(tmp_path):
    from app.words.artifacts import file_hash
    from app.words.contract import canonical_hash, get_feature_spec

    # Fail-closed validation checks (work even before CUDA check)
    with pytest.raises(ValueError, match="exactly one architecture"):
        train_multisigner_models(
            tmp_path,
            tmp_path / "out_bad_arch",
            architectures=("bigru_attn", "mstcn_attn"),
            fixed_refit_epochs=20,
        )
    with pytest.raises(ValueError, match="fixed_refit_epochs must be between 1 and 1000"):
        train_multisigner_models(
            tmp_path,
            tmp_path / "out_bad_ep",
            architectures=("bigru_attn",),
            fixed_refit_epochs=0,
        )

    if not torch.cuda.is_available():
        pytest.skip("CUDA required for direct refit smoke test")

    # End-to-end 2-epoch direct refit smoke test on synthetic 40-class multi-signer manifest
    spec = get_feature_spec(FEATURE_VERSION_V2)
    work = tmp_path / "ms_work"
    (work / "features").mkdir(parents=True)
    samples = []
    for idx, label in enumerate(LABELS):
        for split in ("train", "validation"):
            cid = f"s_{idx}_{split}"
            npz_path = work / "features" / f"{cid}.npz"
            arr = np.zeros((16, FEATURE_COUNT_V2), dtype=np.float32)
            arr[:, (idx % 49) * 3] = 0.2
            arr[:, (idx % 49) * 3 + 2] = 1.0
            np.savez_compressed(npz_path, features=arr)
            samples.append({
                "id": cid,
                "source": "synthetic",
                "signer_id": "kaggle_s0",
                "label": label,
                "class_index": idx,
                "split": split,
                "inner_split": "fit" if split == "train" else None,
                "npz_path": str(npz_path),
                "cache_sha256": file_hash(npz_path),
                "needs_preprocess_from_raw": False,
            })
    manifest = {
        "version": 2,
        "format": "multisigner_manifest_v1",
        "mode": "production",
        "holdout_signer": None,
        "feature_version": FEATURE_VERSION_V2,
        "preprocess_hash": spec["preprocess_hash"],
        "labels": list(LABELS),
        "extractor": {"runtime": "test"},
        "split_status": "multisigner_production_test",
        "signer_independent": False,
        "train_signers": ["kaggle_s0"],
        "holdout_unusable_count": 0,
        "holdout_excluded": [],
        "samples": samples,
        "unseen_val_samples": [],
        "ood_val_samples": [],
        "limitations": [],
    }
    manifest["manifest_hash"] = canonical_hash(manifest)
    (work / "multisigner_manifest.json").write_text(json.dumps(manifest))

    out = tmp_path / "out_direct"
    meta = train_multisigner_models(
        work,
        out,
        architectures=("bigru_attn",),
        epochs=120,
        batch_size=16,
        hidden_size=64,
        seed=17,
        device="cuda:0",
        fixed_refit_epochs=2,
    )
    assert meta["architecture"] == "bigru_attn"
    assert meta["selection"]["candidates"] == []
    assert "fixed_refit_epochs=2" in meta["selection"]["rule"]
    assert meta["training_config"]["fixed_refit_epochs"] == 2
    assert meta["refit"]["epochs_run"] == 2
    assert meta["refit"]["lr_t_max"] == 2
    assert not (out / "candidates").exists()
    assert (out / "model.pt").exists()

