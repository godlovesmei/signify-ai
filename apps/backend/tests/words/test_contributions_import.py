"""Security, handedness, orientation, and multi-signer manifest tests for Bunga export import."""
import io
import json
import zipfile

import numpy as np
import pytest

from app.words.artifacts import file_hash
from app.words.contract import FEATURE_COUNT_V2, FEATURE_VERSION_V2, LABELS
from app.words.features import InvalidSequence, preprocess
from training.words.contributions_import import (
    _discover_export_sources,
    check_unmirrored_orientation,
    import_export_zips,
    prepare_multisigner_dataset,
    read_dir_member_bounded,
    read_zip_member_bounded,
    trim_boundary_hand_bursts,
    validate_zip_member_path,
)
from training.words.extraction import disambiguate_hand_slot
from training.words.training import evaluate_multisigner_test, load_multisigner_manifest


@pytest.mark.parametrize(
    "bad_path",
    [
        "",
        "../secret.txt",
        "samples/../../etc/passwd",
        "/abs/path.jpg",
        "samples\\win\\frame.jpg",
        "samples/bad\x00name.jpg",
    ],
)
def test_validate_zip_member_path_rejects_traversal_and_unsafe_paths(bad_path):
    with pytest.raises(ValueError):
        validate_zip_member_path(bad_path)


def test_read_zip_member_bounded_enforces_size_limit():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("samples/apa/1/frames.json", b"x" * 2048)
    buf.seek(0)
    with zipfile.ZipFile(buf, "r") as zf:
        with pytest.raises(ValueError, match="byte limit"):
            read_zip_member_bounded(zf, "samples/apa/1/frames.json", max_bytes=512)


def test_check_unmirrored_orientation_flags_mirrored_shoulders():
    # Unmirrored front-facing: left_shoulder(43).x = 0.64 > right_shoulder(44).x = 0.39
    lm = np.zeros((10, 49, 2), dtype=np.float32)
    mk = np.zeros((10, 49), dtype=np.uint8)
    lm[:, 43] = [0.64, 0.47]
    lm[:, 44] = [0.39, 0.47]
    mk[:, 43] = 1
    mk[:, 44] = 1
    ok = check_unmirrored_orientation(lm, mk)
    assert ok["checked"] is True and ok["likely_mirrored"] is False

    # Mirrored: left_shoulder(43).x < right_shoulder(44).x
    lm_mirrored = lm.copy()
    lm_mirrored[:, 43, 0] = 0.36
    lm_mirrored[:, 44, 0] = 0.61
    bad = check_unmirrored_orientation(lm_mirrored, mk)
    assert bad["checked"] is True and bad["likely_mirrored"] is True


def test_disambiguate_hand_slot_fixes_flicker_and_respects_crossed_wrists():
    pose_xy = np.zeros((49, 2), dtype=np.float32)
    pose_mask = np.zeros((49,), dtype=np.uint8)
    pose_xy[47] = [0.72, 0.78]  # pose left wrist (viewer right)
    pose_xy[48] = [0.32, 0.45]  # pose right wrist (viewer left)
    pose_mask[47] = 1
    pose_mask[48] = 1

    # Hand sitting on pose right wrist but mislabeled as Left (0) -> corrected to Right (1)
    assert disambiguate_hand_slot(0, 0.33, 0.46, pose_xy, pose_mask, 1) == 1
    # Genuine left hand sitting on pose left wrist -> stays Left (0)
    assert disambiguate_hand_slot(0, 0.71, 0.77, pose_xy, pose_mask, 2) == 0

    # When wrists are close/crossed (< 0.08), never override MediaPipe
    pose_xy[47] = [0.50, 0.50]
    pose_xy[48] = [0.52, 0.51]
    assert disambiguate_hand_slot(0, 0.51, 0.51, pose_xy, pose_mask, 1) == 0


