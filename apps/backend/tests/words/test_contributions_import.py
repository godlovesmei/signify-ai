"""Security, handedness, orientation, and multi-signer manifest tests for Bunga export import."""
import io
import json
import zipfile

import numpy as np
import pytest

from app.words.artifacts import file_hash
from app.words.contract import FEATURE_COUNT_V2, FEATURE_VERSION_V2, LABELS
from training.words.contributions_import import (
    check_unmirrored_orientation,
    prepare_multisigner_dataset,
    read_zip_member_bounded,
    validate_zip_member_path,
)
from training.words.extraction import disambiguate_hand_slot
from training.words.training import load_multisigner_manifest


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
        for split in ("train", "validation"):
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
