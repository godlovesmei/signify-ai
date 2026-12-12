"""External dataset staging, 2-layer validation (OpenCV + MediaPipe v2), and manifest builder.

Validates external raw video datasets staged under ``data/external_staging/``:
  - Layer 1 (OpenCV + integrity): full decode check, resolution >= 320x240,
    FPS >= 14.5, duration 0.8-6.8s (1.0-5.5s for IPN Hand slices), SHA-256
    deduplication against existing 2,000-video baseline and within staging,
    and OOD semantic-collision blacklist checks.
  - Layer 2 (MediaPipe 0.10.21 + preprocess bisindo.xy49.v2): parallel landmark
    extraction and quality-gate evaluation, caching compressed .npz files under
    ``data/external_staging/_extracted_npz/`` for direct compatibility with
    ``words.py eval-ood``.

Does NOT modify any training, model, or frontend code.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
import csv
import hashlib
import json
import multiprocessing
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile
import zipfile

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from app.words.contract import FEATURE_VERSION_V2, LABELS

ALLOWED_VIDEO_EXTENSIONS = frozenset({".mp4", ".mov", ".webm", ".avi"})
MANIFEST_COLUMNS = (
    "file_path",
    "role",
    "ood_split",
    "source_name",
    "source_url",
    "license",
    "original_label",
    "mapped_label",
    "signer_id",
    "session_id",
    "duration_sec",
    "fps",
    "width",
    "height",
    "sha256",
    "status",
    "preprocess_usable",
    "preprocess_reason",
)
REVIEW_MANIFEST_COLUMNS = MANIFEST_COLUMNS + (
    "review_status",
    "positive_split",
    "review_note",
)

# Blacklist classes that collide semantically or visually with the 40 target BISINDO words
# or are explicitly excluded for natural non-sign OOD evaluation.
OOD_NON_SIGN_BLACKLIST = frozenset({
    "drink", "drinking", "minum",
    "eat", "eating", "makan",
    "wave", "waving", "halo",
    "sleep", "sleeping", "tidur",
    "read", "reading", "membaca",
    "write", "writing", "menulis",
    "sit", "sitting", "duduk",
    "stand", "standing", "berdiri",
    "angry", "marah",
    "sad", "sedih",
    "happy", "senang",
    "me", "saya",
    "b0a", "b0b", "pointing_one", "pointing_two",
})

# Canonical WL-BISINDO 32-gloss index mapping (AceKinnn/WL-BISINDO).
WL_BISINDO_ID_TO_GLOSS = {
    0: "Air",
    1: "Belajar",
    2: "Cari",
    3: "Hari",
    4: "Ingat",
    5: "Lagi",
    6: "Maaf",
    7: "Makan",
    8: "Motor",
    9: "Saya",
    10: "Terima kasih",
    11: "Tuli",
    12: "Apa",
    13: "Siapa",
    14: "Kapan",
    15: "Di mana",
    16: "Mengapa",
    17: "Bagaimana",
    18: "Merah",
    19: "Kuning",
    20: "Hijau",
    21: "Hitam",
    22: "Dengar",
    23: "Berangkat",
    24: "Datang",
    25: "Teman",
    26: "Keluarga",
    27: "Rumah",
    28: "Pagi",
    29: "Siang",
    30: "Sore",
    31: "Malam",
}

WL_BISINDO_OVERLAP_MAP = {
    "apa": "Apa",
    "bagaimana": "Bagaimana",
    "belajar": "Belajar",
    "di mana": "Dimana",
    "dimana": "Dimana",
    "kapan": "Kapan",
    "makan": "Makan",
    "saya": "Saya",
    "siapa": "Siapa",
    "terima kasih": "Terima Kasih",
}

WL_BISINDO_PARTIAL_LABELS = frozenset({"pagi", "siang", "sore", "malam"})

# Deterministic class split for the 19 non-overlap WL-BISINDO glosses:
# 7 classes -> val, 12 classes -> test (combined with disjoint signers).
WL_BISINDO_OOD_VAL_CLASSES = frozenset({
    "cari", "dengar", "hari", "hijau", "ingat", "kuning", "lagi",
})

IPN_GESTURE_NAMES = {
    "D0X": "non_gesture",
    "B0A": "pointing_one",
    "B0B": "pointing_two",
    "G01": "click_one_finger",
    "G02": "click_two_fingers",
    "G03": "throw_up",
    "G04": "throw_down",
    "G05": "throw_left",
    "G06": "throw_right",
    "G07": "open_twice",
    "G08": "double_click_one_finger",
    "G09": "double_click_two_fingers",
    "G10": "zoom_in",
    "G11": "zoom_out",
}


def ensure_within(base_dir: Path, candidate: Path) -> Path:
    """Strictly verify candidate resolves inside base_dir (prevents path traversal)."""
    resolved_base = Path(base_dir).resolve()
    resolved_candidate = Path(candidate).resolve()
    if resolved_candidate != resolved_base and not resolved_candidate.is_relative_to(resolved_base):
        raise ValueError(f"Path escapes target directory: {candidate}")
    return resolved_candidate


def sanitize_filename_token(raw: str) -> str:
    """Restrict a label/ID token to safe path characters without traversal."""
    cleaned = re.sub(r"[^A-Za-z0-9._ -]+", "_", str(raw).strip())
    cleaned = cleaned.replace("..", "_").strip(" ._")
    if not cleaned:
        raise ValueError(f"Unsafe or empty path token: {raw!r}")
    return cleaned


def sanitize_csv_cell(value: object) -> str:
    """Neutralize spreadsheet formula injection while preserving numbers and plain text."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def safe_extract_zip(archive_path: Path, dest_dir: Path, *, max_files: int | None = None,
                     allowed_suffixes: frozenset[str] | None = None) -> list[Path]:
    """Extract a ZIP archive safely with strict zip-slip and symlink rejection."""
    dest_root = Path(dest_dir).resolve()
    dest_root.mkdir(parents=True, exist_ok=True)
    extracted: list[Path] = []
    with zipfile.ZipFile(archive_path, "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            member_path = Path(info.filename)
            if member_path.is_absolute() or ".." in member_path.parts:
                raise ValueError(f"Unsafe ZIP member path: {info.filename}")
            # Reject symlinks encoded in POSIX external_attr
            unix_mode = info.external_attr >> 16
            if (unix_mode & 0o170000) == 0o120000:
                raise ValueError(f"Symlink rejected in ZIP archive: {info.filename}")
            if allowed_suffixes and member_path.suffix.lower() not in allowed_suffixes:
                continue
            target = ensure_within(dest_root, dest_root / member_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info, "r") as src, target.open("wb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 1024)
            extracted.append(target)
            if max_files is not None and len(extracted) >= max_files:
                break
    return extracted


def safe_extract_tar(archive_path: Path, dest_dir: Path, *,
                     allowed_suffixes: frozenset[str] | None = None) -> list[Path]:
    """Extract a TAR/TGZ archive safely with strict tar-slip and symlink rejection."""
    dest_root = Path(dest_dir).resolve()
    dest_root.mkdir(parents=True, exist_ok=True)
    extracted: list[Path] = []
    with tarfile.open(archive_path, "r:*") as tf:
        for member in tf.getmembers():
            if member.isdir():
                continue
            if member.issym() or member.islnk() or member.isdev():
                raise ValueError(f"Unsafe special file in TAR archive: {member.name}")
            member_path = Path(member.name)
            if member_path.is_absolute() or ".." in member_path.parts:
                raise ValueError(f"Unsafe TAR member path: {member.name}")
            if not member.isfile():
                continue
            if allowed_suffixes and member_path.suffix.lower() not in allowed_suffixes:
                continue
            target = ensure_within(dest_root, dest_root / member_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            src = tf.extractfile(member)
            if src is None:
                continue
            with src, target.open("wb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 1024)
            extracted.append(target)
    return extracted


def load_existing_baseline_hashes(manifest_paths: list[Path] | None = None) -> set[str]:
    """Load SHA-256 hashes of the existing 2,000-video dataset for anti-duplication."""
    candidates = manifest_paths or [
        ROOT / "data/bisindo_kata/temporal_v2/manifest.json",
        ROOT / "data/bisindo_kata/temporal_v1/manifest.json",
    ]
    hashes: set[str] = set()
    for path in candidates:
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            for row in data.get("rows", []):
                if row.get("sha256"):
                    hashes.add(str(row["sha256"]))
            if hashes:
                return hashes
    return hashes


def parse_wl_bisindo_filename(path: Path) -> tuple[str, str]:
    """Extract (signer_id, original_label) from WL-BISINDO path/filename.

    Supports patterns such as:
      - ``signer0_label15_sample10.mp4`` (canonical Kaggle WL-BISINDO format)
      - ``<signer>_<label_id>_<sample>.mp4`` (e.g. ``1_12_03.mp4`` or ``S01_12_03.mp4``)
      - ``<gloss>/<signer>_<sample>.mp4`` or ``<label_id>/<filename>.mp4``
    """
    stem = path.stem
    parent_name = path.parent.name
    # Pattern 0: canonical Kaggle WL-BISINDO ``signer<id>_label<id>_sample<id>``
    canonical = re.match(
        r"^signer[_\-]?(\d+)[_\-]label[_\-]?(\d+)[_\-]sample[_\-]?(\d+)$",
        stem,
        re.IGNORECASE,
    )
    if canonical:
        signer_num = int(canonical.group(1))
        label_num = int(canonical.group(2))
        gloss = WL_BISINDO_ID_TO_GLOSS.get(label_num, parent_name)
        return f"wl_signer_{signer_num:02d}", gloss

    # Pattern 1: numeric or S-prefixed signer + numeric label ID + sample ID
    match = re.match(r"^(?:[Ss]igner[_\-]?|[Ss])?(\d+)[_\-](\d+)[_\-](\d+)$", stem)
    if match:
        signer_num = int(match.group(1))
        label_num = int(match.group(2))
        gloss = WL_BISINDO_ID_TO_GLOSS.get(label_num, parent_name)
        return f"wl_signer_{signer_num:02d}", gloss

    # Pattern 2: parent folder is gloss name or numeric label ID
    gloss = parent_name
    if parent_name.isdigit() and int(parent_name) in WL_BISINDO_ID_TO_GLOSS:
        gloss = WL_BISINDO_ID_TO_GLOSS[int(parent_name)]
    elif parent_name.lower() in {g.lower() for g in WL_BISINDO_ID_TO_GLOSS.values()}:
        gloss = next(g for g in WL_BISINDO_ID_TO_GLOSS.values() if g.lower() == parent_name.lower())

    signer_match = re.search(r"(?:signer|s|p|user)[_\-]?(\d+)", stem, re.IGNORECASE)
    if signer_match:
        return f"wl_signer_{int(signer_match.group(1)):02d}", gloss

    # Pattern 3: leading integer token before underscore (e.g. ``01_apa_02.mp4``)
    lead_match = re.match(r"^(\d+)[_\-]", stem)
    if lead_match:
        return f"wl_signer_{int(lead_match.group(1)):02d}", gloss

    return "wl_signer_unknown", gloss


def classify_wl_bisindo_clip(
    original_label: str,
    signer_id: str,
    val_signers: frozenset[str],
    test_signers: frozenset[str],
) -> tuple[str, str, str]:
    """Return ``(role, ood_split, mapped_label)`` for one WL-BISINDO clip."""
    key = original_label.strip().lower()
    if key in WL_BISINDO_OVERLAP_MAP:
        return "pos_candidate_review", "", WL_BISINDO_OVERLAP_MAP[key]
    if key in WL_BISINDO_PARTIAL_LABELS:
        return "ood_ambiguous_partial", "ambiguous", ""
    # Pure non-overlap Hard OOD: double-disjoint (class AND signer) between val & test
    if key in WL_BISINDO_OOD_VAL_CLASSES and signer_id in val_signers:
        return "ood_unknown_sign", "val", ""
    if key not in WL_BISINDO_OOD_VAL_CLASSES and signer_id in test_signers:
        return "ood_unknown_sign", "test", ""
    return "ood_unknown_sign", "reserve", ""


def is_blacklisted_non_sign(label: str) -> bool:
    return label.strip().lower() in OOD_NON_SIGN_BLACKLIST


def inspect_video_opencv(video_path: Path) -> dict:
    """Decode every frame via OpenCV to verify readability and extract true metrics."""
    import cv2

    cv2.setNumThreads(1)
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {"decodable": False, "reason": "unreadable_video"}
    try:
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        fps = float(cap.get(cv2.CAP_PROP_FPS))
        decoded = 0
        last_pos_ms = 0.0
        while True:
            ok, _frame = cap.read()
            if not ok:
                break
            decoded += 1
            pos_ms = float(cap.get(cv2.CAP_PROP_POS_MSEC))
            if pos_ms > last_pos_ms:
                last_pos_ms = pos_ms
        if decoded < 2 or width <= 0 or height <= 0:
            return {
                "decodable": False,
                "reason": "corrupt_or_empty_stream",
                "decoded_frames": decoded,
                "width": width,
                "height": height,
                "fps": fps,
            }
        # Compute duration robustly: prefer decoded_frames / fps when fps is valid
        if fps > 0 and fps < 240:
            duration_sec = decoded / fps
        elif last_pos_ms > 0:
            duration_sec = last_pos_ms / 1000.0
            fps = decoded / duration_sec if duration_sec > 0 else 0.0
        else:
            duration_sec = 0.0
        return {
            "decodable": True,
            "reason": "ok",
            "decoded_frames": decoded,
            "width": width,
            "height": height,
            "fps": round(fps, 3),
            "duration_sec": round(duration_sec, 3),
        }
    finally:
        cap.release()


def validate_layer1_entry(
    video_path: Path,
    role: str,
    original_label: str,
    source_name: str,
    existing_hashes: set[str],
    seen_hashes: set[str],
    *,
    min_width: int = 320,
    min_height: int = 240,
    min_fps: float = 14.5,
    min_duration: float = 0.8,
    max_duration: float = 6.8,
) -> dict:
    """Validate one video against Layer 1 rules without mutating filesystem."""
    if video_path.suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
        return {"valid": False, "reason": "unsupported_extension", "sha256": ""}

    if role == "ood_non_sign" and is_blacklisted_non_sign(original_label):
        return {"valid": False, "reason": "blacklisted_ood_collision", "sha256": ""}

    digest = sha256_file(video_path)
    if digest in existing_hashes:
        return {"valid": False, "reason": "duplicate_of_baseline", "sha256": digest}
    if digest in seen_hashes:
        return {"valid": False, "reason": "duplicate_in_staging", "sha256": digest}

    info = inspect_video_opencv(video_path)
    if not info.get("decodable"):
        return {"valid": False, "reason": info.get("reason", "unreadable_video"), "sha256": digest}

    width = int(info["width"])
    height = int(info["height"])
    fps = float(info["fps"])
    duration_sec = float(info["duration_sec"])

    # Enforce stricter slicing window for IPN Hand slices
    eff_min_dur = 1.0 if source_name == "ipn_hand" else min_duration
    eff_max_dur = 5.5 if source_name == "ipn_hand" else max_duration

    reason = "ok"
    if width < min_width or height < min_height:
        reason = "resolution_too_low"
    elif fps < min_fps:
        reason = "fps_too_low"
    elif duration_sec < eff_min_dur:
        reason = "duration_too_short"
    elif duration_sec > eff_max_dur:
        reason = "duration_too_long"

    return {
        "valid": reason == "ok",
        "reason": reason,
        "sha256": digest,
        "width": width,
        "height": height,
        "fps": fps,
        "duration_sec": duration_sec,
        "decoded_frames": int(info["decoded_frames"]),
    }


def _init_mp_worker(log_path: str) -> None:
    os.environ["TF_CPP_MIN_LOG_LEVEL"] = "3"
    os.environ["GLOG_minloglevel"] = "2"
    os.environ["OMP_NUM_THREADS"] = "1"
    fd = os.open(log_path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    os.dup2(fd, 2)
    os.close(fd)


def _layer2_worker(video_path_str: str, npz_target_str: str, assets_dir_str: str) -> dict:
    import numpy as np
    from app.words.features import InvalidSequence, preprocess
    from training.words.extraction import extract_video

    video_path = Path(video_path_str)
    npz_target = Path(npz_target_str)
    assets_dir = Path(assets_dir_str)
    try:
        result = extract_video(video_path, assets_dir)
    except Exception as exc:  # noqa: BLE001
        return {
            "video_path": video_path_str,
            "preprocess_usable": False,
            "preprocess_reason": f"extraction_error:{type(exc).__name__}",
        }

    npz_target.parent.mkdir(parents=True, exist_ok=True)
    tmp = npz_target.with_suffix(".tmp")
    with tmp.open("wb") as handle:
        np.savez_compressed(
            handle,
            landmarks=result["landmarks"],
            mask=result["mask"],
            timestamps_ms=result["timestamps_ms"],
            width=result["width"],
            height=result["height"],
        )
    tmp.replace(npz_target)

    try:
        transformed = preprocess(
            result["landmarks"],
            result["mask"],
            result["timestamps_ms"],
            result["width"],
            result["height"],
            feature_version=FEATURE_VERSION_V2,
        )
        return {
            "video_path": video_path_str,
            "preprocess_usable": True,
            "preprocess_reason": "ok",
            "steps": int(transformed.quality.get("steps", len(transformed.values))),
            "hand_fraction": transformed.quality.get("hand_fraction"),
            "shoulder_fraction": transformed.quality.get("shoulder_fraction"),
        }
    except InvalidSequence as exc:
        return {
            "video_path": video_path_str,
            "preprocess_usable": False,
            "preprocess_reason": exc.code,
        }


def audit_ood_disjointness(rows: list[dict]) -> dict:
    """Verify zero leakage between ood_val and ood_test splits."""
    val_rows = [r for r in rows if r["status"] == "valid" and r["ood_split"] == "val"]
    test_rows = [r for r in rows if r["status"] == "valid" and r["ood_split"] == "test"]

    val_sha = {r["sha256"] for r in val_rows if r["sha256"]}
    test_sha = {r["sha256"] for r in test_rows if r["sha256"]}
    sha_overlap = sorted(val_sha & test_sha)

    val_signers = {r["signer_id"] for r in val_rows if r["signer_id"] and not r["signer_id"].endswith("unknown")}
    test_signers = {r["signer_id"] for r in test_rows if r["signer_id"] and not r["signer_id"].endswith("unknown")}
    signer_overlap = sorted(val_signers & test_signers)

    val_hard_labels = {
        r["original_label"].strip().lower()
        for r in val_rows
        if r["role"] == "ood_unknown_sign"
    }
    test_hard_labels = {
        r["original_label"].strip().lower()
        for r in test_rows
        if r["role"] == "ood_unknown_sign"
    }
    hard_label_overlap = sorted(val_hard_labels & test_hard_labels)

    return {
        "val_count": len(val_rows),
        "test_count": len(test_rows),
        "sha256_overlap": sha_overlap,
        "signer_id_overlap": signer_overlap,
        "ood_unknown_sign_label_overlap": hard_label_overlap,
        "passed": not (sha_overlap or signer_overlap or hard_label_overlap),
    }


def write_external_manifest(
    manifest_path: Path,
    rows: list[dict],
    columns: tuple[str, ...] = MANIFEST_COLUMNS,
) -> None:
    manifest_path = Path(manifest_path)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = manifest_path.with_suffix(".csv.tmp")
    with tmp.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(columns))
        writer.writeheader()
        for row in sorted(rows, key=lambda r: (r["role"], r["ood_split"], r["file_path"])):
            safe_row = {}
            for col in columns:
                val = row.get(col, "")
                if col in ("duration_sec", "fps", "width", "height"):
                    safe_row[col] = "" if val is None else str(val)
                else:
                    safe_row[col] = sanitize_csv_cell(val)
            writer.writerow(safe_row)
    tmp.replace(manifest_path)


def apply_manual_review(
    staging_root: Path,
    decisions_path: Path | None = None,
) -> dict:
    """Attach audited human dialect-review decisions & signer-grouped splits to external_manifest.csv.

    Never deletes or moves quarantined files; locks ``ood_unknown_sign/reserve`` as isolated.
    """
    root = Path(staging_root).resolve()
    manifest_path = ensure_within(root, root / "external_manifest.csv")
    decisions_file = ensure_within(
        root,
        Path(decisions_path) if decisions_path else (root / "_meta/review_decisions.json"),
    )
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Manifest not found: {manifest_path}")
    if not decisions_file.is_file():
        raise FileNotFoundError(f"Review decisions file not found: {decisions_file}")

    decisions = json.loads(decisions_file.read_text(encoding="utf-8"))
    approved_map: dict[str, str] = decisions.get("approved_positive", {})
    rejected_map: dict[str, str] = decisions.get("rejected_dialect_mismatch", {})
    confirmed_ood_notes: dict[str, str] = decisions.get("confirmed_hard_ood_notes", {})
    signer_split_map: dict[str, str] = decisions.get("positive_signer_splits", {})

    overlap_check = set(approved_map) & set(rejected_map)
    if overlap_check:
        raise ValueError(f"Classes cannot be both approved and rejected: {sorted(overlap_check)}")

    with manifest_path.open("r", encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))

    status_counts: Counter[str] = Counter()
    pos_split_counts: Counter[str] = Counter()
    pos_usable_by_class_split: dict[str, Counter[str]] = defaultdict(Counter)

    for row in rows:
        role = row.get("role", "")
        ood_split = row.get("ood_split", "")
        mapped = row.get("mapped_label", "")
        orig = row.get("original_label", "")
        signer_id = row.get("signer_id", "")
        usable = row.get("preprocess_usable", "").strip().lower() == "true"

        review_status = "pending_review"
        positive_split = ""
        review_note = ""

        if role == "pos_candidate_review":
            if mapped in approved_map:
                review_status = "approved_positive"
                positive_split = signer_split_map.get(signer_id, "unassigned")
                review_note = approved_map[mapped]
                if usable:
                    pos_usable_by_class_split[mapped][positive_split] += 1
            elif mapped in rejected_map:
                review_status = "rejected_dialect_mismatch"
                positive_split = "quarantined"
                review_note = rejected_map[mapped]
            else:
                review_status = "pending_review"
                positive_split = "quarantined"
        elif role == "ood_unknown_sign":
            if ood_split == "reserve":
                review_status = "isolated_reserve_do_not_use"
                review_note = "Locked anti-leakage isolation vs ood_test (never use in train/val)."
            else:
                review_status = "confirmed_hard_ood"
                review_note = confirmed_ood_notes.get(orig, "Confirmed Hard OOD outside 40 BISINDO target classes.")
        elif role == "ood_non_sign":
            review_status = "confirmed_non_sign_ood"
            review_note = "Natural non-sign hand activity (IPN Hand; B0A/B0B blacklisted)."
        elif role == "ood_ambiguous_partial":
            review_status = "boundary_ambiguous_partial"
            review_note = "Partial greeting token (Pagi/Siang/Sore/Malam); analyze separately as boundary case."
        elif role == "ood_no_hand":
            review_status = "confirmed_no_hand_u03"
            review_note = "U-03 chest-up speech without hands (RAVDESS Actor 01)."

        row["review_status"] = review_status
        row["positive_split"] = positive_split
        row["review_note"] = review_note
        status_counts[review_status] += 1
        if positive_split:
            pos_split_counts[positive_split] += 1

    write_external_manifest(manifest_path, rows, columns=REVIEW_MANIFEST_COLUMNS)
    summary = {
        "manifest_path": str(manifest_path),
        "decisions_path": str(decisions_file),
        "total_rows": len(rows),
        "review_status_counts": dict(sorted(status_counts.items())),
        "positive_split_counts": dict(sorted(pos_split_counts.items())),
        "approved_positive_usable_by_class_split": {
            cls: dict(sorted(cnt.items())) for cls, cnt in sorted(pos_usable_by_class_split.items())
        },
        "quarantined_files_deleted": 0,
    }
    out_summary = ensure_within(root, root / "_meta/review_applied_summary.json")
    out_summary.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return summary


def load_metadata_registry(staging_root: Path) -> dict[str, dict]:
    """Load sidecar metadata emitted by staging helpers (keyed by relative POSIX path)."""
    meta_dir = staging_root / "_meta"
    registry: dict[str, dict] = {}
    if not meta_dir.is_dir():
        return registry
    for path in sorted(meta_dir.glob("*.json")):
        payload = json.loads(path.read_text(encoding="utf-8"))
        for rel_path, meta in payload.items():
            registry[rel_path] = meta
    return registry


def save_metadata_registry(staging_root: Path, name: str, mapping: dict[str, dict]) -> Path:
    meta_dir = ensure_within(staging_root, staging_root / "_meta")
    meta_dir.mkdir(parents=True, exist_ok=True)
    target = ensure_within(meta_dir, meta_dir / f"{sanitize_filename_token(name)}.json")
    tmp = target.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(mapping, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(target)
    return target


def stage_wl_bisindo(source_dir: Path, staging_root: Path) -> dict:
    """Organize extracted WL-BISINDO videos into canonical staging roles & double-disjoint splits."""
    src_root = Path(source_dir).resolve()
    dst_root = Path(staging_root).resolve()
    videos = sorted(
        p for p in src_root.rglob("*")
        if p.is_file() and p.suffix.lower() in ALLOWED_VIDEO_EXTENSIONS
    )
    if not videos:
        raise ValueError(f"No video files found in WL-BISINDO source directory: {src_root}")

    parsed = [(v, *parse_wl_bisindo_filename(v)) for v in videos]
    unique_signers = sorted({signer for _, signer, _ in parsed})
    # Assign first 2 signers to val and remaining signers to test for strict signer disjointness
    if len(unique_signers) >= 2:
        split_at = max(1, min(2, len(unique_signers) // 2))
        val_signers = frozenset(unique_signers[:split_at])
        test_signers = frozenset(unique_signers[split_at:])
    else:
        val_signers = frozenset()
        test_signers = frozenset(unique_signers)

    registry: dict[str, dict] = {}
    counts: Counter[str] = Counter()
    for video_path, signer_id, original_label in parsed:
        role, ood_split, mapped_label = classify_wl_bisindo_clip(
            original_label, signer_id, val_signers, test_signers
        )
        safe_label = sanitize_filename_token(mapped_label or original_label)
        safe_name = sanitize_filename_token(video_path.name)
        if role == "pos_candidate_review":
            rel_dst = Path("pos_candidate_review") / safe_label / safe_name
        elif role == "ood_ambiguous_partial":
            rel_dst = Path("ood_ambiguous_partial") / f"wl_bisindo__{safe_label}" / safe_name
        else:
            rel_dst = Path("ood_unknown_sign") / ood_split / f"wl_bisindo__{safe_label}" / safe_name

        dst_path = ensure_within(dst_root, dst_root / rel_dst)
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(video_path, dst_path)

        rel_posix = rel_dst.as_posix()
        registry[rel_posix] = {
            "role": role,
            "ood_split": ood_split,
            "source_name": "wl_bisindo",
            "source_url": "https://www.kaggle.com/datasets/glennleonali/wl-bisindo",
            "license": "CC BY-NC 4.0",
            "original_label": original_label,
            "mapped_label": mapped_label,
            "signer_id": signer_id,
            "session_id": f"{signer_id}_banten",
        }
        counts[f"{role}:{ood_split or 'all'}"] += 1

    save_metadata_registry(dst_root, "wl_bisindo", registry)
    return {
        "total_staged": len(registry),
        "unique_signers": unique_signers,
        "val_signers": sorted(val_signers),
        "test_signers": sorted(test_signers),
        "counts": dict(counts),
    }


def _slice_video_opencv(src_path: Path, dst_path: Path, start_frame: int, end_frame: int) -> bool:
    """Slice [start_frame, end_frame] (1-indexed inclusive) from src_path into dst_path."""
    import cv2

    cv2.setNumThreads(1)
    cap = cv2.VideoCapture(str(src_path))
    if not cap.isOpened():
        return False
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS))
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        if fps <= 0 or width <= 0 or height <= 0:
            return False
        cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, start_frame - 1))
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(str(dst_path), fourcc, fps, (width, height))
        if not writer.isOpened():
            return False
        written = 0
        try:
            target_count = max(0, end_frame - start_frame + 1)
            for _ in range(target_count):
                ok, frame = cap.read()
                if not ok:
                    break
                writer.write(frame)
                written += 1
        finally:
            writer.release()
        if written < 15:
            dst_path.unlink(missing_ok=True)
            return False
        return True
    finally:
        cap.release()


def stage_ipn_hand(
    videos_dir: Path,
    annotations_file: Path,
    staging_root: Path,
    *,
    max_clips_total: int = 360,
    max_per_subject_label: int = 4,
    min_duration: float = 1.0,
    max_duration: float = 5.5,
) -> dict:
    """Slice 1.0-5.5s non-sign clips from IPN Hand continuous videos with subject-disjoint splits."""
    import cv2

    v_root = Path(videos_dir).resolve()
    dst_root = Path(staging_root).resolve()
    video_map: dict[str, Path] = {}
    for p in sorted(v_root.rglob("*")):
        if p.is_file() and p.suffix.lower() in ALLOWED_VIDEO_EXTENSIONS:
            video_map[p.stem] = p
            video_map[p.stem.replace("#", "_")] = p
    if not video_map:
        raise ValueError(f"No IPN Hand videos found in: {v_root}")

    # Parse annotation lines: video_name,label,id,t_start,t_end,frames
    by_subject: dict[str, list[dict]] = defaultdict(list)
    with Path(annotations_file).open("r", encoding="utf-8") as handle:
        for raw_line in handle:
            line = raw_line.strip()
            if not line or line.lower().startswith("video"):
                continue
            parts = [p.strip() for p in re.split(r"[,\s]+", line) if p.strip()]
            if len(parts) < 5:
                continue
            raw_stem = Path(parts[0]).stem
            vid_stem = raw_stem if raw_stem in video_map else raw_stem.replace("#", "_")
            if vid_stem not in video_map:
                continue
            label_code = parts[1]
            if is_blacklisted_non_sign(label_code) or is_blacklisted_non_sign(
                IPN_GESTURE_NAMES.get(label_code, label_code)
            ):
                continue
            try:
                if len(parts) >= 6:
                    t_start, t_end = int(parts[3]), int(parts[4])
                else:
                    t_start, t_end = int(parts[2]), int(parts[3])
            except ValueError:
                continue
            # Extract true subject ID from IPN Hand naming: <scene>_<subject>_<hand>__<num>
            stem_parts = vid_stem.split("_")
            subject = f"{stem_parts[0]}_{stem_parts[1]}" if len(stem_parts) >= 2 else stem_parts[0]
            by_subject[subject].append({
                "vid_stem": vid_stem,
                "video_path": video_map[vid_stem],
                "label_code": label_code,
                "label_name": IPN_GESTURE_NAMES.get(label_code, label_code),
                "start_frame": t_start,
                "end_frame": t_end,
            })

    subjects = sorted(by_subject.keys())
    if not subjects:
        raise ValueError("No IPN Hand annotation rows matched the downloaded videos.")
    val_count = max(1, round(len(subjects) * 0.35)) if len(subjects) >= 2 else 0
    val_subjects = frozenset(subjects[:val_count])

    # Cache video FPS once per source file
    fps_cache: dict[str, float] = {}
    for stem, vpath in video_map.items():
        cap = cv2.VideoCapture(str(vpath))
        fps_cache[stem] = float(cap.get(cv2.CAP_PROP_FPS)) if cap.isOpened() else 30.0
        cap.release()

    registry: dict[str, dict] = {}
    counts: Counter[str] = Counter()
    per_subj_lbl: Counter[tuple[str, str]] = Counter()

    for subject in subjects:
        ood_split = "val" if subject in val_subjects else "test"
        signer_id = f"ipn_subj_{sanitize_filename_token(subject)}"
        subject_cap = max(1, max_clips_total // max(1, len(subjects)))
        subject_taken = 0
        # Interleave across labels so every subject contributes both D0X and G01..G11 evenly
        items_by_label: dict[str, list[dict]] = defaultdict(list)
        for item in by_subject[subject]:
            items_by_label[item["label_code"]].append(item)
        ordered_items: list[dict] = []
        round_idx = 0
        while True:
            added = False
            for lbl in sorted(items_by_label.keys()):
                if round_idx < len(items_by_label[lbl]):
                    ordered_items.append(items_by_label[lbl][round_idx])
                    added = True
            if not added:
                break
            round_idx += 1

        for idx, item in enumerate(ordered_items):
            if subject_taken >= subject_cap:
                break
            fps = fps_cache.get(item["vid_stem"], 30.0) or 30.0
            start_f = item["start_frame"]
            end_f = item["end_frame"]
            dur = (end_f - start_f + 1) / fps
            # For long D0X non-gesture spans, trim cleanly to a 3.0s middle window
            if dur > max_duration:
                if item["label_code"] == "D0X":
                    mid = (start_f + end_f) // 2
                    half_span = int(round(1.5 * fps))
                    start_f = max(item["start_frame"], mid - half_span)
                    end_f = min(item["end_frame"], start_f + int(round(3.0 * fps)) - 1)
                    dur = (end_f - start_f + 1) / fps
                else:
                    continue
            if dur < min_duration or dur > max_duration:
                continue

            pair = (subject, item["label_code"])
            lbl_cap = max(max_per_subject_label, 4) if item["label_code"] == "D0X" else min(max_per_subject_label, 2)
            if per_subj_lbl[pair] >= lbl_cap:
                continue

            label_token = sanitize_filename_token(f"{item['label_code']}_{item['label_name']}")
            out_name = sanitize_filename_token(
                f"{item['vid_stem']}_{item['label_code']}_{start_f}_{end_f}_{idx:03d}.mp4"
            )
            rel_dst = Path("ood_non_sign") / ood_split / f"ipn_hand__{label_token}" / out_name
            dst_path = ensure_within(dst_root, dst_root / rel_dst)
            if not _slice_video_opencv(item["video_path"], dst_path, start_f, end_f):
                continue

            per_subj_lbl[pair] += 1
            subject_taken += 1
            rel_posix = rel_dst.as_posix()
            registry[rel_posix] = {
                "role": "ood_non_sign",
                "ood_split": ood_split,
                "source_name": "ipn_hand",
                "source_url": "https://gibranbenitez.github.io/IPN_Hand/",
                "license": "CC BY 4.0",
                "original_label": f"{item['label_code']}:{item['label_name']}",
                "mapped_label": "",
                "signer_id": signer_id,
                "session_id": sanitize_filename_token(item["vid_stem"]),
            }
            counts[f"{ood_split}:{item['label_code']}"] += 1

    save_metadata_registry(dst_root, "ipn_hand", registry)
    return {
        "total_staged": len(registry),
        "subjects": subjects,
        "val_subjects": sorted(val_subjects),
        "test_subjects": sorted(set(subjects) - set(val_subjects)),
        "counts": dict(counts),
    }


def stage_ravdess(source_path: Path, staging_root: Path, *, max_clips: int = 48) -> dict:
    """Safely extract or stage front-facing speech clips (shoulders visible, no hands) for U-03."""
    src = Path(source_path).resolve()
    dst_root = Path(staging_root).resolve()
    temp_dir = ensure_within(dst_root, dst_root / "_tmp_ravdess")
    if temp_dir.exists():
        shutil.rmtree(temp_dir)
    try:
        if src.is_dir():
            # Also safely unpack any per-file .zip wrappers created by Kaggle single-file downloads
            for zpath in sorted(src.rglob("*.zip")):
                safe_extract_zip(zpath, temp_dir, allowed_suffixes=ALLOWED_VIDEO_EXTENSIONS)
            extracted = sorted(
                p for p in (*src.rglob("*"), *temp_dir.rglob("*"))
                if p.is_file() and p.suffix.lower() in ALLOWED_VIDEO_EXTENSIONS
            )
        else:
            extracted = safe_extract_zip(
                src,
                temp_dir,
                allowed_suffixes=ALLOWED_VIDEO_EXTENSIONS,
            )
        # Prefer full AV / video-only speech clips (01-* or 02-*) evenly across emotions
        videos = sorted(extracted)
        if not videos:
            raise ValueError(f"No video files found in RAVDESS source: {src}")
        step = max(1, len(videos) // max_clips) if len(videos) > max_clips else 1
        selected = videos[::step][:max_clips]

        registry: dict[str, dict] = {}
        for vpath in selected:
            # Filename convention: 01-01-01-01-01-01-01.mp4 (last field = actor ID)
            parts = vpath.stem.split("-")
            actor_token = parts[-1] if len(parts) >= 7 else "01"
            signer_id = f"ravdess_actor_{sanitize_filename_token(actor_token)}"
            safe_name = sanitize_filename_token(vpath.name)
            rel_dst = Path("ood_no_hand") / "ravdess__no_hand" / safe_name
            dst_path = ensure_within(dst_root, dst_root / rel_dst)
            dst_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(vpath, dst_path)
            registry[rel_dst.as_posix()] = {
                "role": "ood_no_hand",
                "ood_split": "u03_test",
                "source_name": "ravdess",
                "source_url": "https://zenodo.org/records/1188976",
                "license": "CC BY-NC-SA 4.0",
                "original_label": "speech_no_hand",
                "mapped_label": "",
                "signer_id": signer_id,
                "session_id": f"{signer_id}_speech",
            }
        save_metadata_registry(dst_root, "ravdess", registry)
        return {"total_staged": len(registry)}
    finally:
        if temp_dir.exists():
            shutil.rmtree(temp_dir)


def _layer1_probe_worker(video_path_str: str) -> dict:
    video_path = Path(video_path_str)
    if video_path.suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
        return {"video_path": video_path_str, "sha256": "", "info": {"decodable": False, "reason": "unsupported_extension"}}
    return {
        "video_path": video_path_str,
        "sha256": sha256_file(video_path),
        "info": inspect_video_opencv(video_path),
    }


def _evaluate_layer1_from_probe(
    video_path: Path,
    probe: dict,
    role: str,
    original_label: str,
    source_name: str,
    existing_hashes: set[str],
    seen_hashes: set[str],
    *,
    min_width: int = 320,
    min_height: int = 240,
    min_fps: float = 14.5,
    min_duration: float = 0.8,
    max_duration: float = 6.8,
) -> dict:
    if video_path.suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
        return {"valid": False, "reason": "unsupported_extension", "sha256": ""}
    if role == "ood_non_sign" and is_blacklisted_non_sign(original_label):
        return {"valid": False, "reason": "blacklisted_ood_collision", "sha256": ""}
    digest = probe.get("sha256", "")
    if digest in existing_hashes:
        return {"valid": False, "reason": "duplicate_of_baseline", "sha256": digest}
    if digest in seen_hashes:
        return {"valid": False, "reason": "duplicate_in_staging", "sha256": digest}
    info = probe.get("info", {})
    if not info.get("decodable"):
        return {"valid": False, "reason": info.get("reason", "unreadable_video"), "sha256": digest}
    width = int(info["width"])
    height = int(info["height"])
    fps = float(info["fps"])
    duration_sec = float(info["duration_sec"])
    eff_min_dur = 1.0 if source_name == "ipn_hand" else min_duration
    eff_max_dur = 5.5 if source_name == "ipn_hand" else max_duration
    reason = "ok"
    if width < min_width or height < min_height:
        reason = "resolution_too_low"
    elif fps < min_fps:
        reason = "fps_too_low"
    elif duration_sec < eff_min_dur:
        reason = "duration_too_short"
    elif duration_sec > eff_max_dur:
        reason = "duration_too_long"
    return {
        "valid": reason == "ok",
        "reason": reason,
        "sha256": digest,
        "width": width,
        "height": height,
        "fps": fps,
        "duration_sec": duration_sec,
        "decoded_frames": int(info["decoded_frames"]),
    }


def run_validation(
    staging_root: Path,
    *,
    assets_dir: Path | None = None,
    baseline_manifests: list[Path] | None = None,
    run_layer2: bool = True,
    workers: int = 4,
) -> dict:
    """Run parallel Layer 1 (OpenCV + anti-dup) and optional Layer 2 (MediaPipe v2) on staging_root."""
    root = Path(staging_root).resolve()
    registry = load_metadata_registry(root)
    existing_hashes = load_existing_baseline_hashes(baseline_manifests)
    seen_hashes: set[str] = set()

    skip_top = {"_rejected", "_downloads", "_extracted_npz", "_meta", "_tmp_ravdess"}
    videos = sorted(
        p for p in root.rglob("*")
        if p.is_file()
        and p.suffix.lower() in ALLOWED_VIDEO_EXTENSIONS
        and p.relative_to(root).parts[0] not in skip_top
    )

    probes: dict[str, dict] = {}
    pool_workers = max(1, min(workers, 8))
    if len(videos) > 20 and pool_workers > 1:
        done_l1 = 0
        with ProcessPoolExecutor(
            max_workers=pool_workers,
            mp_context=multiprocessing.get_context("spawn"),
        ) as pool:
            futs = [pool.submit(_layer1_probe_worker, str(vp)) for vp in videos]
            for fut in as_completed(futs):
                res = fut.result()
                probes[res["video_path"]] = res
                done_l1 += 1
                if done_l1 % 200 == 0 or done_l1 == len(videos):
                    print(json.dumps({"layer1_probed": done_l1, "layer1_total": len(videos)}), flush=True)
    else:
        for vp in videos:
            probes[str(vp)] = _layer1_probe_worker(str(vp))

    rows: list[dict] = []
    valid_for_layer2: list[tuple[int, Path, Path]] = []

    for video_path in videos:
        rel = video_path.relative_to(root)
        rel_posix = rel.as_posix()
        meta = registry.get(rel_posix, {})
        role = meta.get("role") or rel.parts[0]
        ood_split = meta.get("ood_split")
        if ood_split is None:
            if role in ("ood_unknown_sign", "ood_non_sign") and len(rel.parts) >= 3:
                ood_split = rel.parts[1]
            else:
                ood_split = ""
        source_name = meta.get("source_name") or (
            rel.parts[-2].split("__")[0] if "__" in rel.parts[-2] else "external"
        )
        original_label = meta.get("original_label") or (
            rel.parts[-2].split("__", 1)[-1] if len(rel.parts) >= 2 else ""
        )
        mapped_label = meta.get("mapped_label", "")
        if role == "pos_candidate_review" and not mapped_label and len(rel.parts) >= 2:
            mapped_label = rel.parts[1]

        l1 = _evaluate_layer1_from_probe(
            video_path, probes[str(video_path)], role, original_label, source_name,
            existing_hashes, seen_hashes,
        )
        row = {
            "file_path": rel_posix,
            "role": role,
            "ood_split": ood_split,
            "source_name": source_name,
            "source_url": meta.get("source_url", ""),
            "license": meta.get("license", ""),
            "original_label": original_label,
            "mapped_label": mapped_label,
            "signer_id": meta.get("signer_id", ""),
            "session_id": meta.get("session_id", ""),
            "duration_sec": l1.get("duration_sec", ""),
            "fps": l1.get("fps", ""),
            "width": l1.get("width", ""),
            "height": l1.get("height", ""),
            "sha256": l1.get("sha256", ""),
            "status": "valid" if l1["valid"] else f"rejected:{l1['reason']}",
            "preprocess_usable": "",
            "preprocess_reason": "",
        }
        if l1["valid"]:
            seen_hashes.add(l1["sha256"])
            npz_rel = Path("_extracted_npz") / role / (ood_split or "all") / (
                "__".join(rel.with_suffix("").parts) + ".npz"
            )
            npz_target = ensure_within(root, root / npz_rel)
            valid_for_layer2.append((len(rows), video_path, npz_target))
        else:
            rej_rel = Path("_rejected") / sanitize_filename_token(l1["reason"]) / rel
            rej_dst = ensure_within(root, root / rej_rel)
            rej_dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(video_path), str(rej_dst))
            row["file_path"] = rej_rel.as_posix()
        rows.append(row)

    if run_layer2 and valid_for_layer2:
        assets = Path(assets_dir or (ROOT / "models/mediapipe-v1")).resolve()
        log_path = str(root / "_extracted_npz/extraction-native.log")
        Path(log_path).parent.mkdir(parents=True, exist_ok=True)
        index_by_video = {str(vp): idx for idx, vp, _ in valid_for_layer2}
        completed = 0
        with ProcessPoolExecutor(
            max_workers=max(1, min(workers, 8)),
            mp_context=multiprocessing.get_context("spawn"),
            initializer=_init_mp_worker,
            initargs=(log_path,),
        ) as pool:
            futures = [
                pool.submit(_layer2_worker, str(vp), str(npz), str(assets))
                for _, vp, npz in valid_for_layer2
            ]
            for future in as_completed(futures):
                res = future.result()
                row_idx = index_by_video[res["video_path"]]
                rows[row_idx]["preprocess_usable"] = bool(res["preprocess_usable"])
                rows[row_idx]["preprocess_reason"] = str(res["preprocess_reason"])
                completed += 1
                if completed % 100 == 0 or completed == len(valid_for_layer2):
                    print(
                        json.dumps({
                            "layer2_processed": completed,
                            "layer2_total": len(valid_for_layer2),
                        }),
                        flush=True,
                    )

    manifest_path = ensure_within(root, root / "external_manifest.csv")
    write_external_manifest(manifest_path, rows)

    disjoint = audit_ood_disjointness(rows)
    by_bucket: dict[str, dict[str, int]] = defaultdict(lambda: {
        "total": 0, "layer1_valid": 0, "layer1_rejected": 0,
        "layer2_usable": 0, "layer2_unusable": 0,
    })
    l2_reasons: dict[str, Counter[str]] = defaultdict(Counter)
    for row in rows:
        bucket = f"{row['role']}|{row['ood_split'] or 'all'}"
        by_bucket[bucket]["total"] += 1
        if row["status"] == "valid":
            by_bucket[bucket]["layer1_valid"] += 1
            if row["preprocess_usable"] is True:
                by_bucket[bucket]["layer2_usable"] += 1
            elif row["preprocess_usable"] is False:
                by_bucket[bucket]["layer2_unusable"] += 1
                l2_reasons[bucket][row["preprocess_reason"]] += 1
        else:
            by_bucket[bucket]["layer1_rejected"] += 1

    summary = {
        "manifest_path": str(manifest_path),
        "total_files_scanned": len(rows),
        "layer1_valid": sum(1 for r in rows if r["status"] == "valid"),
        "layer1_rejected": sum(1 for r in rows if r["status"] != "valid"),
        "layer2_executed": bool(run_layer2 and valid_for_layer2),
        "by_bucket": dict(sorted(by_bucket.items())),
        "layer2_unusable_reasons": {k: dict(v) for k, v in sorted(l2_reasons.items())},
        "ood_disjoint_audit": disjoint,
    }
    summary_path = ensure_within(root, root / "validation_summary.json")
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    p_wl = sub.add_parser("stage-wl-bisindo", help="Stage extracted WL-BISINDO videos.")
    p_wl.add_argument("--source-dir", type=Path, required=True)
    p_wl.add_argument("--staging-root", type=Path, default=ROOT / "data/external_staging")

    p_ipn = sub.add_parser("stage-ipn-hand", help="Slice and stage IPN Hand non-sign clips.")
    p_ipn.add_argument("--videos-dir", type=Path, required=True)
    p_ipn.add_argument("--annotations", type=Path, required=True)
    p_ipn.add_argument("--staging-root", type=Path, default=ROOT / "data/external_staging")
    p_ipn.add_argument("--max-clips", type=int, default=360)

    p_rav = sub.add_parser("stage-ravdess", help="Extract and stage RAVDESS no-hand clips for U-03.")
    p_rav.add_argument("--zip-path", type=Path, required=True)
    p_rav.add_argument("--staging-root", type=Path, default=ROOT / "data/external_staging")
    p_rav.add_argument("--max-clips", type=int, default=48)

    p_val = sub.add_parser("validate", help="Run Layer 1 (OpenCV) + Layer 2 (MediaPipe v2) validation.")
    p_val.add_argument("--staging-root", type=Path, default=ROOT / "data/external_staging")
    p_val.add_argument("--assets", type=Path, default=ROOT / "models/mediapipe-v1")
    p_val.add_argument("--skip-layer2", action="store_true")
    p_val.add_argument("--workers", type=int, default=4)

    p_rev = sub.add_parser("apply-review", help="Apply manual dialect review decisions to external_manifest.csv.")
    p_rev.add_argument("--staging-root", type=Path, default=ROOT / "data/external_staging")
    p_rev.add_argument("--decisions", type=Path, default=None)

    args = parser.parse_args()
    if args.command == "stage-wl-bisindo":
        print(json.dumps(stage_wl_bisindo(args.source_dir, args.staging_root), indent=2))
    elif args.command == "stage-ipn-hand":
        print(json.dumps(stage_ipn_hand(
            args.videos_dir, args.annotations, args.staging_root, max_clips_total=args.max_clips
        ), indent=2))
    elif args.command == "stage-ravdess":
        print(json.dumps(stage_ravdess(
            args.zip_path, args.staging_root, max_clips=args.max_clips
        ), indent=2))
    elif args.command == "validate":
        print(json.dumps(run_validation(
            args.staging_root,
            assets_dir=args.assets,
            run_layer2=not args.skip_layer2,
            workers=args.workers,
        ), indent=2))
    elif args.command == "apply-review":
        print(json.dumps(apply_manual_review(
            args.staging_root,
            decisions_path=args.decisions,
        ), indent=2))


if __name__ == "__main__":
    main()
