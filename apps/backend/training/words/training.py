"""CUDA-only training, internal model selection, OOD calibration, ONNX export & held-out evaluation."""
import os
os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
from datetime import datetime, timezone
import json
from pathlib import Path
import random
import shutil
import time
import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader, Dataset
from app.words.contract import (
    FEATURE_VERSION,
    LABELS,
    canonical_hash,
    get_feature_spec,
)
from app.words.artifacts import load_artifact
from app.words.model import (
    MaskedOnnxWrapper,
    TEMPORAL_ARCHITECTURES,
    build_word_model,
    require_cuda,
)
from .augment import augment_sequence, build_synthetic_negatives
from .data import file_hash, load_manifest, write_json


def classification_metrics(truth, prediction):
    confusion = np.zeros((len(LABELS), len(LABELS)), dtype=np.int64)
    for actual, predicted in zip(truth, prediction):
        confusion[int(actual), int(predicted)] += 1
    tp = np.diag(confusion)
    support, predicted_count = confusion.sum(1), confusion.sum(0)
    precision = np.divide(tp, predicted_count, out=np.zeros(len(LABELS)), where=predicted_count != 0)
    recall = np.divide(tp, support, out=np.zeros(len(LABELS)), where=support != 0)
    f1 = np.divide(2 * precision * recall, precision + recall,
                   out=np.zeros(len(LABELS)), where=precision + recall != 0)
    return {"samples": int(support.sum()), "accuracy": float(tp.sum() / support.sum()) if support.sum() else None,
            "macro_f1": float(f1.mean()), "confusion_matrix": confusion.tolist(),
            "per_class": {label: {"support": int(support[i]), "precision": float(precision[i]),
                                    "recall": float(recall[i]), "f1": float(f1[i])} for i, label in enumerate(LABELS)}}


def load_samples(work, manifest, predicate, require_all=True):
    work = Path(work)
    feature_version = manifest.get("feature_version", FEATURE_VERSION)
    spec = get_feature_spec(feature_version)
    report = json.loads((work / "extraction.json").read_text())
    if (report["pilot"] or report["manifest_hash"] != manifest["manifest_hash"]
            or report["preprocess_hash"] != spec["preprocess_hash"]):
        raise ValueError("Full extraction and unchanged split/feature version required.")
    extracted = {row["id"]: row for row in report["rows"]}
    samples, excluded = [], []
    for row in manifest["rows"]:
        if not row["included"] or not predicate(row):
            continue
        info = extracted.get(row["id"])
        if not info or not info["usable"]:
            excluded.append({"id": row["id"], "label": row["label"], "reason": (info or {}).get("reason", "missing_extraction")})
            continue
        path = work / "features" / (row["id"] + ".npz")
        if file_hash(path) != info["cache_sha256"]:
            raise ValueError("Feature cache checksum changed.")
        with np.load(path, allow_pickle=False) as cache:
            values = cache["features"].astype(np.float32)
        if values.shape[1:] != (spec["feature_count"],) or not 0 < len(values) <= 112 or not np.isfinite(values).all():
            raise ValueError("Invalid cached feature tensor.")
        samples.append((values, row["class_index"], row["id"]))
    if require_all and {s[1] for s in samples} != set(range(len(LABELS))):
        missing = sorted(set(range(len(LABELS))) - {s[1] for s in samples})
        raise ValueError("Usable data missing for classes: " + ", ".join(LABELS[i] for i in missing))
    return samples, excluded, report


class SequenceDataset(Dataset):
    def __init__(self, samples, *, augment=False, feature_version=FEATURE_VERSION, seed=17):
        self.samples = samples
        self.augment = augment
        self.feature_version = feature_version
        self.rng = np.random.default_rng(seed)

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, index):
        values, label, sid = self.samples[index]
        if self.augment:
            values = augment_sequence(values, self.rng, feature_version=self.feature_version)
        return values, label, sid


def collate(samples):
    feat_dim = samples[0][0].shape[1]
    lengths = torch.tensor([len(s[0]) for s in samples], dtype=torch.long)
    values = torch.zeros((len(samples), int(lengths.max()), feat_dim), dtype=torch.float32)
    for i, (sequence, _, _) in enumerate(samples):
        values[i, :len(sequence)] = torch.from_numpy(sequence)
    return values, lengths, torch.tensor([s[1] for s in samples], dtype=torch.long), [s[2] for s in samples]


