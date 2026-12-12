"""Unit tests for external dataset staging, security checks, and 2-layer validation."""
from __future__ import annotations

import csv
import json
from pathlib import Path
import tarfile
import zipfile

import cv2
import numpy as np
import pytest

import sys
SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import validate_external_dataset as ved


def _make_video(path: Path, *, width: int = 320, height: int = 240, fps: float = 20.0,
                num_frames: int = 30, seed: int = 1) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, fps, (width, height))
    assert writer.isOpened()
    rng = np.random.default_rng(seed)
    base_frame = rng.integers(0, 255, size=(height, width, 3), dtype=np.uint8)
    for i in range(num_frames):
        frame = base_frame.copy()
        frame[0:10, 0:10] = (i * 7) % 255
        writer.write(frame)
    writer.release()
    return path


def test_parse_wl_bisindo_filename_and_classification():
    # Canonical Kaggle WL-BISINDO naming: signer0_label15_sample10.mp4
    s0, g0 = ved.parse_wl_bisindo_filename(Path("wl/signer0_label15_sample10.mp4"))
    assert s0 == "wl_signer_00"
    assert g0 == "Di mana"

    signer, gloss = ved.parse_wl_bisindo_filename(Path("WL/1_15_04.mp4"))
    assert signer == "wl_signer_01"
    assert gloss == "Di mana"

    role, split, mapped = ved.classify_wl_bisindo_clip(
        gloss, signer, frozenset({"wl_signer_01"}), frozenset({"wl_signer_02"})
    )
    assert (role, split, mapped) == ("pos_candidate_review", "", "Dimana")

    # Partial overlap must go to ood_ambiguous_partial
    role_p, split_p, mapped_p = ved.classify_wl_bisindo_clip(
        "Pagi", "wl_signer_01", frozenset({"wl_signer_01"}), frozenset({"wl_signer_02"})
    )
    assert (role_p, split_p, mapped_p) == ("ood_ambiguous_partial", "ambiguous", "")

    # Double-disjoint Hard OOD: val class + val signer -> val; test class + test signer -> test; mixed -> reserve
    assert ved.classify_wl_bisindo_clip(
        "Cari", "wl_signer_01", frozenset({"wl_signer_01"}), frozenset({"wl_signer_02"})
    ) == ("ood_unknown_sign", "val", "")
    assert ved.classify_wl_bisindo_clip(
        "Rumah", "wl_signer_02", frozenset({"wl_signer_01"}), frozenset({"wl_signer_02"})
    ) == ("ood_unknown_sign", "test", "")
    assert ved.classify_wl_bisindo_clip(
        "Cari", "wl_signer_02", frozenset({"wl_signer_01"}), frozenset({"wl_signer_02"})
    ) == ("ood_unknown_sign", "reserve", "")


def test_safe_extract_zip_blocks_traversal(tmp_path: Path):
    evil_zip = tmp_path / "evil.zip"
    with zipfile.ZipFile(evil_zip, "w") as zf:
        zf.writestr("../escape.mp4", b"bad")
    with pytest.raises(ValueError, match="Unsafe ZIP member path"):
        ved.safe_extract_zip(evil_zip, tmp_path / "out")


def test_safe_extract_tar_blocks_symlink(tmp_path: Path):
    evil_tar = tmp_path / "evil.tar"
    with tarfile.open(evil_tar, "w") as tf:
        info = tarfile.TarInfo("link.mp4")
        info.type = tarfile.SYMTYPE
        info.linkname = "/etc/passwd"
        tf.addfile(info)
    with pytest.raises(ValueError, match="Unsafe special file"):
        ved.safe_extract_tar(evil_tar, tmp_path / "out")


def test_sanitize_csv_cell_neutralizes_formulas():
    assert ved.sanitize_csv_cell("=CMD|'/C calc'!A0").startswith("'")
    assert ved.sanitize_csv_cell("+SUM(A1:A2)").startswith("'")
    assert ved.sanitize_csv_cell("@evil").startswith("'")
    assert ved.sanitize_csv_cell("Terima Kasih") == "Terima Kasih"
    assert ved.sanitize_csv_cell(True) == "true"


