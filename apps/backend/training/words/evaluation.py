"""Comprehensive offline, perturbation, synthetic-stream, and live-session AI evaluation.

Never tunes hyperparameters or policies on the locked test set. All synthetic tests
are explicitly tagged so they cannot be mistaken for real webcam / unseen-signer data.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import numpy as np
import torch

from app.words.artifacts import load_artifact
from app.words.contract import (
    FEATURE_VERSION,
    FEATURE_VERSION_V2,
    LABELS,
    POINT_COUNT,
)
from app.words.features import InvalidSequence, preprocess
from app.words.runtime import score_logits
from app.words.segmentation import AutomaticSegmenter, SEGMENTATION
from .augment import build_synthetic_negatives
from .data import file_hash, load_manifest, write_json
from .training import (
    _logits_to_probs_and_energy,
    classification_metrics,
    infer_logits,
    load_samples,
)

ALLOWED_VIDEO_EXTENSIONS = frozenset({".mp4", ".webm", ".mov", ".mkv", ".avi"})
WILSON_Z_95 = 1.959963984540054
V2_BROWSER_SEGMENTATION = {
    **SEGMENTATION,
    "tracking_gap_ms": 350,
}


def wilson_ci(successes: int, total: int, z: float = WILSON_Z_95) -> dict:
    """Compute point estimate and Wilson 95% confidence interval for a binomial proportion."""
    if total <= 0:
        return {
            "numerator": 0,
            "denominator": 0,
            "rate": None,
            "ci_low": None,
            "ci_high": None,
        }
    k = max(0, min(int(successes), int(total)))
    n = int(total)
    p = k / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    half = (z / denom) * math.sqrt((p * (1.0 - p) + z2 / (4.0 * n)) / n)
    return {
        "numerator": k,
        "denominator": n,
        "rate": round(p, 6),
        "ci_low": round(max(0.0, center - half), 6),
        "ci_high": round(min(1.0, center + half), 6),
    }


def _percentiles(values: list[float] | np.ndarray) -> dict | None:
    arr = np.asarray(values, dtype=np.float64)
    arr = arr[np.isfinite(arr)]
    if arr.size == 0:
        return None
    return {
        "count": int(arr.size),
        "min": round(float(np.min(arr)), 4),
        "p5": round(float(np.percentile(arr, 5)), 4),
        "p25": round(float(np.percentile(arr, 25)), 4),
        "median": round(float(np.median(arr)), 4),
        "mean": round(float(np.mean(arr)), 4),
        "p75": round(float(np.percentile(arr, 75)), 4),
        "p95": round(float(np.percentile(arr, 95)), 4),
        "max": round(float(np.max(arr)), 4),
    }


def temporal_iou(span_a: tuple[float, float], span_b: tuple[float, float]) -> float:
    """Compute 1D temporal Intersection-over-Union between [start, end] intervals."""
    a0, a1 = float(span_a[0]), float(span_a[1])
    b0, b1 = float(span_b[0]), float(span_b[1])
    if a1 <= a0 or b1 <= b0:
        return 0.0
    inter = max(0.0, min(a1, b1) - max(a0, b0))
    union = max(a1, b1) - min(a0, b0)
    return float(inter / union) if union > 0 else 0.0


def _ensure_within(base_dir: Path, candidate: Path) -> Path:
    resolved_base = base_dir.resolve()
    resolved_candidate = candidate.resolve()
    if resolved_candidate != resolved_base and not resolved_candidate.is_relative_to(resolved_base):
        raise ValueError(f"Path escapes target directory: {candidate}")
    return resolved_candidate


def _load_raw_split_clips(work: Path, manifest: dict, split: str) -> list[dict]:
    """Load raw landmark sequences and masks from cached feature .npz files for a split."""
    clips = []
    features_dir = Path(work).resolve() / "features"
    for row in manifest["rows"]:
        if not row.get("included") or row.get("split") != split:
            continue
        npz_path = _ensure_within(features_dir, features_dir / f"{row['id']}.npz")
        if not npz_path.exists():
            continue
        with np.load(npz_path, allow_pickle=False) as cache:
            clips.append({
                "id": row["id"],
                "label": row["label"],
                "label_index": LABELS.index(row["label"]),
                "landmarks": np.asarray(cache["landmarks"], dtype=np.float32),
                "mask": np.asarray(cache["mask"], dtype=np.uint8),
                "timestamps_ms": np.asarray(cache["timestamps_ms"], dtype=np.float64),
                "width": int(cache["width"]),
                "height": int(cache["height"]),
            })
    return clips


def _score_raw_clip(model, policy: dict, feature_version: str, device: str, clip: dict) -> dict:
    """Run full preprocess -> model -> score_logits pipeline on a single raw landmark clip."""
    try:
        transformed = preprocess(
            clip["landmarks"],
            clip["mask"],
            clip["timestamps_ms"],
            clip["width"],
            clip["height"],
            feature_version=feature_version,
        )
    except InvalidSequence as exc:
        return {
            "decision": "INVALID_INPUT",
            "reason": exc.code,
            "pred_index": None,
            "pred_label": None,
            "confidence": None,
            "margin": None,
            "energy": None,
        }
    values = torch.from_numpy(transformed.values).unsqueeze(0).to(device)
    lengths = torch.tensor([len(transformed.values)])
    with torch.inference_mode():
        logits = model(values, lengths)[0].cpu().numpy()
    scored = score_logits(logits, policy)
    return {
        "decision": "RECOGNIZED" if scored["recognized"] else "UNRECOGNIZED",
        "reason": scored["reason"],
        "pred_index": int(scored["first"]),
        "pred_label": LABELS[int(scored["first"])],
        "confidence": float(scored["confidence"]),
        "margin": float(scored["margin"]),
        "energy": float(scored["energy"]),
    }


def _plot_confusion_matrix(matrix: np.ndarray, out_path: Path, title: str) -> bool:
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return False

    fig, ax = plt.subplots(figsize=(13, 12), dpi=160)
    im = ax.imshow(matrix, interpolation="nearest", cmap="Blues")
    ax.set_title(title, fontsize=13, fontweight="bold", pad=12)
    ax.set_xlabel("Prediksi Model", fontsize=11)
    ax.set_ylabel("Label Rujukan (Ground Truth)", fontsize=11)
    ticks = np.arange(len(LABELS))
    ax.set_xticks(ticks)
    ax.set_yticks(ticks)
    ax.set_xticklabels(LABELS, rotation=90, fontsize=7.5)
    ax.set_yticklabels(LABELS, fontsize=7.5)
    max_val = int(matrix.max()) if matrix.size else 1
    for i in range(matrix.shape[0]):
        for j in range(matrix.shape[1]):
            val = int(matrix[i, j])
            if val == 0:
                continue
            is_err = i != j
            color = "#c62828" if is_err else ("white" if val > max_val * 0.55 else "#0f172a")
            weight = "bold" if is_err else "normal"
            ax.text(j, i, str(val), ha="center", va="center", color=color, fontsize=6.5, fontweight=weight)
    fig.colorbar(im, ax=ax, fraction=0.046, pad=0.03, label="Jumlah Sampel")
    fig.tight_layout()
    fig.savefig(out_path, bbox_inches="tight")
    plt.close(fig)
    return True


def _plot_confidence_energy(
    known_conf: list[float],
    known_energy: list[float],
    neg_conf: list[float],
    neg_energy: list[float],
    policy: dict,
    out_path: Path,
) -> bool:
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return False

    fig, axes = plt.subplots(1, 2, figsize=(12, 4.6), dpi=160)
    bins_conf = np.linspace(0.0, 1.0, 26)
    axes[0].hist(known_conf, bins=bins_conf, alpha=0.75, label=f"Test 40 Kelas (n={len(known_conf)})", color="#0f766e")
    if neg_conf:
        axes[0].hist(neg_conf, bins=bins_conf, alpha=0.6, label=f"Negatif Sintetis Val (n={len(neg_conf)})", color="#dc2626")
    axes[0].axvline(float(policy["threshold"]), color="#111827", linestyle="--", linewidth=1.4, label=f"Threshold τ={policy['threshold']}")
    axes[0].set_title("Distribusi Probabilitas (Temperature-Scaled)")
    axes[0].set_xlabel("Confidence Top-1")
    axes[0].set_ylabel("Jumlah Sampel")
    axes[0].legend(fontsize=8)
    axes[0].grid(alpha=0.25)

    all_e = known_energy + neg_energy
    if all_e:
        e_min, e_max = min(all_e), max(all_e)
        bins_e = np.linspace(e_min - 0.2, e_max + 0.2, 28)
        axes[1].hist(known_energy, bins=bins_e, alpha=0.75, label=f"Test 40 Kelas (n={len(known_energy)})", color="#0f766e")
        if neg_energy:
            axes[1].hist(neg_energy, bins=bins_e, alpha=0.6, label=f"Negatif Sintetis Val (n={len(neg_energy)})", color="#dc2626")
        if policy.get("energy_threshold") is not None:
            axes[1].axvline(
                float(policy["energy_threshold"]),
                color="#111827",
                linestyle="--",
                linewidth=1.4,
                label=f"Energy Cutoff={policy['energy_threshold']}",
            )
    axes[1].set_title("Distribusi Skor OOD Energy (Lebih Rendah = Lebih Yakin)")
    axes[1].set_xlabel("Free Energy Score")
    axes[1].set_ylabel("Jumlah Sampel")
    axes[1].legend(fontsize=8)
    axes[1].grid(alpha=0.25)

    fig.tight_layout()
    fig.savefig(out_path, bbox_inches="tight")
    plt.close(fig)
    return True


def _plot_stress_results(conditions: list[dict], out_path: Path) -> bool:
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return False

    names = [c["name"] for c in conditions]
    final_success = [100.0 * (c["final_success"]["rate"] or 0.0) for c in conditions]
    usable_acc = [100.0 * (c["classifier_accuracy_usable"]["rate"] or 0.0) for c in conditions]
    invalid_pct = [100.0 * (c["invalid_input"]["rate"] or 0.0) for c in conditions]

    y = np.arange(len(names))
    height = 0.27
    fig, ax = plt.subplots(figsize=(11, max(6.5, len(names) * 0.44)), dpi=160)
    ax.barh(y - height, usable_acc, height, label="Akurasi Classifier (Input Layak)", color="#2563eb")
    ax.barh(y, final_success, height, label="Final Success (Semua Percobaan)", color="#0f766e")
    ax.barh(y + height, invalid_pct, height, label="INVALID_INPUT (Gate Kualitas)", color="#d97706")
    ax.set_yticks(y)
    ax.set_yticklabels(names, fontsize=8.5)
    ax.invert_yaxis()
    ax.set_xlim(0, 108)
    ax.set_xlabel("Persentase (%)")
    ax.set_title("Stress-Test Terkontrol (Sintetis) pada temporal-v2: Tempo, Jeda, Oklusi & Jitter", fontsize=11, fontweight="bold")
    ax.axvline(80.0, color="#64748b", linestyle=":", linewidth=1.1, label="Target Awal 80%")
    ax.legend(loc="lower right", fontsize=8)
    ax.grid(axis="x", alpha=0.25)
    fig.tight_layout()
    fig.savefig(out_path, bbox_inches="tight")
    plt.close(fig)
    return True


def build_offline_audit_report(work: Path, artifact: Path, output_dir: Path, device: str = "cpu") -> dict:
    """Compile comprehensive offline audit metrics, Wilson 95% CIs, error pairs, and charts."""
    work = Path(work).resolve()
    artifact = Path(artifact).resolve()
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    manifest = json.loads((artifact / "manifest.json").read_text())
    test_report = json.loads((artifact / "test_report.json").read_text())
    test_preds = json.loads((artifact / "test_predictions.json").read_text())
    policy_search = json.loads((artifact / "policy_search.json").read_text())
    onnx_export = json.loads((artifact / "onnx_export.json").read_text()) if (artifact / "onnx_export.json").exists() else None

    policy = manifest["policy"]
    cls_metrics = test_report["classifier_on_usable_input"]
    cm = np.asarray(cls_metrics["confusion_matrix"], dtype=np.int64)
    total_attempts = int(test_report["all_test_attempts"])
    usable_count = int(cls_metrics["samples"])
    invalid_count = int(test_report["invalid_input_count"])
    accepted_count = int(test_report["accepted"])

    correct_usable = sum(1 for item in test_preds if item["truth"] == item["prediction"])
    accepted_correct = sum(1 for item in test_preds if item["accepted"] and item["truth"] == item["prediction"])
    accepted_wrong = sum(1 for item in test_preds if item["accepted"] and item["truth"] != item["prediction"])
    rejected_usable = sum(1 for item in test_preds if not item["accepted"])
    rejected_correct = sum(1 for item in test_preds if (not item["accepted"]) and item["truth"] == item["prediction"])
    rejected_wrong = sum(1 for item in test_preds if (not item["accepted"]) and item["truth"] != item["prediction"])

    confused_pairs = []
    for i in range(cm.shape[0]):
        for j in range(cm.shape[1]):
            if i != j and cm[i, j] > 0:
                confused_pairs.append({
                    "truth": LABELS[i],
                    "predicted": LABELS[j],
                    "count": int(cm[i, j]),
                })
    confused_pairs.sort(key=lambda x: (-x["count"], x["truth"], x["predicted"]))

    error_and_rejected_cases = [
        item for item in test_preds
        if (item["truth"] != item["prediction"]) or (not item["accepted"])
    ]

    # Compute validation synthetic negative score distributions using frozen checkpoint
    model, metadata = load_artifact(artifact, device)
    data_manifest = load_manifest(work)
    val_samples, _, _ = load_samples(work, data_manifest, lambda r: r["split"] == "validation", require_all=False)
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    synth_negs = build_synthetic_negatives(val_samples, feature_version=feature_version, seed=int(metadata.get("seed", 17)))
    neg_conf: list[float] = []
    neg_energy: list[float] = []
    neg_breakdown: dict[str, dict] = {}
    if synth_negs:
        neg_logits, _, neg_ids = infer_logits(model, synth_negs, device)
        neg_probs, neg_energies = _logits_to_probs_and_energy(neg_logits, temperature=float(policy.get("temperature", 1.0)))
        neg_ordered = np.sort(neg_probs, axis=1)
        neg_top1 = neg_ordered[:, -1]
        neg_margin = neg_ordered[:, -1] - neg_ordered[:, -2]
        neg_conf = [float(x) for x in neg_top1]
        neg_energy = [float(x) for x in neg_energies]
        energy_thr = policy.get("energy_threshold")
        neg_accepted = (neg_top1 >= float(policy["threshold"])) & (neg_margin >= float(policy["margin"]))
        if energy_thr is not None:
            neg_accepted = neg_accepted & (neg_energies <= float(energy_thr))

        by_type = defaultdict(lambda: {"total": 0, "accepted": 0})
        for nid, acc in zip(neg_ids, neg_accepted):
            kind = nid.split(":")[-1] if ":" in nid else "unknown"
            by_type[kind]["total"] += 1
            by_type[kind]["accepted"] += int(bool(acc))
        for kind, counts in sorted(by_type.items()):
            neg_breakdown[kind] = {
                "false_accept": wilson_ci(counts["accepted"], counts["total"]),
                "rejected": wilson_ci(counts["total"] - counts["accepted"], counts["total"]),
            }

    known_conf = [float(x["confidence"]) for x in test_preds]
    known_energy = [float(x["energy"]) for x in test_preds]
    accepted_correct_conf = [float(x["confidence"]) for x in test_preds if x["accepted"] and x["truth"] == x["prediction"]]
    accepted_correct_energy = [float(x["energy"]) for x in test_preds if x["accepted"] and x["truth"] == x["prediction"]]
    error_or_rej_conf = [float(x["confidence"]) for x in error_and_rejected_cases]
    error_or_rej_energy = [float(x["energy"]) for x in error_and_rejected_cases]

    cm_plot = output_dir / "confusion_matrix_40x40.png"
    dist_plot = output_dir / "confidence_energy_distributions.png"
    charts = {
        "confusion_matrix_40x40": cm_plot.name if _plot_confusion_matrix(
            cm, cm_plot, f"Confusion Matrix 40x40 — {manifest['model_version']} ({manifest['architecture'].upper()}, n={usable_count})"
        ) else None,
        "confidence_energy_distributions": dist_plot.name if _plot_confidence_energy(
            known_conf, known_energy, neg_conf, neg_energy, policy, dist_plot
        ) else None,
    }

    per_class_summary = {
        label: {
            "support": int(info["support"]),
            "precision": round(float(info["precision"]), 4),
            "recall": round(float(info["recall"]), 4),
            "f1": round(float(info["f1"]), 4),
        }
        for label, info in cls_metrics["per_class"].items()
    }
    weakest_classes = sorted(per_class_summary.items(), key=lambda kv: (kv[1]["f1"], kv[0]))[:10]

    candidates_summary = [
        {
            "architecture": c["architecture"],
            "parameters": int(c["parameters"]),
            "best_epoch": int(c["best_epoch"]),
            "epochs_run": int(c["epochs_run"]),
            "selection_accuracy": round(float(c["selection_metrics"]["accuracy"]), 6),
            "selection_macro_f1": round(float(c["selection_metrics"]["macro_f1"]), 6),
            "train_seconds": round(float(c["seconds"]), 2),
        }
        for c in manifest["selection"]["candidates"]
    ]

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "model_version": manifest["model_version"],
        "architecture": manifest["architecture"],
        "feature_version": feature_version,
        "artifact_hash": manifest["artifact_hash"],
        "dataset_manifest_hash": manifest["dataset_manifest_hash"],
        "split_status": manifest["split_status"],
        "signer_independent": bool(manifest["signer_independent"]),
        "policy": policy,
        "candidates_comparison": candidates_summary,
        "onnx_parity": onnx_export.get("parity") if onnx_export else None,
        "onnx_bytes": onnx_export.get("onnx_bytes") if onnx_export else None,
        "table_3_8_metrics": {
            "top1_accuracy_usable": wilson_ci(correct_usable, usable_count),
            "macro_f1_usable": round(float(cls_metrics["macro_f1"]), 6),
            "final_success_all_attempts": wilson_ci(accepted_correct, total_attempts),
            "coverage_all_attempts": wilson_ci(accepted_count, total_attempts),
            "coverage_usable": wilson_ci(accepted_count, usable_count),
            "frr_usable": wilson_ci(rejected_usable, usable_count),
            "false_invalid_input": wilson_ci(invalid_count, total_attempts),
            "accepted_precision": wilson_ci(accepted_correct, accepted_count),
        },
        "outcome_breakdown": {
            "all_test_attempts": total_attempts,
            "usable_attempts": usable_count,
            "invalid_input": invalid_count,
            "recognized_correct": accepted_correct,
            "recognized_wrong": accepted_wrong,
            "unrecognized_when_top1_correct": rejected_correct,
            "unrecognized_when_top1_wrong": rejected_wrong,
        },
        "confused_pairs": confused_pairs,
        "error_and_rejected_cases": error_and_rejected_cases,
        "excluded_cases": test_report.get("excluded", []),
        "weakest_classes": [{"label": lbl, **stats} for lbl, stats in weakest_classes],
        "score_distributions": {
            "test_all_confidence": _percentiles(known_conf),
            "test_all_energy": _percentiles(known_energy),
            "test_accepted_correct_confidence": _percentiles(accepted_correct_conf),
            "test_accepted_correct_energy": _percentiles(accepted_correct_energy),
            "test_error_or_rejected_confidence": _percentiles(error_or_rej_conf),
            "test_error_or_rejected_energy": _percentiles(error_or_rej_energy),
            "validation_synthetic_negatives_confidence": _percentiles(neg_conf),
            "validation_synthetic_negatives_energy": _percentiles(neg_energy),
        },
        "synthetic_negative_breakdown_validation": neg_breakdown,
        "policy_search_summary": {
            "threshold": policy_search["threshold"],
            "margin": policy_search["margin"],
            "temperature": policy_search.get("temperature"),
            "energy_threshold": policy_search.get("energy_threshold"),
            "validation_known_coverage": policy_search["known_coverage"],
            "validation_known_precision": policy_search["known_accepted_precision"],
            "validation_synthetic_prefix_acceptance": policy_search["synthetic_prefix_acceptance"],
            "ood_validated": policy_search.get("ood_validated", False),
        },
        "charts": charts,
        "limitations": manifest.get("limitations", []),
    }
    write_json(output_dir / "offline_report.json", report)
    return report


def _perturb_speed(clip: dict, speed: float) -> dict:
    """Warp sequence playback speed (>1 faster, <1 slower) and resample timestamps at 15 Hz."""
    times = clip["timestamps_ms"] - clip["timestamps_ms"][0]
    duration = float(times[-1])
    new_duration = duration / speed
    step_ms = 1000.0 / 15.0
    new_times = np.arange(0.0, max(step_ms, new_duration) + 0.001, step_ms, dtype=np.float64)
    src_times = np.clip(new_times * speed, 0.0, duration)
    n_new = len(new_times)
    xy_new = np.zeros((n_new, POINT_COUNT, 2), dtype=np.float32)
    mask_new = np.zeros((n_new, POINT_COUNT), dtype=np.uint8)
    for t_idx, st in enumerate(src_times):
        pos = int(np.searchsorted(times, st, side="left"))
        if pos <= 0:
            xy_new[t_idx] = clip["landmarks"][0]
            mask_new[t_idx] = clip["mask"][0]
        elif pos >= len(times):
            xy_new[t_idx] = clip["landmarks"][-1]
            mask_new[t_idx] = clip["mask"][-1]
        else:
            lo, hi = pos - 1, pos
            denom = max(1e-6, times[hi] - times[lo])
            alpha = float((st - times[lo]) / denom)
            nearest = lo if alpha < 0.5 else hi
            both = (clip["mask"][lo] == 1) & (clip["mask"][hi] == 1)
            xy_new[t_idx] = np.where(
                both[:, None],
                (1.0 - alpha) * clip["landmarks"][lo] + alpha * clip["landmarks"][hi],
                clip["landmarks"][nearest],
            )
            mask_new[t_idx] = clip["mask"][nearest]
    return {**clip, "landmarks": xy_new, "mask": mask_new, "timestamps_ms": new_times}


def _perturb_boundary_pad(clip: dict, pad_frames: int, rng: np.random.Generator) -> dict:
    """Add static neutral lead/trail boundary frames with tiny tracking micro-jitter."""
    step_ms = 1000.0 / 15.0
    lead_xy = np.repeat(clip["landmarks"][:1], pad_frames, axis=0)
    lead_mask = np.repeat(clip["mask"][:1], pad_frames, axis=0)
    trail_xy = np.repeat(clip["landmarks"][-1:], pad_frames, axis=0)
    trail_mask = np.repeat(clip["mask"][-1:], pad_frames, axis=0)
    lead_xy = np.where(lead_mask[:, :, None] == 1, lead_xy + rng.normal(0.0, 0.0015, lead_xy.shape).astype(np.float32), 0.0)
    trail_xy = np.where(trail_mask[:, :, None] == 1, trail_xy + rng.normal(0.0, 0.0015, trail_xy.shape).astype(np.float32), 0.0)
    xy = np.concatenate([lead_xy, clip["landmarks"], trail_xy], axis=0)
    mask = np.concatenate([lead_mask, clip["mask"], trail_mask], axis=0)
    base_times = clip["timestamps_ms"] - clip["timestamps_ms"][0]
    lead_t = np.arange(pad_frames, dtype=np.float64) * step_ms
    mid_t = base_times + pad_frames * step_ms
    trail_t = mid_t[-1] + (np.arange(1, pad_frames + 1, dtype=np.float64) * step_ms)
    times = np.concatenate([lead_t, mid_t, trail_t])
    return {**clip, "landmarks": xy, "mask": mask, "timestamps_ms": times}


def _perturb_hand_dropout(clip: dict, drop_fraction: float) -> dict:
    """Simulate contiguous partial occlusion by masking hands in the middle of the gesture."""
    xy = clip["landmarks"].copy()
    mask = clip["mask"].copy()
    hand_present = np.maximum(mask[:, :21].sum(axis=1), mask[:, 21:42].sum(axis=1)) >= 10
    active = np.flatnonzero(hand_present)
    if len(active) >= 4:
        drop_len = max(1, int(round(len(active) * drop_fraction)))
        mid = len(active) // 2
        start_idx = max(1, mid - drop_len // 2)
        end_idx = min(len(active) - 1, start_idx + drop_len)
        drop_rows = active[start_idx:end_idx]
        xy[drop_rows, :42] = 0.0
        mask[drop_rows, :42] = 0
    return {**clip, "landmarks": xy, "mask": mask}


def _perturb_geometry(clip: dict, *, jitter_sigma: float = 0.0, scale: float = 1.0, angle_deg: float = 0.0,
                      rng: np.random.Generator | None = None) -> dict:
    """Apply spatial jitter, scale, or in-plane rotation around image center (0.5, 0.5)."""
    xy = clip["landmarks"].copy()
    mask = clip["mask"]
    observed = mask == 1
    if scale != 1.0 or angle_deg != 0.0:
        rad = math.radians(angle_deg)
        cos_a, sin_a = math.cos(rad), math.sin(rad)
        centered = xy - 0.5
        rx = centered[:, :, 0] * cos_a - centered[:, :, 1] * sin_a
        ry = centered[:, :, 0] * sin_a + centered[:, :, 1] * cos_a
        transformed = np.stack([rx, ry], axis=-1) * scale + 0.5
        xy = np.where(observed[:, :, None], transformed.astype(np.float32), 0.0)
    if jitter_sigma > 0.0 and rng is not None:
        noise = rng.normal(0.0, jitter_sigma, size=xy.shape).astype(np.float32)
        xy = np.where(observed[:, :, None], xy + noise, 0.0)
    return {**clip, "landmarks": xy}


def run_perturbation_stress_test(
    work: Path,
    artifact: Path,
    output_path: Path,
    split: str = "test",
    device: str = "cpu",
    seed: int = 17,
) -> dict:
    """Run controlled synthetic temporal, occlusion, jitter, and geometric stress-tests."""
    work = Path(work).resolve()
    artifact = Path(artifact).resolve()
    output_path = Path(output_path).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    model, metadata = load_artifact(artifact, device)
    data_manifest = load_manifest(work)
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    policy = metadata["policy"]
    clips = _load_raw_split_clips(work, data_manifest, split)
    if not clips:
        raise ValueError(f"No clips found for split={split}")

    rng = np.random.default_rng(seed)
    scenarios = [
        ("baseline_clean", "Baseline (tanpa perturbasi)", lambda c: c),
        ("speed_0.60x", "Tempo lambat 0.60x", lambda c: _perturb_speed(c, 0.60)),
        ("speed_0.75x", "Tempo lambat 0.75x", lambda c: _perturb_speed(c, 0.75)),
        ("speed_1.25x", "Tempo cepat 1.25x", lambda c: _perturb_speed(c, 1.25)),
        ("speed_1.50x", "Tempo cepat 1.50x", lambda c: _perturb_speed(c, 1.50)),
        ("pad_lead_trail_4", "Jeda awal/akhir +4 frame (~267 ms)", lambda c: _perturb_boundary_pad(c, 4, rng)),
        ("pad_lead_trail_8", "Jeda awal/akhir +8 frame (~533 ms)", lambda c: _perturb_boundary_pad(c, 8, rng)),
        ("pad_lead_trail_12", "Jeda awal/akhir +12 frame (~800 ms)", lambda c: _perturb_boundary_pad(c, 12, rng)),
        ("hand_drop_10pct", "Oklusi parsial tangan 10% tengah", lambda c: _perturb_hand_dropout(c, 0.10)),
        ("hand_drop_20pct", "Oklusi parsial tangan 20% tengah", lambda c: _perturb_hand_dropout(c, 0.20)),
        ("hand_drop_30pct", "Oklusi parsial tangan 30% tengah", lambda c: _perturb_hand_dropout(c, 0.30)),
        ("hand_drop_40pct", "Oklusi parsial tangan 40% tengah", lambda c: _perturb_hand_dropout(c, 0.40)),
        ("jitter_sigma_0.008", "Noise tracking sigma=0.008", lambda c: _perturb_geometry(c, jitter_sigma=0.008, rng=rng)),
        ("jitter_sigma_0.015", "Noise tracking sigma=0.015", lambda c: _perturb_geometry(c, jitter_sigma=0.015, rng=rng)),
        ("scale_0.85x", "Skala tubuh/jarak jauh 0.85x", lambda c: _perturb_geometry(c, scale=0.85)),
        ("scale_1.15x", "Skala tubuh/jarak dekat 1.15x", lambda c: _perturb_geometry(c, scale=1.15)),
        ("rotate_plus12deg", "Kemiringan kamera +12°", lambda c: _perturb_geometry(c, angle_deg=12.0)),
        ("rotate_minus12deg", "Kemiringan kamera -12°", lambda c: _perturb_geometry(c, angle_deg=-12.0)),
    ]

    results = []
    for key, label, transform in scenarios:
        truth_usable, pred_usable = [], []
        invalid_reasons: Counter[str] = Counter()
        accepted_total = 0
        accepted_correct = 0
        unrecognized_total = 0
        for clip in clips:
            perturbed = transform(clip)
            out = _score_raw_clip(model, policy, feature_version, device, perturbed)
            if out["decision"] == "INVALID_INPUT":
                invalid_reasons[out["reason"] or "unknown"] += 1
                continue
            truth_usable.append(clip["label_index"])
            pred_usable.append(out["pred_index"])
            if out["decision"] == "RECOGNIZED":
                accepted_total += 1
                if out["pred_index"] == clip["label_index"]:
                    accepted_correct += 1
            else:
                unrecognized_total += 1

        total = len(clips)
        usable = len(truth_usable)
        invalid_count = total - usable
        cls = classification_metrics(truth_usable, pred_usable) if usable else {"accuracy": 0.0, "macro_f1": 0.0}
        correct_usable = sum(1 for t, p in zip(truth_usable, pred_usable) if t == p)
        results.append({
            "key": key,
            "name": label,
            "total_attempts": total,
            "usable_attempts": usable,
            "invalid_input": wilson_ci(invalid_count, total),
            "invalid_reasons": dict(invalid_reasons),
            "classifier_accuracy_usable": wilson_ci(correct_usable, usable),
            "macro_f1_usable": round(float(cls["macro_f1"]), 4),
            "coverage_all": wilson_ci(accepted_total, total),
            "final_success": wilson_ci(accepted_correct, total),
            "accepted_precision": wilson_ci(accepted_correct, accepted_total),
            "unrecognized_usable": unrecognized_total,
        })

    chart_path = output_path.parent / "stress_test_chart.png"
    chart_name = chart_path.name if _plot_stress_results(results, chart_path) else None

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "evaluation_mode": "synthetic_controlled_perturbation",
        "warning": "Synthetic landmark perturbations on held-out single-signer clips; does not replace real webcam or unseen-signer testing.",
        "model_version": metadata["model_version"],
        "artifact_hash": metadata["artifact_hash"],
        "split": split,
        "seed": seed,
        "clip_count": len(clips),
        "chart": chart_name,
        "conditions": results,
    }
    write_json(output_path, report)
    return report


def match_stream_events(
    gt_events: list[dict],
    pred_events: list[dict],
    idle_windows: list[tuple[float, float]],
    iou_threshold: float = 0.5,
) -> dict:
    """One-to-one event matching using temporal IoU >= threshold + exact label match."""
    # Separate predictions into RECOGNIZED vs others
    recognized = [p for p in pred_events if p["decision"] == "RECOGNIZED"]
    matched_gt: set[int] = set()
    matched_pred: set[int] = set()

    # Build candidate (iou, gt_idx, pred_idx) sorted descending by IoU
    candidates = []
    for gi, gt in enumerate(gt_events):
        for pi, pr in enumerate(recognized):
            if pr["label"] != gt["label"]:
                continue
            iou = temporal_iou((gt["start_ms"], gt["end_ms"]), (pr["start_ms"], pr["end_ms"]))
            if iou >= iou_threshold:
                candidates.append((iou, gi, pi))
    candidates.sort(key=lambda x: -x[0])

    matches = []
    for iou, gi, pi in candidates:
        if gi in matched_gt or pi in matched_pred:
            continue
        matched_gt.add(gi)
        matched_pred.add(pi)
        matches.append({"gt_index": gi, "pred_index": pi, "label": gt_events[gi]["label"], "iou": round(iou, 4)})

    # Segmentation-only matching (ignores label/decision, checks boundary IoU >= threshold on valid segments)
    valid_segs = [p for p in pred_events if p.get("valid_segment")]
    seg_candidates = []
    for gi, gt in enumerate(gt_events):
        for si, seg in enumerate(valid_segs):
            iou = temporal_iou((gt["start_ms"], gt["end_ms"]), (seg["start_ms"], seg["end_ms"]))
            if iou >= iou_threshold:
                seg_candidates.append((iou, gi, si))
    seg_candidates.sort(key=lambda x: -x[0])
    seg_matched_gt, seg_matched_pred = set(), set()
    for _, gi, si in seg_candidates:
        if gi in seg_matched_gt or si in seg_matched_pred:
            continue
        seg_matched_gt.add(gi)
        seg_matched_pred.add(si)

    # Duplicate commits: unmatched RECOGNIZED predictions that substantially overlap an already-matched GT word
    duplicate_commits = 0
    for pi, pr in enumerate(recognized):
        if pi in matched_pred:
            continue
        for gi, gt in enumerate(gt_events):
            if temporal_iou((gt["start_ms"], gt["end_ms"]), (pr["start_ms"], pr["end_ms"])) >= 0.2:
                duplicate_commits += 1
                break

    # Idle false commits: any RECOGNIZED prediction whose center falls inside an idle window
    idle_false_commits = 0
    for pr in recognized:
        center = 0.5 * (pr["start_ms"] + pr["end_ms"])
        if any(w0 <= center <= w1 for w0, w1 in idle_windows):
            idle_false_commits += 1

    tp = len(matches)
    fp = len(recognized) - tp
    fn = len(gt_events) - tp
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "gt_count": len(gt_events),
        "recognized_count": len(recognized),
        "valid_segments_count": len(valid_segs),
        "segmentation_matched": len(seg_matched_gt),
        "duplicate_commits": duplicate_commits,
        "idle_false_commits": idle_false_commits,
        "matches": matches,
    }


def run_synthetic_stream_eval(
    work: Path,
    artifact: Path,
    output_path: Path,
    split: str = "test",
    num_streams: int = 20,
    words_per_stream: int = 5,
    seed: int = 17,
    device: str = "cpu",
    segmentation_config: dict | None = None,
) -> dict:
    """Evaluate AutomaticSegmenter + temporal-v2 on 20+ annotated synthetic continuous streams."""
    work = Path(work).resolve()
    artifact = Path(artifact).resolve()
    output_path = Path(output_path).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    model, metadata = load_artifact(artifact, device)
    data_manifest = load_manifest(work)
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    policy = metadata["policy"]
    seg_cfg = {**V2_BROWSER_SEGMENTATION, **(segmentation_config or {})}

    clips = _load_raw_split_clips(work, data_manifest, split)
    by_label: dict[str, list[dict]] = defaultdict(list)
    for clip in clips:
        by_label[clip["label"]].append(clip)
    if len(by_label) < len(LABELS):
        raise ValueError(f"Expected all {len(LABELS)} classes in split={split}, found {len(by_label)}.")

    rng = np.random.default_rng(seed)
    step_ms = 1000.0 / 15.0

    # Build per-stream label plans guaranteeing 100% (40/40) class coverage + 6 identical A->A repeat streams
    total_slots = num_streams * words_per_stream
    repeat_stream_count = min(6, num_streams) if words_per_stream >= 2 else 0
    unique_slots_needed = total_slots - repeat_stream_count
    base_labels = list(LABELS)
    rng.shuffle(base_labels)
    extras = list(LABELS)
    rng.shuffle(extras)
    while len(base_labels) + len(extras) < unique_slots_needed:
        more = list(LABELS)
        rng.shuffle(more)
        extras.extend(more)
    label_pool = (base_labels + extras)[:unique_slots_needed]

    stream_label_plans: list[tuple[bool, list[str]]] = []
    cursor = 0
    for s_idx in range(num_streams):
        has_repeat = s_idx < repeat_stream_count
        if has_repeat:
            take = label_pool[cursor : cursor + words_per_stream - 1]
            cursor += words_per_stream - 1
            chosen_labels = [take[0], take[0], *take[1:]]
        else:
            chosen_labels = label_pool[cursor : cursor + words_per_stream]
            cursor += words_per_stream
        stream_label_plans.append((has_repeat, chosen_labels))

    total_tp = total_fp = total_fn = total_gt = total_rec = 0
    total_seg_matched = total_valid_segs = 0
    total_duplicates = total_idle_false = 0
    repeat_pairs_total = repeat_pairs_both_recognized = 0
    endpoint_delays_ms: list[float] = []
    classes_seen: set[str] = set()
    stream_summaries = []

    for s_idx, (has_repeat, chosen_labels) in enumerate(stream_label_plans):

        stream_clips = []
        for lbl in chosen_labels:
            pool = by_label[lbl]
            stream_clips.append(pool[int(rng.integers(0, len(pool)))])

        width, height = stream_clips[0]["width"], stream_clips[0]["height"]
        template_pose_xy = stream_clips[0]["landmarks"][0].copy()
        template_pose_mask = stream_clips[0]["mask"][0].copy()
        template_pose_xy[:42] = 0.0
        template_pose_mask[:42] = 0

        frames_xy: list[np.ndarray] = []
        frames_mask: list[np.ndarray] = []
        frames_t: list[float] = []
        gt_events: list[dict] = []
        idle_windows: list[tuple[float, float]] = []
        t_ms = 0.0

        def append_idle(n_frames: int, record_window: bool = True) -> None:
            nonlocal t_ms
            w_start = t_ms
            for _ in range(n_frames):
                frames_xy.append(template_pose_xy.copy())
                frames_mask.append(template_pose_mask.copy())
                frames_t.append(t_ms)
                t_ms += step_ms
            if record_window:
                idle_windows.append((w_start, t_ms - step_ms))

        # Initial pure idle window (2.0s)
        append_idle(30, record_window=True)

        for w_idx, clip in enumerate(stream_clips):
            classes_seen.add(clip["label"])
            # Find active hand span inside clip
            hand_obs = np.maximum(clip["mask"][:, :21].sum(axis=1), clip["mask"][:, 21:42].sum(axis=1)) >= 10
            active_idx = np.flatnonzero(hand_obs)
            if len(active_idx) == 0:
                continue
            start_f, end_f = int(active_idx[0]), int(active_idx[-1]) + 1
            sub_xy = clip["landmarks"][start_f:end_f]
            sub_mask = clip["mask"][start_f:end_f]

            gt_start = t_ms
            for k in range(len(sub_xy)):
                frames_xy.append(sub_xy[k].copy())
                frames_mask.append(sub_mask[k].copy())
                frames_t.append(t_ms)
                t_ms += step_ms
            gt_end = t_ms - step_ms
            gt_events.append({
                "index": w_idx,
                "label": clip["label"],
                "clip_id": clip["id"],
                "start_ms": round(gt_start, 2),
                "end_ms": round(gt_end, 2),
            })

            # Natural end-of-word quiet hold (8 frames ~533 ms >= end_pause_ms 400 ms) so segmenter cleanly closes
            hold_xy = sub_xy[-1].copy()
            hold_mask = sub_mask[-1].copy()
            for _ in range(8):
                frames_xy.append(hold_xy.copy())
                frames_mask.append(hold_mask.copy())
                frames_t.append(t_ms)
                t_ms += step_ms

            # Neutral idle separation between words (18 frames ~1.2s; hands lowered out of frame)
            append_idle(18, record_window=(w_idx == len(stream_clips) - 1))

        # Add a trailing pure idle block (2.0s)
        append_idle(30, record_window=True)

        segmenter = AutomaticSegmenter(seg_cfg)
        pred_events = []
        for f_xy, f_mask, f_t in zip(frames_xy, frames_mask, frames_t):
            seg = segmenter.push(f_t, f_xy, f_mask, width, height)
            if seg is None:
                continue
            seg_start = float(seg.frames[0].timestamp_ms)
            seg_end = float(seg.frames[-1].timestamp_ms)
            if seg.motion_end_ms is not None and seg.reason in ("end_pause", "hand_exit"):
                endpoint_delays_ms.append(round(seg_end - seg.motion_end_ms, 2))
            if not seg.valid:
                pred_events.append({
                    "valid_segment": False,
                    "reason": seg.reason,
                    "decision": "DROPPED_SEGMENT",
                    "label": None,
                    "start_ms": round(seg_start, 2),
                    "end_ms": round(seg_end, 2),
                })
                continue
            clip_dict = {
                "landmarks": np.asarray([f.xy for f in seg.frames], dtype=np.float32),
                "mask": np.asarray([f.mask for f in seg.frames], dtype=np.uint8),
                "timestamps_ms": np.asarray([f.timestamp_ms - seg_start for f in seg.frames], dtype=np.float64),
                "width": width,
                "height": height,
            }
            scored = _score_raw_clip(model, policy, feature_version, device, clip_dict)
            pred_events.append({
                "valid_segment": True,
                "reason": seg.reason,
                "decision": scored["decision"],
                "label": scored["pred_label"] if scored["decision"] == "RECOGNIZED" else None,
                "top1_label": scored["pred_label"],
                "confidence": round(scored["confidence"], 4) if scored["confidence"] is not None else None,
                "energy": scored["energy"],
                "start_ms": round(seg_start, 2),
                "end_ms": round(seg_end, 2),
            })

        matched = match_stream_events(gt_events, pred_events, idle_windows, iou_threshold=0.5)
        total_tp += matched["tp"]
        total_fp += matched["fp"]
        total_fn += matched["fn"]
        total_gt += matched["gt_count"]
        total_rec += matched["recognized_count"]
        total_seg_matched += matched["segmentation_matched"]
        total_valid_segs += matched["valid_segments_count"]
        total_duplicates += matched["duplicate_commits"]
        total_idle_false += matched["idle_false_commits"]

        if has_repeat and len(gt_events) >= 2:
            repeat_pairs_total += 1
            matched_gt_ids = {m["gt_index"] for m in matched["matches"]}
            if 0 in matched_gt_ids and 1 in matched_gt_ids:
                repeat_pairs_both_recognized += 1

        stream_summaries.append({
            "stream_id": f"synth_stream_{s_idx + 1:02d}",
            "has_same_word_repeat": has_repeat,
            "gt_labels": [g["label"] for g in gt_events],
            "predicted_labels": [p["label"] for p in pred_events if p["decision"] == "RECOGNIZED"],
            "tp": matched["tp"],
            "fp": matched["fp"],
            "fn": matched["fn"],
            "duplicate_commits": matched["duplicate_commits"],
            "idle_false_commits": matched["idle_false_commits"],
        })

    precision = total_tp / total_rec if total_rec else 0.0
    recall = total_tp / total_gt if total_gt else 0.0
    f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "evaluation_mode": "synthetic_continuous_stream",
        "warning": "Synthetic continuous streams stitched from held-out single-signer clips; validates AutomaticSegmenter + temporal-v2 integration, does not replace live camera streams.",
        "model_version": metadata["model_version"],
        "artifact_hash": metadata["artifact_hash"],
        "split": split,
        "seed": seed,
        "segmentation_config": seg_cfg,
        "iou_threshold": 0.5,
        "streams_evaluated": num_streams,
        "classes_covered": len(classes_seen),
        "metrics": {
            "event_precision": wilson_ci(total_tp, total_rec),
            "event_recall": wilson_ci(total_tp, total_gt),
            "event_f1": round(f1, 4),
            "segmentation_recall_iou05": wilson_ci(total_seg_matched, total_gt),
            "missed_word_rate": wilson_ci(total_fn, total_gt),
            "duplicate_commit_rate": wilson_ci(total_duplicates, total_gt),
            "idle_false_commits": total_idle_false,
            "same_word_repeat_success": wilson_ci(repeat_pairs_both_recognized, repeat_pairs_total),
            "endpoint_delay_ms": _percentiles(endpoint_delays_ms),
        },
        "streams": stream_summaries,
    }
    write_json(output_path, report)
    return report


def extract_external_video_dir(video_dir: Path, output_dir: Path, assets_dir: Path) -> dict:
    """Extract landmarks from a local directory of recorded videos (.mp4/.webm) to .npz files."""
    from .extraction import extract_video, extractor_identity

    src_root = Path(video_dir).resolve()
    dst_root = Path(output_dir).resolve()
    assets_root = Path(assets_dir).resolve()
    if not src_root.is_dir():
        raise ValueError(f"Video directory does not exist: {src_root}")
    dst_root.mkdir(parents=True, exist_ok=True)
    identity = extractor_identity(assets_root)

    extracted = []
    failed = []
    for video_path in sorted(src_root.rglob("*")):
        if not video_path.is_file() or video_path.suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
            continue
        _ensure_within(src_root, video_path)
        rel = video_path.relative_to(src_root)
        safe_stem = "__".join(rel.with_suffix("").parts)
        target_npz = _ensure_within(dst_root, dst_root / f"{safe_stem}.npz")
        try:
            result = extract_video(video_path, assets_root)
            tmp = target_npz.with_suffix(".tmp")
            with tmp.open("wb") as handle:
                np.savez_compressed(
                    handle,
                    landmarks=result["landmarks"],
                    mask=result["mask"],
                    timestamps_ms=result["timestamps_ms"],
                    width=result["width"],
                    height=result["height"],
                )
            tmp.replace(target_npz)
            extracted.append({
                "source": str(rel),
                "npz": target_npz.name,
                "frames": int(len(result["timestamps_ms"])),
                "label_hint": rel.parts[0] if len(rel.parts) > 1 else None,
            })
        except Exception as exc:  # noqa: BLE001
            failed.append({"source": str(rel), "error": type(exc).__name__})

    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "extractor": identity,
        "extracted_count": len(extracted),
        "failed_count": len(failed),
        "extracted": extracted,
        "failed": failed,
    }
    write_json(dst_root / "extraction_summary.json", summary)
    return summary


def aggregate_live_eval_sessions(sessions_dir: Path, output_path: Path, artifact: Path | None = None) -> dict:
    """Aggregate exported JSON sessions from /words/eval across devices, signers, and protocols."""
    src_root = Path(sessions_dir).resolve()
    out_path = Path(output_path).resolve()
    if not src_root.is_dir():
        raise ValueError(f"Sessions directory does not exist: {src_root}")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    files = sorted(src_root.glob("*.json"))
    if not files:
        raise ValueError(f"No session JSON files found in {src_root}")

    by_protocol: dict[str, list[dict]] = defaultdict(list)
    by_condition: dict[str, dict[str, int]] = defaultdict(lambda: {"passed": 0, "total": 0})
    e2e_latencies: list[float] = []
    inference_latencies: list[float] = []
    fps_samples: list[float] = []
    cold_starts: list[float] = []
    signers: set[str] = set()
    devices: set[str] = set()

    for fpath in files:
        _ensure_within(src_root, fpath)
        payload = json.loads(fpath.read_text(encoding="utf-8"))
        protocol = str(payload.get("protocol", "unknown"))
        meta = payload.get("metadata", {})
        signer = str(meta.get("signerCode", "unknown"))
        device_label = str(meta.get("deviceLabel", "unknown"))
        cond_key = f"{meta.get('lighting', 'unknown')}|{meta.get('background', 'unknown')}|{meta.get('distance', 'unknown')}"
        signers.add(signer)
        devices.add(device_label)

        telemetry = payload.get("telemetry", {})
        if isinstance(telemetry.get("coldStartMs"), (int, float)):
            cold_starts.append(float(telemetry["coldStartMs"]))
        if isinstance(telemetry.get("extractFps"), (int, float)) and telemetry["extractFps"] > 0:
            fps_samples.append(float(telemetry["extractFps"]))

        for trial in payload.get("trials", []):
            by_protocol[protocol].append(trial)
            by_condition[cond_key]["total"] += 1
            if trial.get("passed"):
                by_condition[cond_key]["passed"] += 1
            if isinstance(trial.get("e2eMs"), (int, float)):
                e2e_latencies.append(float(trial["e2eMs"]))
            if isinstance(trial.get("inferenceMs"), (int, float)):
                inference_latencies.append(float(trial["inferenceMs"]))

    protocol_summary = {}
    for proto, trials in sorted(by_protocol.items()):
        total = len(trials)
        passed = sum(1 for tr in trials if tr.get("passed"))
        recognized = sum(1 for tr in trials if tr.get("decision") == "RECOGNIZED")
        unrecognized = sum(1 for tr in trials if tr.get("decision") == "UNRECOGNIZED")
        invalid = sum(1 for tr in trials if tr.get("decision") == "INVALID_INPUT")
        usable = recognized + unrecognized
        entry: dict = {
            "total_trials": total,
            "pass_rate": wilson_ci(passed, total),
            "recognized_count": recognized,
            "unrecognized_count": unrecognized,
            "invalid_input_count": invalid,
        }
        if proto == "u01-ood":
            entry["outside_vocabulary_far"] = wilson_ci(recognized, usable)
            entry["semantic_rejection_rate"] = wilson_ci(unrecognized, usable)
        elif proto == "u02-incomplete":
            entry["semantic_incomplete_rejection"] = wilson_ci(unrecognized, usable)
            entry["false_acceptance_rate"] = wilson_ci(recognized, usable)
        elif proto == "u03-occlusion":
            neg_trials = [tr for tr in trials if tr.get("expectedOutcome") == "INVALID_INPUT"]
            pos_trials = [tr for tr in trials if tr.get("expectedOutcome") == "RECOGNIZED"]
            entry["no_hand_invalid_rate"] = wilson_ci(
                sum(1 for tr in neg_trials if tr.get("decision") == "INVALID_INPUT"),
                len(neg_trials),
            )
            entry["no_hand_false_recognized"] = wilson_ci(
                sum(1 for tr in neg_trials if tr.get("decision") == "RECOGNIZED"),
                len(neg_trials),
            )
            entry["single_hand_positive_control"] = wilson_ci(
                sum(1 for tr in pos_trials if tr.get("passed")),
                len(pos_trials),
            )
        protocol_summary[proto] = entry

    condition_summary = {
        cond: wilson_ci(counts["passed"], counts["total"])
        for cond, counts in sorted(by_condition.items())
    }

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "session_files_count": len(files),
        "unique_signers": sorted(signers),
        "unique_devices": sorted(devices),
        "protocol_summary": protocol_summary,
        "environment_summary": condition_summary,
        "realtime_telemetry": {
            "e2e_ms": _percentiles(e2e_latencies),
            "inference_ms": _percentiles(inference_latencies),
            "extract_fps": _percentiles(fps_samples),
            "cold_start_ms": _percentiles(cold_starts),
        },
        "artifact_checked": str(artifact) if artifact else None,
    }
    write_json(out_path, report)
    return report