def seed_everything(seed):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True


def infer_logits(model, samples, device, batch_size=32):
    model.eval()
    logits_out, truth, ids = [], [], []
    with torch.inference_mode():
        for values, lengths, target, sample_ids in DataLoader(samples, batch_size=batch_size, collate_fn=collate):
            logits = model(values.to(device), lengths)
            logits_out.extend(logits.cpu().numpy())
            truth.extend(target.tolist())
            ids.extend(sample_ids)
    return np.asarray(logits_out, dtype=np.float64), np.asarray(truth, dtype=np.int64), ids


def _logits_to_probs_and_energy(logits: np.ndarray, temperature: float = 1.0):
    scaled = logits / float(temperature)
    max_val = np.max(scaled, axis=1, keepdims=True)
    exp_val = np.exp(scaled - max_val)
    sum_exp = np.sum(exp_val, axis=1, keepdims=True)
    probs = exp_val / sum_exp
    energy = -float(temperature) * (max_val[:, 0] + np.log(sum_exp[:, 0]))
    return probs, energy


def infer_samples(model, samples, device, batch_size=32, temperature=1.0):
    logits, truth, ids = infer_logits(model, samples, device, batch_size=batch_size)
    probs, _ = _logits_to_probs_and_energy(logits, temperature=temperature)
    return probs, truth, ids


def fit_temperature(logits: np.ndarray, truth: np.ndarray) -> float:
    """Deterministic NLL-minimizing scalar temperature calibration on outer validation."""
    def nll(temp: float) -> float:
        scaled = logits / temp
        max_v = np.max(scaled, axis=1, keepdims=True)
        log_probs = scaled - max_v - np.log(np.sum(np.exp(scaled - max_v), axis=1, keepdims=True))
        return float(-np.mean(log_probs[np.arange(len(truth)), truth]))

    coarse = np.linspace(0.5, 4.0, 71)
    best_t = float(min(coarse, key=nll))
    fine = np.linspace(max(0.25, best_t - 0.1), min(5.0, best_t + 0.1), 41)
    return round(float(min(fine, key=nll)), 4)


def _fit(architecture, samples, selection, output, epochs, batch_size, hidden_size, seed, device,
         stop_early=True, input_size=147, feature_version=FEATURE_VERSION, augment=False,
         label_smoothing=0.0):
    if torch.device(device).type != "cuda":
        raise RuntimeError("CUDA is mandatory for every training run; CPU fallback is disabled.")
    seed_everything(seed)
    model = build_word_model(architecture, input_size=input_size, hidden_size=hidden_size).to(device)
    if not all(p.device.type == "cuda" for p in model.parameters()):
        raise RuntimeError("Training model parameters are not on CUDA.")
    weight_decay = 1e-3 if augment else 1e-4
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=weight_decay)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(epochs, 1), eta_min=1e-5) if augment else None
    generator = torch.Generator().manual_seed(seed)
    dataset = SequenceDataset(samples, augment=augment, feature_version=feature_version, seed=seed + 101)
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=True, generator=generator, collate_fn=collate)
    output.mkdir(parents=True, exist_ok=True)
    best_f1, best_epoch, stale = -1., 0, 0
    patience = 18 if augment else 10
    history, optimizer_steps = [], 0
    started = time.perf_counter()
    for epoch in range(1, epochs + 1):
        model.train()
        loss_sum = 0.
        for values, lengths, target, _ in loader:
            values, target = values.to(device), target.to(device)
            optimizer.zero_grad(set_to_none=True)
            loss = nn.functional.cross_entropy(model(values, lengths), target, label_smoothing=label_smoothing)
            if not torch.isfinite(loss):
                raise RuntimeError("Nonfinite training loss; run stopped.")
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.)
            optimizer.step()
            optimizer_steps += 1
            loss_sum += loss.item() * len(target)
        if scheduler is not None:
            scheduler.step()
        metric = None
        if selection:
            probabilities, truth, _ = infer_samples(model, selection, device)
            metric = classification_metrics(truth, probabilities.argmax(1))
        score = metric["macro_f1"] if metric else float(epoch)
        record = {"epoch": epoch, "training_loss": loss_sum / len(samples),
                  "selection_accuracy": metric["accuracy"] if metric else None,
                  "selection_macro_f1": metric["macro_f1"] if metric else None}
        history.append(record)
        if score > best_f1 + 1e-6:
            best_f1, best_epoch, stale = score, epoch, 0
            torch.save(model.state_dict(), output / "model.pt")
        else:
            stale += 1
        write_json(output / "epochs.json", history)
        if epoch == 1 or epoch % 5 == 0:
            print(json.dumps({"architecture": architecture, "stage": "selection" if selection else "refit",
                              **record, "device": str(device)}), flush=True)
        if stop_early and stale >= patience:
            break
    model.load_state_dict(torch.load(output / "model.pt", map_location=device, weights_only=True))
    torch.cuda.synchronize(device)
    return model, {"best_epoch": best_epoch, "best_selection_macro_f1": best_f1 if selection else None,
                   "epochs_run": len(history), "seconds": time.perf_counter() - started,
                   "parameters": sum(p.numel() for p in model.parameters()),
                   "optimizer_steps": optimizer_steps, "parameter_device": str(next(model.parameters()).device)}