def test_blacklist_and_layer1_validation_rules(tmp_path: Path):
    # Create baseline manifest with one existing hash
    existing_vid = _make_video(tmp_path / "baseline.mp4", seed=42)
    existing_hash = ved.sha256_file(existing_vid)
    baseline_manifest = tmp_path / "baseline_manifest.json"
    baseline_manifest.write_text(json.dumps({"rows": [{"sha256": existing_hash}]}))

    staging = tmp_path / "staging"
    # 1. Valid pos clip
    _make_video(staging / "pos_candidate_review/Apa/good.mp4", width=400, height=300, fps=20.0, num_frames=30, seed=1)
    # 2. Low resolution clip (< 320x240)
    _make_video(staging / "ood_unknown_sign/val/wl_bisindo__Cari/lowres.mp4", width=160, height=120, fps=20.0, num_frames=30, seed=2)
    # 3. Too short clip (< 0.8s)
    _make_video(staging / "ood_unknown_sign/test/wl_bisindo__Rumah/short.mp4", width=320, height=240, fps=20.0, num_frames=8, seed=3)
    # 4. Blacklisted ood_non_sign label ("Minum" / "B0A")
    _make_video(staging / "ood_non_sign/val/ipn_hand__B0A/point.mp4", width=640, height=480, fps=30.0, num_frames=60, seed=4)
    # 5. Exact duplicate of baseline
    dup_dst = staging / "ood_unknown_sign/test/wl_bisindo__Motor/dup.mp4"
    dup_dst.parent.mkdir(parents=True, exist_ok=True)
    dup_dst.write_bytes(existing_vid.read_bytes())
    # 6. Valid val & test OOD clips with disjoint signers/labels
    _make_video(staging / "ood_unknown_sign/val/wl_bisindo__Cari/ok_val.mp4", width=320, height=240, fps=20.0, num_frames=30, seed=5)
    _make_video(staging / "ood_unknown_sign/test/wl_bisindo__Rumah/ok_test.mp4", width=320, height=240, fps=20.0, num_frames=30, seed=6)

    ved.save_metadata_registry(staging, "test_meta", {
        "pos_candidate_review/Apa/good.mp4": {
            "role": "pos_candidate_review", "ood_split": "", "source_name": "wl_bisindo",
            "source_url": "https://example.test", "license": "CC BY-NC 4.0",
            "original_label": "Apa", "mapped_label": "Apa",
            "signer_id": "wl_signer_01", "session_id": "wl_s1",
        },
        "ood_unknown_sign/val/wl_bisindo__Cari/ok_val.mp4": {
            "role": "ood_unknown_sign", "ood_split": "val", "source_name": "wl_bisindo",
            "source_url": "https://example.test", "license": "CC BY-NC 4.0",
            "original_label": "Cari", "mapped_label": "",
            "signer_id": "wl_signer_01", "session_id": "wl_s1",
        },
        "ood_unknown_sign/test/wl_bisindo__Rumah/ok_test.mp4": {
            "role": "ood_unknown_sign", "ood_split": "test", "source_name": "wl_bisindo",
            "source_url": "https://example.test", "license": "CC BY-NC 4.0",
            "original_label": "Rumah", "mapped_label": "",
            "signer_id": "wl_signer_02", "session_id": "wl_s2",
        },
    })

    summary = ved.run_validation(
        staging,
        baseline_manifests=[baseline_manifest],
        run_layer2=False,
    )
    assert summary["layer1_valid"] == 3
    assert summary["layer1_rejected"] == 4
    assert summary["ood_disjoint_audit"]["passed"] is True

    # Check manifest columns (18 columns including session_id)
    manifest_csv = staging / "external_manifest.csv"
    assert manifest_csv.exists()
    with manifest_csv.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        assert tuple(reader.fieldnames or ()) == ved.MANIFEST_COLUMNS
        rows = list(reader)
    assert len(rows) == 7
    statuses = {Path(r["file_path"]).name: r["status"] for r in rows}
    assert statuses["good.mp4"] == "valid"
    assert statuses["lowres.mp4"] == "rejected:resolution_too_low"
    assert statuses["short.mp4"] == "rejected:duration_too_short"
    assert statuses["point.mp4"] == "rejected:blacklisted_ood_collision"
    assert statuses["dup.mp4"] == "rejected:duplicate_of_baseline"


