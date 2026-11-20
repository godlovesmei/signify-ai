"""CUDA-only training, internal model selection, explicit held-out evaluation."""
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
from torch.utils.data import DataLoader
from app.words.contract import LABELS, PREPROCESS, PREPROCESS_HASH, FEATURE_VERSION, canonical_hash
from app.words.artifacts import load_artifact
from .data import file_hash, load_manifest, write_json
from app.words.model import TemporalClassifier, require_cuda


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
    report = json.loads((work / "extraction.json").read_text())
    if report["pilot"] or report["manifest_hash"] != manifest["manifest_hash"] or report["preprocess_hash"] != PREPROCESS_HASH:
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
        if values.shape[1:] != (147,) or not 0 < len(values) <= 112 or not np.isfinite(values).all():
            raise ValueError("Invalid cached feature tensor.")
        samples.append((values, row["class_index"], row["id"]))
    if require_all and {s[1] for s in samples} != set(range(len(LABELS))):
        missing = sorted(set(range(len(LABELS))) - {s[1] for s in samples})
        raise ValueError("Usable data missing for classes: " + ", ".join(LABELS[i] for i in missing))
    return samples, excluded, report


def collate(samples):
    lengths = torch.tensor([len(s[0]) for s in samples], dtype=torch.long)
    values = torch.zeros((len(samples), int(lengths.max()), 147), dtype=torch.float32)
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


def infer_samples(model, samples, device, batch_size=32):
    model.eval()
    probabilities, truth, ids = [], [], []
    with torch.inference_mode():
        for values, lengths, target, sample_ids in DataLoader(samples, batch_size=batch_size, collate_fn=collate):
            logits = model(values.to(device), lengths)
            probabilities.extend(torch.softmax(logits, 1).cpu().numpy())
            truth.extend(target.tolist())
            ids.extend(sample_ids)
    return np.asarray(probabilities), np.asarray(truth, dtype=np.int64), ids


def _fit(architecture, samples, selection, output, epochs, batch_size, hidden_size, seed, device, stop_early=True):
    if torch.device(device).type != "cuda":
        raise RuntimeError("CUDA is mandatory for every training run; CPU fallback is disabled.")
    seed_everything(seed)
    model = TemporalClassifier(architecture, hidden_size).to(device)
    if not all(p.device.type == "cuda" for p in model.parameters()):
        raise RuntimeError("Training model parameters are not on CUDA.")
    optimizer = torch.optim.AdamW(model.parameters(), lr=.001, weight_decay=.0001)
    generator = torch.Generator().manual_seed(seed)
    loader = DataLoader(samples, batch_size=batch_size, shuffle=True, generator=generator, collate_fn=collate)
    output.mkdir(parents=True, exist_ok=True)
    best_f1, best_epoch, stale = -1., 0, 0
    history, optimizer_steps = [], 0
    started = time.perf_counter()
    for epoch in range(1, epochs + 1):
        model.train()
        loss_sum = 0.
        for values, lengths, target, _ in loader:
            values, target = values.to(device), target.to(device)
            optimizer.zero_grad(set_to_none=True)
            loss = nn.functional.cross_entropy(model(values, lengths), target)
            if not torch.isfinite(loss):
                raise RuntimeError("Nonfinite training loss; run stopped.")
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.)
            optimizer.step()
            optimizer_steps += 1
            loss_sum += loss.item() * len(target)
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
        if stop_early and stale >= 10:
            break
    model.load_state_dict(torch.load(output / "model.pt", map_location=device, weights_only=True))
    torch.cuda.synchronize(device)
    return model, {"best_epoch": best_epoch, "best_selection_macro_f1": best_f1 if selection else None,
                   "epochs_run": len(history), "seconds": time.perf_counter() - started,
                   "parameters": sum(p.numel() for p in model.parameters()),
                   "optimizer_steps": optimizer_steps, "parameter_device": str(next(model.parameters()).device)}