def select_policy(model, samples, device, *, feature_version=FEATURE_VERSION, calibrate_ood=False, seed=17):
    known_logits, truth, _ = infer_logits(model, samples, device)
    temperature = fit_temperature(known_logits, truth) if calibrate_ood else 1.0
    probabilities, known_energy = _logits_to_probs_and_energy(known_logits, temperature=temperature)

    if calibrate_ood:
        negatives = build_synthetic_negatives(samples, feature_version=feature_version, seed=seed)
    else:
        negatives = [(seq[:max(8, int(len(seq) * fraction))], label, sid + f":prefix{fraction}")
                     for seq, label, sid in samples for fraction in (.25, .5) if len(seq) >= 16]
    if negatives:
        neg_logits, _, _ = infer_logits(model, negatives, device)
        neg_probs, neg_energy = _logits_to_probs_and_energy(neg_logits, temperature=temperature)
    else:
        neg_probs = np.empty((0, len(LABELS)))
        neg_energy = np.empty((0,))

    def accepted(scores, energies, threshold, margin, energy_threshold):
        ordered = np.sort(scores, axis=1)
        ok = (ordered[:, -1] >= threshold) & (ordered[:, -1] - ordered[:, -2] >= margin)
        if energy_threshold is not None and len(energies):
            ok = ok & (energies <= energy_threshold)
        return ok

    energy_grid = [None]
    if calibrate_ood and len(known_energy):
        for pct in (85, 90, 93, 95, 97, 99):
            energy_grid.append(round(float(np.percentile(known_energy, pct)), 4))

    choices = []
    thresholds = (.5, .6, .7, .75, .8, .85, .9, .95) if calibrate_ood else (.5, .6, .7, .8, .9, .95, .98, .99)
    margins = (0., .05, .1, .15, .2, .3, .4) if calibrate_ood else (0., .05, .1, .15, .2, .3)
    for threshold in thresholds:
        for margin in margins:
            for energy_threshold in energy_grid:
                yes = accepted(probabilities, known_energy, threshold, margin, energy_threshold)
                correct = probabilities.argmax(1) == truth
                precision = float(correct[yes].mean()) if yes.any() else 0.
                coverage = float(yes.mean())
                neg_accept = float(accepted(neg_probs, neg_energy, threshold, margin, energy_threshold).mean()) if len(neg_probs) else None
                min_precision = .95 if calibrate_ood else .90
                choices.append({
                    "threshold": threshold,
                    "margin": margin,
                    "temperature": temperature,
                    "energy_threshold": energy_threshold,
                    "known_coverage": coverage,
                    "known_accepted_precision": precision,
                    "known_final_success": float((correct & yes).mean()),
                    "synthetic_prefix_acceptance": neg_accept,
                    "constraints_met": bool(
                        coverage >= .85 and precision >= min_precision
                        and neg_accept is not None and neg_accept <= .10
                    ),
                })

    feasible = [c for c in choices if c["constraints_met"]]
    if feasible:
        selected = max(feasible, key=lambda c: (c["known_final_success"], -(c["synthetic_prefix_acceptance"] or 0.0)))
        origin = "validation_search"
    elif calibrate_ood:
        # Pick lowest synthetic negative acceptance that still preserves usable known coverage & precision.
        viable = [c for c in choices if c["known_coverage"] >= .85 and c["known_accepted_precision"] >= .92]
        selected = (
            min(viable, key=lambda c: (c["synthetic_prefix_acceptance"] if c["synthetic_prefix_acceptance"] is not None else 1.0, -c["known_final_success"]))
            if viable else next(c for c in choices if c["threshold"] == .8 and c["margin"] == .15 and c["energy_threshold"] is None)
        )
        origin = "validation_best_tradeoff" if viable else "provisional_defaults_constraints_not_met"
    else:
        selected = next(c for c in choices if c["threshold"] == .8 and c["margin"] == .15)
        origin = "provisional_defaults_constraints_not_met"

    return {
        **selected,
        "status": "development_only",
        "ood_validated": False,
        "validation_samples": len(samples),
        "synthetic_prefix_samples": len(negatives),
        "origin": origin,
        "note": "Calibrated on validation + synthetic negatives; evaluate against recorded non-target webcam clips for real OOD FAR.",
        "search": choices,
    }