def test_ood_disjoint_audit_catches_signer_and_label_leakage():
    rows = [
        {"status": "valid", "ood_split": "val", "role": "ood_unknown_sign",
         "sha256": "aaa", "signer_id": "s1", "original_label": "Cari"},
        {"status": "valid", "ood_split": "test", "role": "ood_unknown_sign",
         "sha256": "bbb", "signer_id": "s1", "original_label": "Cari"},
    ]
    audit = ved.audit_ood_disjointness(rows)
    assert audit["passed"] is False
    assert audit["signer_id_overlap"] == ["s1"]
    assert audit["ood_unknown_sign_label_overlap"] == ["cari"]


def test_stage_ipn_hand_blacklists_pointing_and_splits_by_subject(tmp_path: Path):
    videos_dir = tmp_path / "ipn_videos"
    # Two distinct subjects under same scene prefix 1CM42
    _make_video(videos_dir / "1CM42_11_R__205.avi", width=640, height=480, fps=30.0, num_frames=180, seed=10)
    _make_video(videos_dir / "1CM42_12_R__157.avi", width=640, height=480, fps=30.0, num_frames=180, seed=11)

    annot = tmp_path / "Annot_List.txt"
    annot.write_text(
        "video,label,id,t_start,t_end,frames\n"
        "1CM42_11_R_#205,B0A,2,1,60,60\n"
        "1CM42_11_R_#205,D0X,1,61,120,60\n"
        "1CM42_11_R_#205,G03,6,121,170,50\n"
        "1CM42_12_R_#157,B0B,3,1,60,60\n"
        "1CM42_12_R_#157,D0X,1,61,120,60\n"
        "1CM42_12_R_#157,G07,10,121,170,50\n",
        encoding="utf-8",
    )

    staging = tmp_path / "staging"
    res = ved.stage_ipn_hand(videos_dir, annot, staging, max_clips_total=20)
    assert res["total_staged"] == 4
    assert res["val_subjects"] == ["1CM42_11"]
    assert res["test_subjects"] == ["1CM42_12"]
    assert all("B0A" not in k and "B0B" not in k for k in res["counts"])