def test_prepare_multisigner_cross_signer_holds_out_signer_without_leakage(tmp_path):
    base_work = tmp_path / "base_v2"
    (base_work / "features").mkdir(parents=True)
    spec_hash = "77a0dd5e7fae81050e9720b5dfa5fa4eec5ffd8fcbd086453550c6e476a36538"

    base_rows = []
    ext_rows = []
    for idx, label in enumerate(LABELS):
        for split in ("train", "validation", "test"):
            cid = f"k_{idx}_{split}"
            npz_path = base_work / "features" / f"{cid}.npz"
            np.savez_compressed(npz_path, features=np.zeros((16, FEATURE_COUNT_V2), dtype=np.float32))
            sha = file_hash(npz_path)
            base_rows.append({
                "id": cid,
                "label": label,
                "class_index": idx,
                "included": True,
                "split": split,
                "inner_split": "fit" if split == "train" else None,
            })
            ext_rows.append({"id": cid, "usable": True, "cache_sha256": sha})

    (base_work / "manifest.json").write_text(json.dumps({
        "feature_version": FEATURE_VERSION_V2,
        "preprocess_hash": spec_hash,
        "labels": list(LABELS),
        "rows": base_rows,
    }))
    (base_work / "extraction.json").write_text(json.dumps({
        "extractor": {"runtime": "mediapipe-tasks-python"},
        "rows": ext_rows,
    }))

    contrib_dir = tmp_path / "contrib"
    (contrib_dir / "features").mkdir(parents=True)
    contrib_rows = []
    for signer in ("contrib:meiske", "contrib:bunga"):
        for idx in range(3):
            cid = f"{signer.split(':')[1]}_{idx}"
            npz_path = contrib_dir / "features" / f"{cid}.npz"
            np.savez_compressed(npz_path, features=np.zeros((16, FEATURE_COUNT_V2), dtype=np.float32))
            contrib_rows.append({
                "id": cid,
                "signer_id": signer,
                "label": LABELS[idx],
                "class_index": idx,
                "usable": True,
                "npz_path": str(npz_path),
                "cache_sha256": file_hash(npz_path),
            })
    # Add 1 unusable holdout clip + 1 unusable non-holdout clip to verify holdout_excluded tracking.
    contrib_rows.append({
        "id": "bunga_bad_0",
        "signer_id": "contrib:bunga",
        "label": LABELS[0],
        "class_index": 0,
        "usable": False,
        "reason": "insufficient_observation",
        "multi_segment_detected": True,
    })
    contrib_rows.append({
        "id": "meiske_bad_0",
        "signer_id": "contrib:meiske",
        "label": LABELS[0],
        "class_index": 0,
        "usable": False,
        "reason": "missing_frames",
        "multi_segment_detected": True,
    })
    report_path = contrib_dir / "contributions_extraction.json"
    report_path.write_text(json.dumps({
        "feature_version": FEATURE_VERSION_V2,
        "preprocess_hash": spec_hash,
        "rows": contrib_rows,
    }))

    out_work = tmp_path / "v3_cross"
    manifest = prepare_multisigner_dataset(
        base_work,
        out_work,
        contributions_report=report_path,
        external_staging=None,
        mode="cross_signer",
        holdout_signer="contrib:bunga",
    )
    reloaded = load_multisigner_manifest(out_work)
    assert reloaded["manifest_hash"] == manifest["manifest_hash"]
    test_signers = {s["signer_id"] for s in reloaded["samples"] if s["split"] == "test"}
    train_signers = {s["signer_id"] for s in reloaded["samples"] if s["split"] == "train"}
    assert test_signers == {"contrib:bunga"}
    assert "contrib:bunga" not in train_signers
    assert "contrib:meiske" in train_signers
    assert "kaggle_s0" in train_signers
    # Verify Kaggle 'test' clips entered split='train' with inner_split='fit' consistently.
    kaggle_train = [s for s in reloaded["samples"] if s["signer_id"] == "kaggle_s0" and s["split"] == "train"]
    assert len(kaggle_train) == 2 * len(LABELS)
    assert all(s["inner_split"] == "fit" for s in kaggle_train)
    # Verify holdout unusable clips are tracked transparently without entering usable samples.
    assert reloaded["holdout_unusable_count"] == 1
    assert len(reloaded["holdout_excluded"]) == 1
    assert reloaded["holdout_excluded"][0]["id"] == "contrib:bunga_bad_0"
    assert reloaded["holdout_excluded"][0]["reason"] == "insufficient_observation"
    assert all(s["id"] != "contrib:bunga_bad_0" for s in reloaded["samples"])