def train_models(work, output, architectures, epochs=100, batch_size=16, hidden_size=64, seed=17,
                 device="cuda:0", augment=False, label_smoothing=0.0, calibrate_ood=False):
    if not 1 <= epochs <= 1000 or not 1 <= batch_size <= 256 or not architectures:
        raise ValueError("Invalid training configuration.")
    if not any(name in TEMPORAL_ARCHITECTURES for name in architectures):
        raise ValueError("A temporal candidate (lstm/gru/mstcn_attn/conformer_lite) is required; mean pooling is a diagnostic control.")
    selected_device = require_cuda(device)
    torch.cuda.reset_peak_memory_stats(selected_device)
    torch.set_num_threads(2)
    output = Path(output)
    if (output / "manifest.json").exists():
        raise ValueError("Artifact already frozen. Choose a new --output directory instead of overwriting.")
    manifest = load_manifest(work)
    feature_version = manifest.get("feature_version", FEATURE_VERSION)
    spec = get_feature_spec(feature_version)
    fit, excluded_fit, extraction = load_samples(work, manifest, lambda r: r["split"] == "train" and r["inner_split"] == "fit")
    selection, excluded_selection, _ = load_samples(work, manifest, lambda r: r["inner_split"] == "selection")
    all_train, excluded_train, _ = load_samples(work, manifest, lambda r: r["split"] == "train")
    validation, excluded_val, _ = load_samples(work, manifest, lambda r: r["split"] == "validation")
    output.mkdir(parents=True, exist_ok=True)
    gpu = {"training_device": str(selected_device), "gpu_name": torch.cuda.get_device_name(selected_device),
           "torch_version": torch.__version__, "cuda_build": torch.version.cuda,
           "kernel_verified": True, "cpu_fallback_allowed": False}
    write_json(output / "gpu.json", gpu)
    results = []
    for architecture in dict.fromkeys(architectures):
        model, result = _fit(
            architecture, fit, selection, output / "candidates" / architecture,
            epochs, batch_size, hidden_size, seed, selected_device,
            input_size=spec["feature_count"], feature_version=feature_version,
            augment=augment, label_smoothing=label_smoothing,
        )
        scores, truth, ids = infer_samples(model, selection, selected_device)
        result.update(architecture=architecture, selection_metrics=classification_metrics(truth, scores.argmax(1)))
        write_json(output / "candidates" / architecture / "selection.json", result)
        results.append(result)
    # Selection never inspects the outer validation or the locked test set.
    winner = max((r for r in results if r["architecture"] != "mean"),
                 key=lambda r: r["selection_metrics"]["macro_f1"])
    architecture = winner["architecture"]
    print(json.dumps({"selected_from_internal_training_holdout": architecture,
                      "refit_epochs": winner["best_epoch"]}), flush=True)
    model, refit = _fit(
        architecture, all_train, None, output / "refit", winner["best_epoch"],
        batch_size, hidden_size, seed, selected_device, stop_early=False,
        input_size=spec["feature_count"], feature_version=feature_version,
        augment=augment, label_smoothing=label_smoothing,
    )
    shutil.copyfile(output / "refit/model.pt", output / "model.pt")
    policy = select_policy(
        model, validation, selected_device,
        feature_version=feature_version, calibrate_ood=calibrate_ood, seed=seed,
    )
    scores, truth, ids = infer_samples(model, validation, selected_device, temperature=policy.get("temperature", 1.0))
    validation_metrics = classification_metrics(truth, scores.argmax(1))
    gpu["peak_allocated_bytes"] = torch.cuda.max_memory_allocated(selected_device)
    gpu["training_parameter_device"] = str(next(model.parameters()).device)
    write_json(output / "gpu.json", gpu)
    write_json(output / "policy_search.json", policy)
    policy_summary = {k: v for k, v in policy.items() if k != "search"}
    metadata = {"format_version": 1, "model_version": output.name, "release_stage": "experimental",
                "created_at": datetime.now(timezone.utc).isoformat(), "architecture": architecture,
                "input_size": spec["feature_count"], "hidden_size": hidden_size, "dropout": .3,
                "labels": list(LABELS),
                "feature_version": spec["feature_version"], "preprocess": spec["preprocess"],
                "preprocess_hash": spec["preprocess_hash"], "extractor": extraction["extractor"],
                "checkpoint_sha256": file_hash(output / "model.pt"),
                "dataset_manifest_hash": manifest["manifest_hash"], "split_status": manifest["split_status"],
                "signer_independent": False, "seed": seed, "gpu": gpu,
                "training_config": {"batch_size": batch_size, "learning_rate": .001,
                                    "weight_decay": 1e-3 if augment else 1e-4,
                                    "max_epochs": epochs, "early_stopping_patience": 18 if augment else 10,
                                    "clip_grad_norm": 1., "augment": augment,
                                    "label_smoothing": label_smoothing, "calibrate_ood": calibrate_ood},
                "selection": {"rule": "highest internal holdout macro-F1; test not read", "candidates": results},
                "refit": refit, "validation_metrics": validation_metrics, "policy": policy_summary,
                "exclusions": {"fit": excluded_fit, "selection": excluded_selection,
                               "all_train": excluded_train, "validation": excluded_val},
                "test_evaluated": False, "stream_evaluated": False,
                "limitations": manifest["limitations"]}
    metadata["artifact_hash"] = canonical_hash(metadata)
    write_json(output / "manifest.json", metadata)
    write_json(output / "validation_predictions.json", [
        {"id": sid, "truth": LABELS[int(actual)], "prediction": LABELS[int(prob.argmax())],
         "confidence": float(prob.max())} for sid, actual, prob in zip(ids, truth, scores)])
    print(json.dumps({"artifact": str(output), "architecture": architecture, "gpu": gpu,
                      "validation_accuracy": validation_metrics["accuracy"],
                      "validation_macro_f1": validation_metrics["macro_f1"],
                      "policy_status": policy_summary["origin"],
                      "synthetic_prefix_acceptance": policy_summary["synthetic_prefix_acceptance"],
                      "test_evaluated": False}), flush=True)
    return metadata


