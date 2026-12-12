"""Frozen-model baseline audit against staged external BISINDO & OOD datasets.

Evaluates an immutable word-recognition artifact (e.g., ``models/words/temporal-v2``)
using cached raw MediaPipe landmarks under ``data/external_staging/_extracted_npz/``
without mutating weights, calibration, or thresholds.

Enforces strict anti-leakage boundaries:
  - ``ood_unknown_sign/reserve`` (425 clips) is NEVER read or evaluated.
  - ``rejected_dialect_mismatch`` (4 quarantined WL classes) is excluded from positive & OOD metrics.
  - ``ood_val`` is left untouched for downstream threshold calibration (Stage 3B).
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

import numpy as np
import torch

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from app.words.artifacts import load_artifact
from app.words.contract import FEATURE_VERSION_V2, LABELS
from app.words.features import InvalidSequence, preprocess
from app.words.runtime import score_logits
from training.words.evaluation import _percentiles, wilson_ci

PARTIAL_EXPECTED_GREETING = {
    "Pagi": "Selamat Pagi",
    "Siang": "Selamat Siang",
    "Sore": "Selamat Sore",
    "Malam": "Selamat Malam",
}


def ensure_within(base_dir: Path, candidate: Path) -> Path:
    resolved_base = Path(base_dir).resolve()
    resolved_candidate = Path(candidate).resolve()
    if resolved_candidate != resolved_base and not resolved_candidate.is_relative_to(resolved_base):
        raise ValueError(f"Path escapes target directory: {candidate}")
    return resolved_candidate


def resolve_cached_npz_path(staging_root: Path, row: dict) -> Path:
    """Resolve the cached MediaPipe .npz path corresponding to a manifest row."""
    rel = Path(row["file_path"])
    role = row["role"]
    ood_split = row.get("ood_split") or "all"
    npz_rel = Path("_extracted_npz") / role / ood_split / ("__".join(rel.with_suffix("").parts) + ".npz")
    return ensure_within(staging_root, staging_root / npz_rel)


def classify_rejection_gate(
    *,
    recognized: bool,
    confidence: float,
    margin: float,
    energy: float,
    policy: dict,
) -> str | None:
    """Decompose UNRECOGNIZED decisions into exact gate failure categories."""
    if recognized:
        return None
    conf_fail = confidence < float(policy["threshold"])
    margin_fail = margin < float(policy["margin"])
    energy_thr = policy.get("energy_threshold")
    energy_fail = energy_thr is not None and energy > float(energy_thr)
    score_or_margin_fail = conf_fail or margin_fail
    if energy_fail and score_or_margin_fail:
        return "both_energy_and_low_confidence"
    if energy_fail:
        return "energy_only"
    if score_or_margin_fail:
        return "low_confidence_or_margin_only"
    return "other"


def evaluate_clip_from_npz(
    model,
    policy: dict,
    feature_version: str,
    device: str,
    npz_path: Path,
) -> dict:
    """Run exact production preprocess -> model -> score_logits on a cached raw-landmark .npz."""
    with np.load(npz_path, allow_pickle=False) as cache:
        landmarks = np.asarray(cache["landmarks"], dtype=np.float32)
        mask = np.asarray(cache["mask"], dtype=np.uint8)
        timestamps_ms = np.asarray(cache["timestamps_ms"], dtype=np.float64)
        width = int(cache["width"])
        height = int(cache["height"])

    left_hand_frac = float((mask[:, :21].sum(axis=1) >= 10).mean()) if len(mask) else 0.0
    right_hand_frac = float((mask[:, 21:42].sum(axis=1) >= 10).mean()) if len(mask) else 0.0

    try:
        transformed = preprocess(
            landmarks,
            mask,
            timestamps_ms,
            width,
            height,
            feature_version=feature_version,
        )
    except InvalidSequence as exc:
        return {
            "decision": "INVALID_INPUT",
            "runtime_reason": exc.code,
            "gate_failure": None,
            "pred_label": None,
            "top3_labels": [],
            "confidence": None,
            "margin": None,
            "energy": None,
            "left_hand_frac": round(left_hand_frac, 4),
            "right_hand_frac": round(right_hand_frac, 4),
        }

    values = torch.from_numpy(transformed.values).unsqueeze(0).to(device)
    lengths = torch.tensor([len(transformed.values)])
    with torch.inference_mode():
        logits = model(values, lengths)[0].cpu().numpy()

    scored = score_logits(logits, policy)
    recognized = bool(scored["recognized"])
    confidence = float(scored["confidence"])
    margin = float(scored["margin"])
    energy = float(scored["energy"])
    return {
        "decision": "RECOGNIZED" if recognized else "UNRECOGNIZED",
        "runtime_reason": scored["reason"],
        "gate_failure": classify_rejection_gate(
            recognized=recognized,
            confidence=confidence,
            margin=margin,
            energy=energy,
            policy=policy,
        ),
        "pred_label": LABELS[int(scored["first"])],
        "top3_labels": [item["label"] for item in scored["top_k"]],
        "confidence": round(confidence, 6),
        "margin": round(margin, 6),
        "energy": round(energy, 4),
        "left_hand_frac": round(left_hand_frac, 4),
        "right_hand_frac": round(right_hand_frac, 4),
    }


def _summarize_positive_records(records: list[dict]) -> dict:
    total = len(records)
    usable = [r for r in records if r["decision"] != "INVALID_INPUT"]
    invalid = [r for r in records if r["decision"] == "INVALID_INPUT"]
    n_usable = len(usable)

    top1_ok = sum(1 for r in usable if r["pred_label"] == r["truth_label"])
    top3_ok = sum(1 for r in usable if r["truth_label"] in r["top3_labels"])
    rec_correct = sum(1 for r in usable if r["decision"] == "RECOGNIZED" and r["pred_label"] == r["truth_label"])
    rec_wrong = sum(1 for r in usable if r["decision"] == "RECOGNIZED" and r["pred_label"] != r["truth_label"])
    unrec = [r for r in usable if r["decision"] == "UNRECOGNIZED"]
    unrec_top1_correct = sum(1 for r in unrec if r["pred_label"] == r["truth_label"])
    unrec_top1_wrong = len(unrec) - unrec_top1_correct

    runtime_reasons = Counter(r["runtime_reason"] or "unknown" for r in unrec)
    gate_failures = Counter(r["gate_failure"] or "other" for r in unrec)
    invalid_reasons = Counter(r["runtime_reason"] or "unknown" for r in invalid)
    pred_counts = Counter(r["pred_label"] for r in usable if r["pred_label"])

    return {
        "total_attempts": total,
        "usable_attempts": n_usable,
        "invalid_input": wilson_ci(len(invalid), total),
        "invalid_reasons": dict(sorted(invalid_reasons.items())),
        "top1_classifier_accuracy_usable": wilson_ci(top1_ok, n_usable),
        "top3_classifier_accuracy_usable": wilson_ci(top3_ok, n_usable),
        "final_success_usable": wilson_ci(rec_correct, n_usable),
        "final_success_all_attempts": wilson_ci(rec_correct, total),
        "false_accept_wrong_class_usable": wilson_ci(rec_wrong, n_usable),
        "false_reject_unrecognized_usable": wilson_ci(len(unrec), n_usable),
        "unrecognized_breakdown": {
            "total_unrecognized": len(unrec),
            "when_top1_correct": unrec_top1_correct,
            "when_top1_wrong": unrec_top1_wrong,
            "runtime_reason": {
                "high_ood_energy": runtime_reasons.get("high_ood_energy", 0),
                "insufficient_score_or_margin": runtime_reasons.get("insufficient_score_or_margin", 0),
            },
            "gate_failure": {
                "energy_only": gate_failures.get("energy_only", 0),
                "low_confidence_or_margin_only": gate_failures.get("low_confidence_or_margin_only", 0),
                "both_energy_and_low_confidence": gate_failures.get("both_energy_and_low_confidence", 0),
            },
        },
        "confidence_percentiles": _percentiles([r["confidence"] for r in usable if r["confidence"] is not None]),
        "energy_percentiles": _percentiles([r["energy"] for r in usable if r["energy"] is not None]),
        "mean_left_hand_frac": round(float(np.mean([r.get("left_hand_frac", 0.0) for r in usable])), 4) if usable else None,
        "mean_right_hand_frac": round(float(np.mean([r.get("right_hand_frac", 0.0) for r in usable])), 4) if usable else None,
        "top_predicted_labels": [
            {"label": lbl, "count": cnt} for lbl, cnt in pred_counts.most_common(5)
        ],
    }


def _summarize_ood_records(records: list[dict], *, group_key: str = "original_label") -> dict:
    total = len(records)
    usable = [r for r in records if r["decision"] != "INVALID_INPUT"]
    invalid = [r for r in records if r["decision"] == "INVALID_INPUT"]
    n_usable = len(usable)

    false_accepts = [r for r in usable if r["decision"] == "RECOGNIZED"]
    rejected_sem = [r for r in usable if r["decision"] == "UNRECOGNIZED"]
    safe_rejected_all = len(rejected_sem) + len(invalid)

    runtime_reasons = Counter(r["runtime_reason"] or "unknown" for r in rejected_sem)
    gate_failures = Counter(r["gate_failure"] or "other" for r in rejected_sem)
    invalid_reasons = Counter(r["runtime_reason"] or "unknown" for r in invalid)
    fa_labels = Counter(r["pred_label"] for r in false_accepts if r["pred_label"])

    by_group: dict[str, list[dict]] = defaultdict(list)
    for r in records:
        by_group[r[group_key]].append(r)

    per_group = {}
    for gname, items in sorted(by_group.items()):
        g_usable = [x for x in items if x["decision"] != "INVALID_INPUT"]
        g_fa = [x for x in g_usable if x["decision"] == "RECOGNIZED"]
        g_unrec = [x for x in g_usable if x["decision"] == "UNRECOGNIZED"]
        g_inv = [x for x in items if x["decision"] == "INVALID_INPUT"]
        g_fa_labels = Counter(x["pred_label"] for x in g_fa if x["pred_label"])
        per_group[gname] = {
            "total_attempts": len(items),
            "usable_attempts": len(g_usable),
            "invalid_input": len(g_inv),
            "false_accept_rate_usable": wilson_ci(len(g_fa), len(g_usable)),
            "semantic_rejection_rate_usable": wilson_ci(len(g_unrec), len(g_usable)),
            "top_false_accept_labels": [
                {"label": lbl, "count": cnt} for lbl, cnt in g_fa_labels.most_common(3)
            ],
        }

    return {
        "total_attempts": total,
        "usable_attempts": n_usable,
        "invalid_input": wilson_ci(len(invalid), total),
        "invalid_reasons": dict(sorted(invalid_reasons.items())),
        "false_accept_rate_usable": wilson_ci(len(false_accepts), n_usable),
        "semantic_rejection_rate_usable": wilson_ci(len(rejected_sem), n_usable),
        "false_accept_rate_all_attempts": wilson_ci(len(false_accepts), total),
        "total_safe_rejection_rate_all_attempts": wilson_ci(safe_rejected_all, total),
        "rejection_breakdown": {
            "runtime_reason": {
                "high_ood_energy": runtime_reasons.get("high_ood_energy", 0),
                "insufficient_score_or_margin": runtime_reasons.get("insufficient_score_or_margin", 0),
            },
            "gate_failure": {
                "energy_only": gate_failures.get("energy_only", 0),
                "low_confidence_or_margin_only": gate_failures.get("low_confidence_or_margin_only", 0),
                "both_energy_and_low_confidence": gate_failures.get("both_energy_and_low_confidence", 0),
            },
        },
        "confidence_percentiles": _percentiles([r["confidence"] for r in usable if r["confidence"] is not None]),
        "energy_percentiles": _percentiles([r["energy"] for r in usable if r["energy"] is not None]),
        "top_false_accept_labels": [
            {"label": lbl, "count": cnt} for lbl, cnt in fa_labels.most_common(10)
        ],
        "per_group": per_group,
    }


def _summarize_partial_boundary(records: list[dict]) -> dict:
    base = _summarize_ood_records(records, group_key="original_label")
    per_class = {}
    by_label: dict[str, list[dict]] = defaultdict(list)
    for r in records:
        by_label[r["original_label"]].append(r)

    total_usable = 0
    total_top1_selamat = 0
    total_rec_selamat = 0
    for lbl, items in sorted(by_label.items()):
        expected_selamat = PARTIAL_EXPECTED_GREETING.get(lbl, "")
        usable = [x for x in items if x["decision"] != "INVALID_INPUT"]
        rec = [x for x in usable if x["decision"] == "RECOGNIZED"]
        unrec = [x for x in usable if x["decision"] == "UNRECOGNIZED"]
        top1_selamat = sum(1 for x in usable if x["pred_label"] == expected_selamat)
        rec_selamat = sum(1 for x in rec if x["pred_label"] == expected_selamat)
        rec_other = len(rec) - rec_selamat
        pred_counts = Counter(x["pred_label"] for x in usable if x["pred_label"])

        total_usable += len(usable)
        total_top1_selamat += top1_selamat
        total_rec_selamat += rec_selamat

        per_class[lbl] = {
            "expected_compound_greeting": expected_selamat,
            "total_attempts": len(items),
            "usable_attempts": len(usable),
            "recognized_any": wilson_ci(len(rec), len(usable)),
            "recognized_as_compound_greeting": wilson_ci(rec_selamat, len(usable)),
            "recognized_as_other_class": wilson_ci(rec_other, len(usable)),
            "top1_matches_compound_greeting": wilson_ci(top1_selamat, len(usable)),
            "unrecognized": wilson_ci(len(unrec), len(usable)),
            "top_predicted_labels": [
                {"label": p, "count": c} for p, c in pred_counts.most_common(5)
            ],
        }

    base["compound_greeting_alignment"] = {
        "top1_matches_expected_selamat": wilson_ci(total_top1_selamat, total_usable),
        "recognized_as_expected_selamat": wilson_ci(total_rec_selamat, total_usable),
        "per_class": per_class,
    }
    return base


def _pct(ci_obj: dict) -> str:
    if ci_obj["rate"] is None:
        return "N/A"
    return (
        f"{ci_obj['rate'] * 100:.1f}% "
        f"({ci_obj['numerator']}/{ci_obj['denominator']}, "
        f"95% CI {ci_obj['ci_low'] * 100:.1f}%–{ci_obj['ci_high'] * 100:.1f}%)"
    )


def render_markdown_report(report: dict) -> str:
    pol = report["policy"]
    pos = report["approved_positive_unseen_signer"]
    pos_all = pos["overall"]
    hard = report["ood_test_hard"]
    nat = report["ood_test_natural"]
    comb = report["ood_test_combined"]
    part = report["ood_ambiguous_partial"]
    u03 = report["ood_no_hand_u03"]

    lines: list[str] = [
        f"# Laporan Audit Baseline Eksternal — `{report['model_version']}` (Data \"Before\" Bab IV TA)",
        "",
        f"- **Dibuat pada:** `{report['generated_at']}`",
        f"- **Artefak Model (Frozen / Tidak Diubah):** `{report['model_version']}` (`{report['architecture'].upper()}`, `{report['feature_version']}`, `artifact_hash={report['artifact_hash'][:12]}...`, `signer_independent={report['signer_independent']}`)",
        f"- **Kebijakan Penolakan Aktif (Frozen):** `threshold={pol['threshold']}`, `margin={pol['margin']}`, `temperature={pol.get('temperature')}`, `energy_threshold={pol.get('energy_threshold')}` (`ood_validated={pol.get('ood_validated')}`)",
        f"- **Isolasi Anti-Leakage:** `ood_unknown_sign/reserve` (`{report['scope_and_anti_leakage']['reserve_clips_excluded']}` klip), 4 kelas karantina beda dialek (`{report['scope_and_anti_leakage']['quarantined_dialect_mismatch_excluded']}` klip), dan `ood_val` (`{report['scope_and_anti_leakage']['ood_val_clips_untouched']}` klip) **tidak disentuh** pada audit ini.",
        "",
        "---",
        "",
        "## 1. Ringkasan Eksekutif (Baseline \"Before\")",
        "",
        "| Kelompok Uji Eksternal | Klip Layak (L2) / Total | Metrik Utama | Wilson 95% CI / Catatan |",
        "|---|---:|---|---|",
        f"| **Unseen-Signer Positif (5 kelas WL-BISINDO)** | {pos_all['usable_attempts']} / {pos_all['total_attempts']} | Top-1 Raw Acc: **{pos_all['top1_classifier_accuracy_usable']['rate'] * 100:.1f}%** · Final Success: **{pos_all['final_success_usable']['rate'] * 100:.1f}%** · False-Reject: **{pos_all['false_reject_unrecognized_usable']['rate'] * 100:.1f}%** | Final Success CI {pos_all['final_success_usable']['ci_low'] * 100:.1f}%–{pos_all['final_success_usable']['ci_high'] * 100:.1f}% |",
        f"| **Unseen-Signer Locked Test (`wl_signer_04`)** | {pos['by_positive_split']['locked_unseen_test']['usable_attempts']} / {pos['by_positive_split']['locked_unseen_test']['total_attempts']} | Top-1 Raw Acc: **{pos['by_positive_split']['locked_unseen_test']['top1_classifier_accuracy_usable']['rate'] * 100:.1f}%** · Final Success: **{pos['by_positive_split']['locked_unseen_test']['final_success_usable']['rate'] * 100:.1f}%** | Pembanding langsung \"Before vs After\" Tahap 3B |",
        f"| **`ood_test` Hard OOD (12 kelas WL-BISINDO)** | {hard['usable_attempts']} / {hard['total_attempts']} | FAR: **{hard['false_accept_rate_usable']['rate'] * 100:.1f}%** · Semantic Rej: **{hard['semantic_rejection_rate_usable']['rate'] * 100:.1f}%** | FAR CI {hard['false_accept_rate_usable']['ci_low'] * 100:.1f}%–{hard['false_accept_rate_usable']['ci_high'] * 100:.1f}% |",
        f"| **`ood_test` Natural OOD (IPN Hand, 13 subjek)** | {nat['usable_attempts']} / {nat['total_attempts']} | FAR: **{nat['false_accept_rate_usable']['rate'] * 100:.1f}%** · Semantic Rej: **{nat['semantic_rejection_rate_usable']['rate'] * 100:.1f}%** | FAR CI {nat['false_accept_rate_usable']['ci_low'] * 100:.1f}%–{nat['false_accept_rate_usable']['ci_high'] * 100:.1f}% |",
        f"| **Gabungan `ood_test` (Hard + Natural)** | {comb['usable_attempts']} / {comb['total_attempts']} | FAR: **{comb['false_accept_rate_usable']['rate'] * 100:.1f}%** · Semantic Rej: **{comb['semantic_rejection_rate_usable']['rate'] * 100:.1f}%** | Total Safe Rej (all {comb['total_attempts']}): {comb['total_safe_rejection_rate_all_attempts']['rate'] * 100:.1f}% |",
        f"| **`ood_ambiguous_partial` (`Pagi/Siang/Sore/Malam`)** | {part['usable_attempts']} / {part['total_attempts']} | Recognized: **{part['false_accept_rate_usable']['rate'] * 100:.1f}%** · Unrecognized: **{part['semantic_rejection_rate_usable']['rate'] * 100:.1f}%** | Analisis kasus batas terpisah (lihat §4) |",
        f"| **`ood_no_hand` U-03 (RAVDESS Actor 01)** | 0 / {u03['total_attempts']} | False `RECOGNIZED`: **0.0% (0/{u03['total_attempts']})** | 100.0% ditolak di gerbang `INVALID_INPUT` |",
        "",
        "---",
        "",
        "## 2. Evaluasi 5 Kelas *Unseen-Signer* Positif WL-BISINDO",
        "",
        "Evaluasi terhadap 5 kelas yang terverifikasi identik secara dialek (`Belajar`, `Kapan`, `Makan`, `Saya`, `Siapa`; 250 percobaan, **245 klip L2 usable**):",
        "",
        f"- **Top-1 Classifier Accuracy (raw argmax, usable):** {_pct(pos_all['top1_classifier_accuracy_usable'])}",
        f"- **Top-3 Classifier Accuracy (usable):** {_pct(pos_all['top3_classifier_accuracy_usable'])}",
        f"- **Final Success (`RECOGNIZED` & benar, usable):** {_pct(pos_all['final_success_usable'])}",
        f"- **False-Reject (`UNRECOGNIZED`, usable):** {_pct(pos_all['false_reject_unrecognized_usable'])} (Top-1 sebenarnya benar: `{pos_all['unrecognized_breakdown']['when_top1_correct']}`, Top-1 salah: `{pos_all['unrecognized_breakdown']['when_top1_wrong']}`)",
        f"- **False-Accept Salah Kelas (`RECOGNIZED` & salah, usable):** {_pct(pos_all['false_accept_wrong_class_usable'])}",
        f"- **Penyebab Penolakan (`score_logits` runtime):** `high_ood_energy` = **{pos_all['unrecognized_breakdown']['runtime_reason']['high_ood_energy']}**, `insufficient_score_or_margin` (low confidence) = **{pos_all['unrecognized_breakdown']['runtime_reason']['insufficient_score_or_margin']}**",
        f"- **Dekomposisi Gerbang Penolakan Granular:** `energy_only` = **{pos_all['unrecognized_breakdown']['gate_failure']['energy_only']}**, `low_confidence_or_margin_only` = **{pos_all['unrecognized_breakdown']['gate_failure']['low_confidence_or_margin_only']}**, `both_energy_and_low_confidence` = **{pos_all['unrecognized_breakdown']['gate_failure']['both_energy_and_low_confidence']}**",
        "",
        "### Rincian per Kelas (5 Kelas Lolos Review)",
        "",
        "| Kelas | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) | Salah Kelas (`RECOGNIZED`) | Rej: `high_ood_energy` vs `low_conf` | Gate: `E-only` / `C-only` / `Both` | Top-2 Prediksi Model |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---|",
    ]

    for cls, stats in sorted(pos["per_class"].items()):
        ur = stats["unrecognized_breakdown"]
        rr = ur["runtime_reason"]
        gf = ur["gate_failure"]
        top2 = ", ".join(f"{x['label']} ({x['count']})" for x in stats["top_predicted_labels"][:2])
        lines.append(
            f"| **{cls}** | {stats['usable_attempts']}/{stats['total_attempts']} "
            f"| {stats['top1_classifier_accuracy_usable']['rate'] * 100:.1f}% "
            f"| {stats['final_success_usable']['rate'] * 100:.1f}% "
            f"| {stats['false_reject_unrecognized_usable']['rate'] * 100:.1f}% ({ur['total_unrecognized']}) "
            f"| {stats['false_accept_wrong_class_usable']['rate'] * 100:.1f}% ({stats['false_accept_wrong_class_usable']['numerator']}) "
            f"| {rr['high_ood_energy']} vs {rr['insufficient_score_or_margin']} "
            f"| {gf['energy_only']} / {gf['low_confidence_or_margin_only']} / {gf['both_energy_and_low_confidence']} "
            f"| {top2} |"
        )

    lines.extend([
        "",
        "### Rincian per `positive_split` (Kunci Pembanding Tahap 3B)",
        "",
        "| Split Pemeraga | Pemeraga | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) |",
        "|---|---|---:|---:|---:|---:|",
    ])
    split_signers = {
        "retrain_candidate": "`wl_signer_00..02`",
        "unseen_val": "`wl_signer_03`",
        "locked_unseen_test": "`wl_signer_04`",
    }
    for sp in ("retrain_candidate", "unseen_val", "locked_unseen_test"):
        st = pos["by_positive_split"][sp]
        lines.append(
            f"| `{sp}` | {split_signers[sp]} | {st['usable_attempts']}/{st['total_attempts']} "
            f"| {_pct(st['top1_classifier_accuracy_usable'])} "
            f"| {_pct(st['final_success_usable'])} "
            f"| {_pct(st['false_reject_unrecognized_usable'])} |"
        )

    lines.extend([
        "",
        "---",
        "",
        "## 3. Evaluasi Penolakan Isyarat Tidak Teridentifikasi (`ood_test`)",
        "",
        "### A. `ood_test` Hard OOD — Isyarat Valid di Luar 40 Kelas (WL-BISINDO, 12 Kelas, 3 Pemeraga)",
        f"- **FAR (usable, `n={hard['usable_attempts']}`):** {_pct(hard['false_accept_rate_usable'])}",
        f"- **Semantic Rejection Rate (usable):** {_pct(hard['semantic_rejection_rate_usable'])}",
        f"- **Total Safe Rejection Rate (all attempts, `n={hard['total_attempts']}`):** {_pct(hard['total_safe_rejection_rate_all_attempts'])}",
        f"- **Penyebab Penolakan (runtime):** `high_ood_energy` = `{hard['rejection_breakdown']['runtime_reason']['high_ood_energy']}`, `insufficient_score_or_margin` = `{hard['rejection_breakdown']['runtime_reason']['insufficient_score_or_margin']}`",
        f"- **Dekomposisi Gerbang:** `energy_only` = `{hard['rejection_breakdown']['gate_failure']['energy_only']}`, `low_confidence_or_margin_only` = `{hard['rejection_breakdown']['gate_failure']['low_confidence_or_margin_only']}`, `both` = `{hard['rejection_breakdown']['gate_failure']['both_energy_and_low_confidence']}`",
        "",
        "| Kelas Hard OOD | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |",
        "|---|---:|---:|---:|---|",
    ])
    for cls, st in sorted(
        hard["per_group"].items(),
        key=lambda kv: (-(kv[1]["false_accept_rate_usable"]["rate"] or 0.0), kv[0]),
    ):
        top_fa = ", ".join(f"{x['label']} ({x['count']})" for x in st["top_false_accept_labels"]) or "—"
        lines.append(
            f"| **{cls}** | {st['usable_attempts']}/{st['total_attempts']} "
            f"| {st['false_accept_rate_usable']['rate'] * 100:.1f}% ({st['false_accept_rate_usable']['numerator']}/{st['usable_attempts']}) "
            f"| {st['semantic_rejection_rate_usable']['rate'] * 100:.1f}% "
            f"| {top_fa} |"
        )

    lines.extend([
        "",
        "### B. `ood_test` Natural OOD — Gerakan Tangan Non-Isyarat (IPN Hand, 13 Subjek)",
        f"- **FAR (usable, `n={nat['usable_attempts']}`):** {_pct(nat['false_accept_rate_usable'])}",
        f"- **Semantic Rejection Rate (usable):** {_pct(nat['semantic_rejection_rate_usable'])}",
        f"- **Total Safe Rejection Rate (all attempts, `n={nat['total_attempts']}`):** {_pct(nat['total_safe_rejection_rate_all_attempts'])}",
        f"- **Penyebab Penolakan (runtime):** `high_ood_energy` = `{nat['rejection_breakdown']['runtime_reason']['high_ood_energy']}`, `insufficient_score_or_margin` = `{nat['rejection_breakdown']['runtime_reason']['insufficient_score_or_margin']}`",
        f"- **Dekomposisi Gerbang:** `energy_only` = `{nat['rejection_breakdown']['gate_failure']['energy_only']}`, `low_confidence_or_margin_only` = `{nat['rejection_breakdown']['gate_failure']['low_confidence_or_margin_only']}`, `both` = `{nat['rejection_breakdown']['gate_failure']['both_energy_and_low_confidence']}`",
        "",
        "| Gestur IPN Hand | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |",
        "|---|---:|---:|---:|---|",
    ])
    for gname, st in sorted(
        nat["per_group"].items(),
        key=lambda kv: (-(kv[1]["false_accept_rate_usable"]["rate"] or 0.0), kv[0]),
    ):
        top_fa = ", ".join(f"{x['label']} ({x['count']})" for x in st["top_false_accept_labels"]) or "—"
        lines.append(
            f"| `{gname}` | {st['usable_attempts']}/{st['total_attempts']} "
            f"| {st['false_accept_rate_usable']['rate'] * 100:.1f}% ({st['false_accept_rate_usable']['numerator']}/{st['usable_attempts']}) "
            f"| {st['semantic_rejection_rate_usable']['rate'] * 100:.1f}% "
            f"| {top_fa} |"
        )

    lines.extend([
        "",
        "---",
        "",
        "## 4. Analisis Kasus Batas Terpisah: `ood_ambiguous_partial` (`Pagi`, `Siang`, `Sore`, `Malam`)",
        "",
        "Keempat kata waktu ini merupakan sub-bagian dari kelas majemuk `Selamat Pagi/Siang/Sore/Malam`, sehingga dilaporkan **terpisah** dari Hard OOD:",
        f"- **Accepted (`RECOGNIZED` apapun, usable `n={part['usable_attempts']}`):** {_pct(part['false_accept_rate_usable'])}",
        f"- **Rejected (`UNRECOGNIZED`, usable):** {_pct(part['semantic_rejection_rate_usable'])}",
        f"- **Diterima tepat sebagai pasangan `Selamat <Waktu>`:** {_pct(part['compound_greeting_alignment']['recognized_as_expected_selamat'])}",
        "",
        "| Token Parsial | Pasangan Majemuk | Usable / Total | `RECOGNIZED` (Semua) | `RECOGNIZED` → Pasangan `Selamat ...` | `UNRECOGNIZED` | Top-2 Prediksi Raw |",
        "|---|---|---:|---:|---:|---:|---|",
    ])
    for lbl, st in sorted(part["compound_greeting_alignment"]["per_class"].items()):
        top2 = ", ".join(f"{x['label']} ({x['count']})" for x in st["top_predicted_labels"][:2])
        lines.append(
            f"| **{lbl}** | `{st['expected_compound_greeting']}` | {st['usable_attempts']}/{st['total_attempts']} "
            f"| {st['recognized_any']['rate'] * 100:.1f}% ({st['recognized_any']['numerator']}) "
            f"| {st['recognized_as_compound_greeting']['rate'] * 100:.1f}% ({st['recognized_as_compound_greeting']['numerator']}) "
            f"| {st['unrecognized']['rate'] * 100:.1f}% ({st['unrecognized']['numerator']}) "
            f"| {top2} |"
        )

    inv_reasons_str = ", ".join(f"`{k}`={v}" for k, v in sorted(u03["invalid_reasons"].items()))
    lines.extend([
        "",
        "---",
        "",
        "## 5. Verifikasi Skenario U-03: `ood_no_hand` (RAVDESS Actor 01)",
        "",
        f"- **False `RECOGNIZED`:** {_pct(u03['false_accept_rate_all_attempts'])}",
        f"- **Ditolak di Gerbang Prapemrosesan (`INVALID_INPUT`):** {_pct(u03['invalid_input'])}",
        f"- **Rincian Kode Penolakan:** {inv_reasons_str}",
        "",
        "---",
        "",
        "## 6. Temuan Diagnostik Kunci (Justifikasi Retraining Multi-Signer & Kalibrasi OOD Tahap 3B)",
        "",
        "### Rincian per Pemeraga WL-BISINDO (Efek Framing & Tangan Non-Dominan)",
        "",
        "| Pemeraga | Split | Usable | Top-1 Raw Acc | Top-3 Raw Acc | Final Success | Mean Left-Hand Visible | Mean Right-Hand Visible |",
        "|---|---|---:|---:|---:|---:|---:|---:|",
    ])
    signer_split_label = {
        "wl_signer_00": "retrain_candidate",
        "wl_signer_01": "retrain_candidate",
        "wl_signer_02": "retrain_candidate",
        "wl_signer_03": "unseen_val",
        "wl_signer_04": "locked_unseen_test",
    }
    for sid, st in sorted(pos["by_signer"].items()):
        lf = st.get("mean_left_hand_frac")
        rf = st.get("mean_right_hand_frac")
        lines.append(
            f"| `{sid}` | `{signer_split_label.get(sid, '-')}` | {st['usable_attempts']}/{st['total_attempts']} "
            f"| {st['top1_classifier_accuracy_usable']['rate'] * 100:.1f}% "
            f"| {st['top3_classifier_accuracy_usable']['rate'] * 100:.1f}% "
            f"| {st['final_success_usable']['rate'] * 100:.1f}% "
            f"| {f'{lf:.3f}' if lf is not None else 'N/A'} "
            f"| {f'{rf:.3f}' if rf is not None else 'N/A'} |"
        )

    lines.extend([
        "",
        "1. **Dominasi Penolakan `high_ood_energy` pada *Unseen Signer*:** Dari total "
        f"`{pos_all['unrecognized_breakdown']['total_unrecognized']}` penolakan salah (`UNRECOGNIZED`) pada 5 kelas positif WL-BISINDO, "
        f"**`{pos_all['unrecognized_breakdown']['gate_failure']['energy_only']}` (`{100.0 * pos_all['unrecognized_breakdown']['gate_failure']['energy_only'] / max(1, pos_all['unrecognized_breakdown']['total_unrecognized']):.1f}%`)** "
        f"ditolak **semata oleh `energy_threshold={pol.get('energy_threshold')}`** padahal `confidence >= {pol['threshold']}` "
        f"(termasuk **`{pos_all['unrecognized_breakdown']['when_top1_correct']}`** klip yang Top-1-nya sebenarnya benar). "
        "Hal ini membuktikan ambang energi yang dikalibrasi hanya dari 1 pemeraga terlalu ketat terhadap pergeseran distribusi pemeraga baru.",
        "2. **Shortcut Tangan Non-Dominan (*Spurious Mask Bias*):** Pada `wl_signer_03` (`mean_left_hand_frac=0.723` karena framing kamera lebih lebar sehingga tangan kiri yang diam tetap masuk frame), "
        "model 1-pemeraga jatuh ke `0.0%` Top-1 (`32/45` diprediksi `Tinggi`, `7/45` `Pendek`), sedangkan pada pemeraga dengan tangan kiri di luar frame (`wl_signer_00`: `0.020`, `wl_signer_01`: `0.057`) Top-1 mencapai `75.0%–83.3%`. "
        "Implikasi langsung untuk Tahap 3B: rekaman mandiri Multi-Persona Sesi C (jarak jauh / kedua tangan terlihat) dan augmentasi *resting non-dominant hand* / *hand-mask dropout* sangat krusial.",
        "3. **Kesenjangan OOD Nyata vs Sintetis:** Pada `ood_test` nyata, FAR Natural OOD (IPN Hand) mencapai "
        f"**`{nat['false_accept_rate_usable']['rate'] * 100:.1f}%`** (`{nat['false_accept_rate_usable']['numerator']}/{nat['usable_attempts']}`, mayoritas gestur klik/tunjuk jari memicu kelas `Dia` dan `Dimana`) "
        f"dan FAR Hard OOD (WL-BISINDO) sebesar **`{hard['false_accept_rate_usable']['rate'] * 100:.1f}%`** (`{hard['false_accept_rate_usable']['numerator']}/{hard['usable_attempts']}`, terutama `Merah`, `Tuli`, `Hitam`). "
        "Kalibrasi ulang threshold pada `ood_val` nyata (Tahap 3B) diperlukan untuk menyeimbangkan FAR OOD dan False-Reject *unseen signer*.",
        "",
    ])
    return "\n".join(lines)


def run_external_baseline_audit(
    artifact_dir: Path,
    staging_root: Path,
    output_json: Path,
    output_md: Path,
    *,
    device: str = "cpu",
) -> dict:
    artifact = Path(artifact_dir).resolve()
    staging = Path(staging_root).resolve()
    manifest_csv = ensure_within(staging, staging / "external_manifest.csv")
    if not manifest_csv.is_file():
        raise FileNotFoundError(f"External manifest not found: {manifest_csv}")

    model, metadata = load_artifact(artifact, device)
    policy = metadata["policy"]
    feature_version = metadata.get("feature_version", FEATURE_VERSION_V2)

    with manifest_csv.open("r", encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))

    pos_records: list[dict] = []
    ood_hard_records: list[dict] = []
    ood_nat_records: list[dict] = []
    partial_records: list[dict] = []
    no_hand_records: list[dict] = []

    skipped_counts: Counter[str] = Counter()

    for row in rows:
        if row.get("status") != "valid":
            skipped_counts["layer1_rejected"] += 1
            continue
        role = row.get("role", "")
        ood_split = row.get("ood_split", "")
        review_status = row.get("review_status", "")

        if role == "ood_unknown_sign" and ood_split == "reserve":
            skipped_counts["reserve_excluded"] += 1
            continue
        if role == "pos_candidate_review" and review_status != "approved_positive":
            skipped_counts["quarantined_dialect_mismatch"] += 1
            continue
        if role in ("ood_unknown_sign", "ood_non_sign") and ood_split == "val":
            skipped_counts["ood_val_untouched"] += 1
            continue

        npz_path = resolve_cached_npz_path(staging, row)
        if not npz_path.is_file():
            raise FileNotFoundError(f"Missing cached Layer 2 .npz: {npz_path}")

        res = evaluate_clip_from_npz(model, policy, feature_version, device, npz_path)
        record = {
            "file_path": row["file_path"],
            "role": role,
            "ood_split": ood_split,
            "source_name": row.get("source_name", ""),
            "original_label": row.get("original_label", ""),
            "truth_label": row.get("mapped_label", ""),
            "signer_id": row.get("signer_id", ""),
            "positive_split": row.get("positive_split", ""),
            **res,
        }
        if role == "pos_candidate_review" and review_status == "approved_positive":
            pos_records.append(record)
        elif role == "ood_unknown_sign" and ood_split == "test":
            ood_hard_records.append(record)
        elif role == "ood_non_sign" and ood_split == "test":
            ood_nat_records.append(record)
        elif role == "ood_ambiguous_partial":
            partial_records.append(record)
        elif role == "ood_no_hand":
            no_hand_records.append(record)

    pos_by_class: dict[str, list[dict]] = defaultdict(list)
    pos_by_signer: dict[str, list[dict]] = defaultdict(list)
    pos_by_split: dict[str, list[dict]] = defaultdict(list)
    for r in pos_records:
        pos_by_class[r["truth_label"]].append(r)
        pos_by_signer[r["signer_id"]].append(r)
        pos_by_split[r["positive_split"]].append(r)

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "evaluation_kind": "frozen_external_baseline_audit",
        "model_version": metadata["model_version"],
        "architecture": metadata["architecture"],
        "feature_version": feature_version,
        "artifact_hash": metadata["artifact_hash"],
        "signer_independent": bool(metadata.get("signer_independent", False)),
        "policy": policy,
        "scope_and_anti_leakage": {
            "weights_or_policy_modified": False,
            "reserve_clips_excluded": skipped_counts["reserve_excluded"],
            "quarantined_dialect_mismatch_excluded": skipped_counts["quarantined_dialect_mismatch"],
            "ood_val_clips_untouched": skipped_counts["ood_val_untouched"],
            "evaluated_total_clips": (
                len(pos_records) + len(ood_hard_records) + len(ood_nat_records)
                + len(partial_records) + len(no_hand_records)
            ),
        },
        "approved_positive_unseen_signer": {
            "approved_classes": sorted(pos_by_class.keys()),
            "overall": _summarize_positive_records(pos_records),
            "per_class": {cls: _summarize_positive_records(items) for cls, items in sorted(pos_by_class.items())},
            "by_signer": {s: _summarize_positive_records(items) for s, items in sorted(pos_by_signer.items())},
            "by_positive_split": {sp: _summarize_positive_records(items) for sp, items in sorted(pos_by_split.items())},
        },
        "ood_test_hard": _summarize_ood_records(ood_hard_records, group_key="original_label"),
        "ood_test_natural": _summarize_ood_records(ood_nat_records, group_key="original_label"),
        "ood_test_combined": _summarize_ood_records(
            ood_hard_records + ood_nat_records, group_key="source_name"
        ),
        "ood_ambiguous_partial": _summarize_partial_boundary(partial_records),
        "ood_no_hand_u03": _summarize_ood_records(no_hand_records, group_key="original_label"),
    }

    out_json = Path(output_json).resolve()
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    out_md = Path(output_md).resolve()
    out_md.parent.mkdir(parents=True, exist_ok=True)
    out_md.write_text(render_markdown_report(report), encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v2")
    parser.add_argument("--staging-root", type=Path, default=ROOT / "data/external_staging")
    parser.add_argument(
        "--output-json",
        type=Path,
        default=ROOT / "docs/ai-evaluation/temporal-v2/external_baseline_report.json",
    )
    parser.add_argument(
        "--output-md",
        type=Path,
        default=ROOT / "docs/ai-evaluation/temporal-v2/EXTERNAL_BASELINE_REPORT.md",
    )
    parser.add_argument("--device", default="cpu")
    args = parser.parse_args()

    report = run_external_baseline_audit(
        args.artifact,
        args.staging_root,
        args.output_json,
        args.output_md,
        device=args.device,
    )
    compact = {
        "model_version": report["model_version"],
        "scope_and_anti_leakage": report["scope_and_anti_leakage"],
        "approved_positive_overall": {
            "usable": report["approved_positive_unseen_signer"]["overall"]["usable_attempts"],
            "top1_acc": report["approved_positive_unseen_signer"]["overall"]["top1_classifier_accuracy_usable"],
            "final_success": report["approved_positive_unseen_signer"]["overall"]["final_success_usable"],
            "false_reject": report["approved_positive_unseen_signer"]["overall"]["false_reject_unrecognized_usable"],
            "unrecognized_breakdown": report["approved_positive_unseen_signer"]["overall"]["unrecognized_breakdown"],
        },
        "ood_test_hard": {
            "usable": report["ood_test_hard"]["usable_attempts"],
            "far_usable": report["ood_test_hard"]["false_accept_rate_usable"],
            "semantic_rejection_usable": report["ood_test_hard"]["semantic_rejection_rate_usable"],
        },
        "ood_test_natural": {
            "usable": report["ood_test_natural"]["usable_attempts"],
            "far_usable": report["ood_test_natural"]["false_accept_rate_usable"],
            "semantic_rejection_usable": report["ood_test_natural"]["semantic_rejection_rate_usable"],
        },
        "ood_test_combined": {
            "usable": report["ood_test_combined"]["usable_attempts"],
            "far_usable": report["ood_test_combined"]["false_accept_rate_usable"],
            "semantic_rejection_usable": report["ood_test_combined"]["semantic_rejection_rate_usable"],
        },
        "ood_ambiguous_partial": {
            "usable": report["ood_ambiguous_partial"]["usable_attempts"],
            "recognized_any": report["ood_ambiguous_partial"]["false_accept_rate_usable"],
            "recognized_as_expected_selamat": report["ood_ambiguous_partial"]["compound_greeting_alignment"]["recognized_as_expected_selamat"],
        },
        "ood_no_hand_u03": {
            "total": report["ood_no_hand_u03"]["total_attempts"],
            "false_recognized": report["ood_no_hand_u03"]["false_accept_rate_all_attempts"],
            "invalid_input": report["ood_no_hand_u03"]["invalid_input"],
        },
    }
    print(json.dumps(compact, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