def test_apply_manual_review_records_decisions_and_locks_reserve(tmp_path: Path):
    staging = tmp_path / "staging"
    rows = [
        {
            "file_path": "pos_candidate_review/Belajar/s4.mp4",
            "role": "pos_candidate_review", "ood_split": "", "source_name": "wl_bisindo",
            "source_url": "https://example.test", "license": "CC BY-NC 4.0",
            "original_label": "Belajar", "mapped_label": "Belajar",
            "signer_id": "wl_signer_04", "session_id": "wl_s4",
            "duration_sec": "2.0", "fps": "30.0", "width": "1920", "height": "1080",
            "sha256": "a" * 64, "status": "valid", "preprocess_usable": "true", "preprocess_reason": "ok",
        },
        {
            "file_path": "pos_candidate_review/Apa/s1.mp4",
            "role": "pos_candidate_review", "ood_split": "", "source_name": "wl_bisindo",
            "source_url": "https://example.test", "license": "CC BY-NC 4.0",
            "original_label": "Apa", "mapped_label": "Apa",
            "signer_id": "wl_signer_01", "session_id": "wl_s1",
            "duration_sec": "2.0", "fps": "30.0", "width": "1920", "height": "1080",
            "sha256": "b" * 64, "status": "valid", "preprocess_usable": "true", "preprocess_reason": "ok",
        },
        {
            "file_path": "ood_unknown_sign/reserve/wl_bisindo__Air/s0.mp4",
            "role": "ood_unknown_sign", "ood_split": "reserve", "source_name": "wl_bisindo",
            "source_url": "https://example.test", "license": "CC BY-NC 4.0",
            "original_label": "Air", "mapped_label": "",
            "signer_id": "wl_signer_00", "session_id": "wl_s0",
            "duration_sec": "2.0", "fps": "30.0", "width": "1920", "height": "1080",
            "sha256": "c" * 64, "status": "valid", "preprocess_usable": "true", "preprocess_reason": "ok",
        },
        {
            "file_path": "ood_unknown_sign/test/wl_bisindo__Air/s2.mp4",
            "role": "ood_unknown_sign", "ood_split": "test", "source_name": "wl_bisindo",
            "source_url": "https://example.test", "license": "CC BY-NC 4.0",
            "original_label": "Air", "mapped_label": "",
            "signer_id": "wl_signer_02", "session_id": "wl_s2",
            "duration_sec": "2.0", "fps": "30.0", "width": "1920", "height": "1080",
            "sha256": "d" * 64, "status": "valid", "preprocess_usable": "true", "preprocess_reason": "ok",
        },
    ]
    ved.write_external_manifest(staging / "external_manifest.csv", rows)
    decisions_path = staging / "_meta/review_decisions.json"
    decisions_path.parent.mkdir(parents=True, exist_ok=True)
    decisions_path.write_text(json.dumps({
        "approved_positive": {"Belajar": "Identical sign"},
        "rejected_dialect_mismatch": {"Apa": "Different dialect"},
        "confirmed_hard_ood_notes": {"Air": "Distinct from Minum"},
        "positive_signer_splits": {"wl_signer_04": "locked_unseen_test"},
    }), encoding="utf-8")

    summary = ved.apply_manual_review(staging, decisions_path)
    assert summary["quarantined_files_deleted"] == 0
    assert summary["review_status_counts"]["approved_positive"] == 1
    assert summary["review_status_counts"]["rejected_dialect_mismatch"] == 1
    assert summary["review_status_counts"]["isolated_reserve_do_not_use"] == 1
    assert summary["review_status_counts"]["confirmed_hard_ood"] == 1

    with (staging / "external_manifest.csv").open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        assert tuple(reader.fieldnames or ()) == ved.REVIEW_MANIFEST_COLUMNS
        by_path = {r["file_path"]: r for r in reader}
    assert by_path["pos_candidate_review/Belajar/s4.mp4"]["positive_split"] == "locked_unseen_test"
    assert by_path["pos_candidate_review/Apa/s1.mp4"]["positive_split"] == "quarantined"
    assert by_path["ood_unknown_sign/reserve/wl_bisindo__Air/s0.mp4"]["review_status"] == "isolated_reserve_do_not_use"
    assert by_path["ood_unknown_sign/test/wl_bisindo__Air/s2.mp4"]["review_note"] == "Distinct from Minum"


def test_classify_rejection_gate_distinguishes_energy_and_confidence():
    import eval_external_baseline as eeb

    policy = {"threshold": 0.5, "margin": 0.0, "energy_threshold": -4.7915}
    assert eeb.classify_rejection_gate(recognized=True, confidence=0.9, margin=0.8, energy=-5.5, policy=policy) is None
    assert eeb.classify_rejection_gate(recognized=False, confidence=0.85, margin=0.7, energy=-3.5, policy=policy) == "energy_only"
    assert eeb.classify_rejection_gate(recognized=False, confidence=0.4, margin=0.1, energy=-5.2, policy=policy) == "low_confidence_or_margin_only"
    assert eeb.classify_rejection_gate(recognized=False, confidence=0.4, margin=0.1, energy=-3.1, policy=policy) == "both_energy_and_low_confidence"