def evaluate_test(work, artifact, device="cuda:0"):
    device = require_cuda(device)
    artifact = Path(artifact)
    if (artifact / "test_report.json").exists():
        raise ValueError("Locked test already evaluated for this artifact; do not silently tune/retest.")
    model, metadata = load_artifact(artifact, device)
    manifest = load_manifest(work)
    if manifest["manifest_hash"] != metadata["dataset_manifest_hash"]:
        raise ValueError("Test dataset differs from frozen artifact.")
    samples, excluded, _ = load_samples(work, manifest, lambda r: r["split"] == "test", require_all=False)
    if not samples:
        raise ValueError("No usable test samples.")
    policy = metadata["policy"]
    temperature = float(policy.get("temperature", 1.0))
    energy_threshold = policy.get("energy_threshold")
    logits, truth, ids = infer_logits(model, samples, device)
    scores, energies = _logits_to_probs_and_energy(logits, temperature=temperature)
    metrics = classification_metrics(truth, scores.argmax(1))
    ordered = np.sort(scores, 1)
    accepted = (ordered[:, -1] >= policy["threshold"]) & (ordered[:, -1] - ordered[:, -2] >= policy["margin"])
    if energy_threshold is not None:
        accepted = accepted & (energies <= float(energy_threshold))
    correct = scores.argmax(1) == truth
    total = len(samples) + len(excluded)
    report = {"artifact_hash": metadata["artifact_hash"], "dataset_manifest_hash": manifest["manifest_hash"],
              "split_status": manifest["split_status"], "signer_independent": False,
              "classifier_on_usable_input": metrics, "all_test_attempts": total,
              "invalid_input_count": len(excluded), "excluded": excluded,
              "accepted": int(accepted.sum()), "coverage_all_attempts": float(accepted.sum() / total),
              "final_success_all_attempts": float((accepted & correct).sum() / total),
              "accepted_precision": float(correct[accepted].mean()) if accepted.any() else None,
              "outside_vocabulary_far": None, "semantic_incomplete_rejection": None,
              "stream_metrics": None, "policy_status": policy["origin"],
              "device": str(device), "limitations": metadata["limitations"]}
    write_json(artifact / "test_report.json", report)
    write_json(artifact / "test_predictions.json", [
        {"id": sid, "truth": LABELS[int(actual)], "prediction": LABELS[int(prob.argmax())],
         "confidence": float(prob.max()), "energy": round(float(energy), 4), "accepted": bool(yes)}
        for sid, actual, prob, energy, yes in zip(ids, truth, scores, energies, accepted)])
    print(json.dumps({"test_accuracy": metrics["accuracy"], "test_macro_f1": metrics["macro_f1"],
                      "all_attempts": total, "invalid_input": len(excluded),
                      "final_success": report["final_success_all_attempts"],
                      "signer_independent": False}), flush=True)
    return report