def _make_synthetic_clip(n_frames: int, hand_ranges: list[tuple[int, int]], fps: float = 15.0):
    """Build valid unmirrored xy49 landmarks with observed shoulders everywhere and hands on ranges."""
    lm = np.zeros((n_frames, 49, 2), dtype=np.float32)
    mk = np.zeros((n_frames, 49), dtype=np.uint8)
    times = np.arange(n_frames, dtype=np.float64) * (1000.0 / fps)

    # Shoulders & nose observed across the clip (unmirrored: L.x=0.62 > R.x=0.38)
    lm[:, 42] = [0.50, 0.30]
    lm[:, 43] = [0.62, 0.48]
    lm[:, 44] = [0.38, 0.48]
    mk[:, 42:45] = 1

    # Right hand (slots 21..41) visible on requested frame ranges [start, end)
    for start, end in hand_ranges:
        for t in range(start, end):
            for p in range(21, 42):
                lm[t, p] = [0.40 + 0.002 * (p - 21), 0.55 - 0.002 * (p - 21)]
            mk[t, 21:42] = 1
    return lm, mk, times


def test_trim_boundary_hand_bursts_leaves_normal_single_segment_unchanged():
    lm, mk, times = _make_synthetic_clip(90, [(20, 75)])
    out_lm, out_mk, out_times, report = trim_boundary_hand_bursts(lm, mk, times)
    assert report["applied"] is False
    assert report["segments_before"] == 1
    assert report["segments_after"] == 1
    assert report["trimmed_leading_bursts"] == 0
    assert report["trimmed_trailing_bursts"] == 0
    assert report["multi_segment_detected"] is False
    assert len(out_times) == len(times)
    transformed = preprocess(out_lm, out_mk, out_times, 720, 1280, feature_version=FEATURE_VERSION_V2)
    assert transformed.quality["hand_fraction"] == 1.0


def test_trim_boundary_hand_bursts_strips_leading_and_trailing_taps_10_34_19_pattern():
    # Mirrors pilot clip 66591dd5 (~6.87s at 15fps = 103 frames):
    # leading 10f tap (0..600ms), interior 34f main gesture (2133..4333ms), trailing 19f stop-tap (5600..6800ms)
    lm, mk, times = _make_synthetic_clip(103, [(0, 10), (32, 66), (84, 103)])
    # Without boundary trimming, raw preprocess() must still reject due to large idle gaps
    with pytest.raises(InvalidSequence):
        preprocess(lm, mk, times, 720, 1280, feature_version=FEATURE_VERSION_V2)

    out_lm, out_mk, out_times, report = trim_boundary_hand_bursts(lm, mk, times)
    assert report["applied"] is True
    assert report["segments_before"] == 3
    assert report["segments_after"] == 1
    assert report["trimmed_leading_bursts"] == 1
    assert report["trimmed_trailing_bursts"] == 1
    assert report["multi_segment_detected"] is False
    assert report["kept_frames"] == 34

    transformed = preprocess(out_lm, out_mk, out_times, 720, 1280, feature_version=FEATURE_VERSION_V2)
    assert transformed.quality["hand_fraction"] == 1.0
    assert transformed.quality["source_frames"] == 34


def test_trim_boundary_hand_bursts_strips_multiple_leading_stray_taps():
    # Mirrors pilot clip 0a9cfefc: 3f tap (0..133ms) + 9f tap (733..1267ms) + 61f main sign (1867..5867ms)
    lm, mk, times = _make_synthetic_clip(103, [(0, 3), (11, 20), (28, 89)])
    out_lm, out_mk, out_times, report = trim_boundary_hand_bursts(lm, mk, times)
    assert report["applied"] is True
    assert report["segments_before"] == 3
    assert report["segments_after"] == 1
    assert report["trimmed_leading_bursts"] == 2
    assert report["trimmed_trailing_bursts"] == 0
    assert report["multi_segment_detected"] is False
    transformed = preprocess(out_lm, out_mk, out_times, 720, 1280, feature_version=FEATURE_VERSION_V2)
    assert transformed.quality["hand_fraction"] == 1.0


def test_trim_boundary_hand_bursts_flags_ambiguous_multi_segment_repetition_without_splitting():
    # Mirrors 2x repetition clips (e.g. e769ac8a: 19f at 2067..3267ms + 18f at 5600..6733ms)
    # Second segment ends near clip end, but is ~95% as long as first (> 0.65 dominance ratio), so MUST NOT be trimmed.
    lm, mk, times = _make_synthetic_clip(103, [(31, 50), (84, 102)])
    out_lm, out_mk, out_times, report = trim_boundary_hand_bursts(lm, mk, times)
    assert report["applied"] is False
    assert report["segments_before"] == 2
    assert report["segments_after"] == 2
    assert report["trimmed_leading_bursts"] == 0
    assert report["trimmed_trailing_bursts"] == 0
    assert report["multi_segment_detected"] is True
    with pytest.raises(InvalidSequence):
        preprocess(out_lm, out_mk, out_times, 720, 1280, feature_version=FEATURE_VERSION_V2)

    # Also test interior 2x repetition where second segment is longer (20f + 26f)
    lm2, mk2, times2 = _make_synthetic_clip(104, [(26, 46), (70, 96)])
    _, _, _, report2 = trim_boundary_hand_bursts(lm2, mk2, times2)
    assert report2["applied"] is False
    assert report2["multi_segment_detected"] is True