def select_policy(model, samples, device):
    probabilities, truth, _ = infer_samples(model, samples, device)
    # Truncated clips are diagnostics, not validated semantic OOD ground truth.
    partial = [(seq[:max(8, int(len(seq) * fraction))], label, sid + f":prefix{fraction}")
               for seq, label, sid in samples for fraction in (.25, .5) if len(seq) >= 16]
    negative, _, _ = infer_samples(model, partial, device) if partial else (np.empty((0, 40)), None, None)

    def accepted(scores, threshold, margin):
        ordered = np.sort(scores, axis=1)
        return (ordered[:, -1] >= threshold) & (ordered[:, -1] - ordered[:, -2] >= margin)

    choices = []
    for threshold in (.5, .6, .7, .8, .9, .95, .98, .99):
        for margin in (0., .05, .1, .15, .2, .3):
            yes = accepted(probabilities, threshold, margin)
            correct = probabilities.argmax(1) == truth
            precision = float(correct[yes].mean()) if yes.any() else 0.
            coverage = float(yes.mean())
            partial_accept = float(accepted(negative, threshold, margin).mean()) if len(negative) else None
            choices.append({"threshold": threshold, "margin": margin, "known_coverage": coverage,
                            "known_accepted_precision": precision,
                            "known_final_success": float((correct & yes).mean()),
                            "synthetic_prefix_acceptance": partial_accept,
                            "constraints_met": bool(coverage >= .85 and precision >= .90
                                                    and partial_accept is not None and partial_accept <= .10)})
    feasible = [c for c in choices if c["constraints_met"]]
    selected = max(feasible, key=lambda c: c["known_final_success"]) if feasible else next(
        c for c in choices if c["threshold"] == .8 and c["margin"] == .15)
    return {**selected, "status": "development_only", "ood_validated": False,
            "validation_samples": len(samples), "synthetic_prefix_samples": len(partial),
            "origin": "validation_search" if feasible else "provisional_defaults_constraints_not_met",
            "note": "No verified outside-vocabulary/incomplete-gesture/stream dataset has been evaluated.",
            "search": choices}


def train_models(work, output, architectures, epochs=100, batch_size=16, hidden_size=64, seed=17, device="cuda:0"):
    if not 1 <= epochs <= 1000 or not 1 <= batch_size <= 256 or not architectures:
        raise ValueError("Invalid training configuration.")
    if not any(name in ("lstm", "gru") for name in architectures):
        raise ValueError("A temporal LSTM/GRU candidate is required; mean pooling is a diagnostic control.")
    selected_device = require_cuda(device)
    torch.cuda.reset_peak_memory_stats(selected_device)
    torch.set_num_threads(2)
    output = Path(output)
    if (output / "manifest.json").exists():
        raise ValueError("Artifact already frozen. Choose a new --output directory instead of overwriting.")
    manifest = load_manifest(work)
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
        model, result = _fit(architecture, fit, selection, output / "candidates" / architecture,
                             epochs, batch_size, hidden_size, seed, selected_device)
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
    model, refit = _fit(architecture, all_train, None, output / "refit", winner["best_epoch"],
                        batch_size, hidden_size, seed, selected_device, stop_early=False)
    shutil.copyfile(output / "refit/model.pt", output / "model.pt")
    scores, truth, ids = infer_samples(model, validation, selected_device)
    validation_metrics = classification_metrics(truth, scores.argmax(1))
    policy = select_policy(model, validation, selected_device)
    gpu["peak_allocated_bytes"] = torch.cuda.max_memory_allocated(selected_device)
    gpu["training_parameter_device"] = str(next(model.parameters()).device)
    write_json(output / "gpu.json", gpu)
    write_json(output / "policy_search.json", policy)
    policy.pop("search")
    metadata = {"format_version": 1, "model_version": output.name, "release_stage": "experimental",
                "created_at": datetime.now(timezone.utc).isoformat(), "architecture": architecture,
                "hidden_size": hidden_size, "dropout": .3, "labels": list(LABELS),
                "feature_version": FEATURE_VERSION, "preprocess": PREPROCESS,
                "preprocess_hash": PREPROCESS_HASH, "extractor": extraction["extractor"],
                "checkpoint_sha256": file_hash(output / "model.pt"),
                "dataset_manifest_hash": manifest["manifest_hash"], "split_status": manifest["split_status"],
                "signer_independent": False, "seed": seed, "gpu": gpu,
                "training_config": {"batch_size": batch_size, "learning_rate": .001, "weight_decay": .0001,
                                    "max_epochs": epochs, "early_stopping_patience": 10, "clip_grad_norm": 1.},
                "selection": {"rule": "highest internal holdout macro-F1; test not read", "candidates": results},
                "refit": refit, "validation_metrics": validation_metrics, "policy": policy,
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
                      "policy_status": policy["origin"], "test_evaluated": False}), flush=True)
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
    scores, truth, ids = infer_samples(model, samples, device)
    metrics = classification_metrics(truth, scores.argmax(1))
    ordered = np.sort(scores, 1)
    policy = metadata["policy"]
    accepted = (ordered[:, -1] >= policy["threshold"]) & (ordered[:, -1] - ordered[:, -2] >= policy["margin"])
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
         "confidence": float(prob.max()), "accepted": bool(yes)}
        for sid, actual, prob, yes in zip(ids, truth, scores, accepted)])
    print(json.dumps({"test_accuracy": metrics["accuracy"], "test_macro_f1": metrics["macro_f1"],
                      "all_attempts": total, "invalid_input": len(excluded),
                      "final_success": report["final_success_all_attempts"],
                      "signer_independent": False}), flush=True)
    return report