def export_onnx(work, artifact, output_onnx=None, parity_samples_out=None):
    """Export a frozen temporal artifact to browser-compatible ONNX + parity fixture."""
    artifact = Path(artifact).resolve()
    model, metadata = load_artifact(artifact, "cpu")
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    spec = get_feature_spec(feature_version)
    wrapper = MaskedOnnxWrapper(model).eval()
    target = Path(output_onnx).resolve() if output_onnx else (artifact / "model.onnx")
    target.parent.mkdir(parents=True, exist_ok=True)
    dummy_values = torch.zeros((1, 16, spec["feature_count"]), dtype=torch.float32)
    dummy_mask = torch.ones((1, 16), dtype=torch.float32)

    export_kwargs = dict(
        input_names=["values", "valid_mask"],
        output_names=["logits"],
        dynamic_axes={"values": {1: "steps"}, "valid_mask": {1: "steps"}},
        opset_version=17,
        do_constant_folding=True,
    )
    try:
        torch.onnx.export(wrapper, (dummy_values, dummy_mask), str(target), dynamo=False, **export_kwargs)
    except TypeError:
        torch.onnx.export(wrapper, (dummy_values, dummy_mask), str(target), **export_kwargs)

    manifest = load_manifest(work)
    val_samples, _, _ = load_samples(work, manifest, lambda r: r["split"] == "validation", require_all=False)
    parity = {"verified_with_ort_python": False, "max_abs_diff": None, "decision_agreement": None, "samples": len(val_samples)}
    try:
        import onnxruntime as ort
        session = ort.InferenceSession(str(target), providers=["CPUExecutionProvider"])
        diffs, same = [], 0
        for seq, _, _ in val_samples:
            val_np = seq[None, :, :].astype(np.float32)
            mask_np = np.ones((1, len(seq)), dtype=np.float32)
            with torch.inference_mode():
                pt_logits = wrapper(torch.from_numpy(val_np), torch.from_numpy(mask_np)).numpy()
            ort_logits = session.run(["logits"], {"values": val_np, "valid_mask": mask_np})[0]
            diffs.append(float(np.max(np.abs(pt_logits - ort_logits))))
            same += int(int(pt_logits.argmax(1)[0]) == int(ort_logits.argmax(1)[0]))
        parity = {
            "verified_with_ort_python": True,
            "max_abs_diff": max(diffs) if diffs else 0.0,
            "decision_agreement": same / len(val_samples) if val_samples else 1.0,
            "samples": len(val_samples),
        }
    except ImportError:
        pass

    if parity_samples_out is not None and val_samples:
        fixture_rows = []
        step = max(1, len(val_samples) // 16)
        for seq, label_idx, sid in val_samples[::step][:16]:
            npz_path = Path(work) / "features" / (sid + ".npz")
            with np.load(npz_path, allow_pickle=False) as cache:
                val_np = seq[None, :, :].astype(np.float32)
                mask_np = np.ones((1, len(seq)), dtype=np.float32)
                with torch.inference_mode():
                    pt_logits = wrapper(torch.from_numpy(val_np), torch.from_numpy(mask_np))[0].numpy()
                fixture_rows.append({
                    "id": sid,
                    "label": LABELS[int(label_idx)],
                    "width": int(cache["width"]),
                    "height": int(cache["height"]),
                    "timestamps_ms": np.round(cache["timestamps_ms"], 4).tolist(),
                    "landmarks": np.round(cache["landmarks"], 6).tolist(),
                    "mask": cache["mask"].astype(int).tolist(),
                    "expected_steps": int(len(seq)),
                    "expected_features_first_frame": np.round(seq[0], 6).tolist(),
                    "expected_features_last_frame": np.round(seq[-1], 6).tolist(),
                    "expected_logits": np.round(pt_logits, 6).tolist(),
                })
        write_json(parity_samples_out, {
            "model_version": metadata["model_version"],
            "feature_version": feature_version,
            "input_size": spec["feature_count"],
            "policy": metadata["policy"],
            "samples": fixture_rows,
        })

    info = {
        "model_version": metadata["model_version"],
        "architecture": metadata["architecture"],
        "feature_version": feature_version,
        "input_size": spec["feature_count"],
        "artifact_hash": metadata["artifact_hash"],
        "onnx_path": str(target),
        "onnx_sha256": file_hash(target),
        "onnx_bytes": target.stat().st_size,
        "opset": 17,
        "input_names": ["values", "valid_mask"],
        "output_names": ["logits"],
        "parity": parity,
    }
    write_json(artifact / "onnx_export.json", info)
    return info


def evaluate_ood_npz_dir(ood_dir, artifact, device="cpu"):
    """Evaluate real non-target .npz sequences (or directory of raw landmark .npz files) for OOD FAR."""
    from app.words.features import InvalidSequence, preprocess
    from app.words.runtime import score_logits

    ood_path = Path(ood_dir).resolve()
    files = sorted(ood_path.rglob("*.npz"))
    if not files:
        raise ValueError(f"No .npz OOD samples found in {ood_path}")
    model, metadata = load_artifact(artifact, device)
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    policy = metadata["policy"]
    accepted, rejected, invalid = 0, 0, 0
    details = []
    for path in files:
        with np.load(path, allow_pickle=False) as cache:
            try:
                transformed = preprocess(
                    cache["landmarks"],
                    cache["mask"],
                    cache["timestamps_ms"],
                    int(cache["width"]),
                    int(cache["height"]),
                    feature_version=feature_version,
                )
            except InvalidSequence as exc:
                invalid += 1
                details.append({"file": path.name, "decision": "INVALID_INPUT", "reason": exc.code})
                continue
        values = torch.from_numpy(transformed.values).unsqueeze(0).to(device)
        lengths = torch.tensor([len(transformed.values)])
        with torch.inference_mode():
            logits = model(values, lengths)[0].cpu().numpy()
        scored = score_logits(logits, policy)
        if scored["recognized"]:
            accepted += 1
        else:
            rejected += 1
        details.append({
            "file": path.name,
            "decision": "RECOGNIZED" if scored["recognized"] else "UNRECOGNIZED",
            "top_label": LABELS[scored["first"]],
            "confidence": round(scored["confidence"], 4),
            "margin": round(scored["margin"], 4),
            "energy": scored["energy"],
            "reason": scored["reason"],
        })
    usable = accepted + rejected
    return {
        "total_files": len(files),
        "usable": usable,
        "invalid_input": invalid,
        "false_accepts": accepted,
        "rejected": rejected,
        "outside_vocabulary_far": float(accepted / usable) if usable else None,
        "details": details,
    }