def test_read_dir_member_bounded_rejects_traversal_symlink_and_oversize(tmp_path):
    export_dir = tmp_path / "export_a"
    export_dir.mkdir()
    secret = tmp_path / "secret.txt"
    secret.write_text("top-secret")
    (export_dir / "manifest.csv").write_text("ok\n")
    (export_dir / "oversize.bin").write_bytes(b"a" * 1024)
    (export_dir / "link.txt").symlink_to(secret)

    assert read_dir_member_bounded(export_dir, "manifest.csv", 1024) == b"ok\n"
    with pytest.raises(ValueError):
        read_dir_member_bounded(export_dir, "../secret.txt", 1024)
    with pytest.raises(ValueError, match="Symlink"):
        read_dir_member_bounded(export_dir, "link.txt", 1024)
    with pytest.raises(ValueError, match="byte limit"):
        read_dir_member_bounded(export_dir, "oversize.bin", 256)


def test_import_export_zips_reads_unpacked_dirs_and_zips_with_sha_dedup(tmp_path, monkeypatch):
    import training.words.contributions_import as ci

    exports_root = tmp_path / "exports"
    exports_root.mkdir()

    # Unpacked directory export with 2 rows (1 canonical, 1 non-canonical)
    dir_batch = exports_root / "signify-dataset-export-dir1"
    dir_batch.mkdir()
    csv_header = "contribution_id,label_display_name,signer_pseudonym,source_sha256,frames_json_path,frames_json_sha256\n"
    (dir_batch / "manifest.csv").write_text(
        csv_header
        + "cid-1,Apa,meiske123,sha_aaa,samples/apa/cid-1/frames.json,\n"
        + "cid-noncanon,Hore,meiske123,sha_ccc,samples/hore/cid-noncanon/frames.json,\n",
        encoding="utf-8",
    )

    # ZIP export containing a duplicate source_sha256 (different CID) + 1 new canonical clip
    zip_batch = exports_root / "signify-dataset-export-zip2.zip"
    with zipfile.ZipFile(zip_batch, "w") as zf:
        zf.writestr(
            "manifest.csv",
            csv_header
            + "cid-dup-sha,Apa,meiske123,sha_aaa,samples/apa/cid-dup-sha/frames.json,\n"
            + "cid-2,Baik,bunga456,sha_bbb,samples/baik/cid-2/frames.json,\n",
        )

    discovered = _discover_export_sources(exports_root)
    assert [(k, p.name) for k, p in discovered] == [
        ("dir", "signify-dataset-export-dir1"),
        ("zip", "signify-dataset-export-zip2.zip"),
    ]

    lm, mk, times = _make_synthetic_clip(40, [(5, 35)])
    monkeypatch.setattr(ci, "extractor_identity", lambda _assets: {"runtime": "fake-mp"})
    monkeypatch.setattr(
        ci,
        "_extract_sample_from_reader",
        lambda _reader, _row, _assets: {
            "landmarks": lm.copy(),
            "mask": mk.copy(),
            "timestamps_ms": times.copy(),
            "width": 640,
            "height": 480,
            "decoded_frames": len(times),
            "timestamp_source": "test",
        },
    )

    out_dir = tmp_path / "imported"
    summary = import_export_zips(exports_root, out_dir, tmp_path / "assets")
    assert summary["total_canonical"] == 2
    assert summary["usable"] == 2
    assert summary["skipped_non_canonical_count"] == 1
    assert summary["skipped_duplicates_count"] == 1
    assert set(summary["usable_by_signer"].keys()) == {"contrib:meiske123", "contrib:bunga456"}
    assert len(summary["export_sources"]) == 2


def test_evaluate_multisigner_test_separates_usable_vs_all_attempts_and_supports_cross_manifest(tmp_path):
    import torch
    from app.words.contract import canonical_hash, get_feature_spec
    from app.words.model import build_word_model

    spec = get_feature_spec(FEATURE_VERSION_V2)
    artifact_dir = tmp_path / "frozen_v2"
    artifact_dir.mkdir()
    torch.manual_seed(0)
    model = build_word_model("lstm", input_size=FEATURE_COUNT_V2, hidden_size=64)
    torch.save(model.state_dict(), artifact_dir / "model.pt")
    meta = {
        "format_version": 1,
        "model_version": "temporal-v2-test",
        "architecture": "lstm",
        "input_size": FEATURE_COUNT_V2,
        "hidden_size": 64,
        "dropout": 0.3,
        "labels": list(LABELS),
        "feature_version": FEATURE_VERSION_V2,
        "preprocess": spec["preprocess"],
        "preprocess_hash": spec["preprocess_hash"],
        "extractor": {"runtime": "test"},
        "checkpoint_sha256": file_hash(artifact_dir / "model.pt"),
        "dataset_manifest_hash": "other_kaggle_hash",
        "policy": {"threshold": 0.0, "margin": 0.0, "temperature": 1.0, "energy_threshold": None, "origin": "test"},
    }
    meta["artifact_hash"] = canonical_hash(meta)
    (artifact_dir / "manifest.json").write_text(json.dumps(meta))

    work_dir = tmp_path / "ms_work"
    (work_dir / "features").mkdir(parents=True)
    test_samples = []
    for idx in range(4):
        npz_path = work_dir / "features" / f"s{idx}.npz"
        np.savez_compressed(npz_path, features=np.zeros((16, FEATURE_COUNT_V2), dtype=np.float32))
        test_samples.append({
            "id": f"contrib:s{idx}",
            "source": "contribution_export",
            "signer_id": "contrib:bunga",
            "label": LABELS[idx],
            "class_index": idx,
            "split": "test",
            "inner_split": None,
            "npz_path": str(npz_path),
            "cache_sha256": file_hash(npz_path),
            "needs_preprocess_from_raw": False,
        })
    ms_manifest = {
        "version": 2,
        "format": "multisigner_manifest_v1",
        "mode": "cross_signer",
        "holdout_signer": "contrib:bunga",
        "feature_version": FEATURE_VERSION_V2,
        "preprocess_hash": spec["preprocess_hash"],
        "labels": list(LABELS),
        "extractor": {"runtime": "test"},
        "split_status": "multisigner_cross_signer_holdout:contrib:bunga",
        "signer_independent": True,
        "train_signers": ["kaggle_s0"],
        "holdout_unusable_count": 2,
        "holdout_excluded": [
            {"id": "contrib:bad1", "label": LABELS[0], "reason": "insufficient_observation"},
            {"id": "contrib:bad2", "label": LABELS[1], "reason": "missing_frames"},
        ],
        "samples": test_samples,
        "unseen_val_samples": [],
        "ood_val_samples": [],
        "limitations": [],
    }
    ms_manifest["manifest_hash"] = canonical_hash(ms_manifest)
    (work_dir / "multisigner_manifest.json").write_text(json.dumps(ms_manifest))

    # Default mode must fail-closed on manifest_hash mismatch
    with pytest.raises(ValueError, match="differs from frozen artifact"):
        evaluate_multisigner_test(work_dir, artifact_dir, device="cpu")

    # allow_cross_manifest without external report_path must fail-closed to protect frozen artifact
    with pytest.raises(ValueError, match="explicit report_path"):
        evaluate_multisigner_test(work_dir, artifact_dir, device="cpu", allow_cross_manifest=True)

    ext_report = tmp_path / "reports" / "v2_on_bunga.json"
    report = evaluate_multisigner_test(
        work_dir,
        artifact_dir,
        device="cpu",
        allow_cross_manifest=True,
        report_path=ext_report,
    )
    assert ext_report.exists()
    assert not (artifact_dir / "test_report.json").exists()  # frozen artifact untouched
    assert report["usable_test_samples"] == 4
    assert report["invalid_input_count"] == 2
    assert report["all_test_attempts"] == 6
    assert report["classifier_on_usable_input"]["covered_classes"] == 4
    assert len(report["classifier_on_usable_input"]["missing_classes"]) == 36
    assert report["final_success_on_usable_input"] == pytest.approx(report["accepted_correct"] / 4)
    assert report["final_success_all_attempts"] == pytest.approx(report["accepted_correct"] / 6)
