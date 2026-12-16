"""Secure importer from Bunga's dataset export ZIPs (bisindo.frames.v1) into temporal training caches.

Reads verified ZIP archives produced by ``apps/backend/app/services/dataset_exports.py``
(``manifest.csv`` + ``samples/<label>/<cid>/frames.json`` + ``frames/frame_XXXX.jpg``),
runs the pinned MediaPipe Tasks Hand+Pose extractors (with pose-wrist handedness disambiguation),
checks unmirrored orientation sanity, and emits verified ``.npz`` landmark caches plus a
multi-signer manifest builder for ``temporal-v3`` retraining.
"""
from __future__ import annotations

from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import re
import unicodedata
import zipfile

import numpy as np

from app.words.artifacts import file_hash, write_json
from app.words.contract import (
    FEATURE_VERSION_V2,
    LABELS,
    canonical_hash,
    get_feature_spec,
)
from app.words.features import InvalidSequence, preprocess
from .extraction import create_landmarkers, extractor_identity, map_results

MAX_MANIFEST_BYTES = 10 * 1024 * 1024
MAX_FRAMES_JSON_BYTES = 2 * 1024 * 1024
MAX_JPEG_BYTES = 5 * 1024 * 1024
MAX_FRAMES_PER_SAMPLE = 150
BOUNDARY_TRIM_VERSION = "boundary-trim-v1"
BOUNDARY_LEADING_WINDOW_MS = 1200.0
BOUNDARY_TRAILING_WINDOW_MS = 1500.0
BOUNDARY_MAX_BURST_RATIO = 0.65
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
SAFE_PSEUDONYM_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _normalize_label_text(value: str) -> str:
    cleaned = unicodedata.normalize("NFC", str(value or "")).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned.casefold()


CANONICAL_LABEL_MAP = {_normalize_label_text(label): label for label in LABELS}


def ensure_within(base_dir: Path, candidate: Path) -> Path:
    resolved_base = Path(base_dir).resolve()
    resolved_candidate = Path(candidate).resolve()
    if resolved_candidate != resolved_base and not resolved_candidate.is_relative_to(resolved_base):
        raise ValueError(f"Path escapes target directory: {candidate}")
    return resolved_candidate


def validate_zip_member_path(member_name: str) -> str:
    """Reject traversal, absolute paths, Windows backslashes, or NUL bytes in ZIP entries."""
    if not member_name or "\x00" in member_name or "\\" in member_name:
        raise ValueError(f"Unsafe ZIP member path: {member_name!r}")
    if member_name.startswith("/"):
        raise ValueError(f"Absolute ZIP member path rejected: {member_name!r}")
    parts = Path(member_name).parts
    if not parts or any(part in ("", ".", "..") for part in parts):
        raise ValueError(f"Path traversal in ZIP member rejected: {member_name!r}")
    return "/".join(parts)


def read_zip_member_bounded(zf: zipfile.ZipFile, member_name: str, max_bytes: int) -> bytes:
    safe_name = validate_zip_member_path(member_name)
    try:
        info = zf.getinfo(safe_name)
    except KeyError as exc:
        raise ValueError(f"Missing ZIP member: {safe_name}") from exc
    if info.is_dir():
        raise ValueError(f"Expected file, got directory in ZIP: {safe_name}")
    if info.file_size > max_bytes:
        raise ValueError(f"ZIP member exceeds byte limit ({info.file_size} > {max_bytes}): {safe_name}")
    with zf.open(info, "r") as handle:
        data = handle.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError(f"Decompressed ZIP member exceeds byte limit: {safe_name}")
    return data


def _sanitize_signer_id(pseudonym: str | None, fallback: str) -> str:
    raw = str(pseudonym or "").strip()
    cleaned = SAFE_PSEUDONYM_RE.sub("_", raw).strip("_")[:64]
    if not cleaned:
        cleaned = SAFE_PSEUDONYM_RE.sub("_", fallback).strip("_")[:64] or "unknown"
    return f"contrib:{cleaned}"


def check_unmirrored_orientation(landmarks: np.ndarray, mask: np.ndarray) -> dict:
    """Verify front-facing unmirrored shoulder geometry (pose left_shoulder.x > right_shoulder.x)."""
    both = (mask[:, 43] == 1) & (mask[:, 44] == 1)
    if not np.any(both):
        return {"checked": False, "likely_mirrored": False, "median_shoulder_dx": None}
    dx = landmarks[both, 43, 0] - landmarks[both, 44, 0]
    median_dx = float(np.median(dx))
    return {
        "checked": True,
        "likely_mirrored": median_dx < -0.02,
        "median_shoulder_dx": round(median_dx, 4),
    }


def trim_boundary_hand_bursts(
    landmarks: np.ndarray,
    mask: np.ndarray,
    timestamps_ms: np.ndarray,
    *,
    max_gap_ms: float = 350.0,
    minimum_hand_points: int = 10,
    leading_window_ms: float = BOUNDARY_LEADING_WINDOW_MS,
    trailing_window_ms: float = BOUNDARY_TRAILING_WINDOW_MS,
    max_burst_ratio: float = BOUNDARY_MAX_BURST_RATIO,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict]:
    """Conservatively trim stray start/stop button-tap hand bursts at clip boundaries.

    Only strips a leading hand segment (starting within ``leading_window_ms`` of clip start)
    or trailing hand segment (ending within ``trailing_window_ms`` of clip end) when it is:
      1. Separated by an empty gap ``> max_gap_ms`` from a longer interior hand segment, AND
      2. Strictly shorter than and at most ``max_burst_ratio`` of the longest remaining segment.

    Never splits a clip into multiple training samples. When multiple substantial segments still
    remain (for example 2x repetitions or fragmented hands), returns ``multi_segment_detected=True``
    so callers and extraction reports can flag the clip transparently.
    """
    xy = np.asarray(landmarks)
    mk = np.asarray(mask)
    times = np.asarray(timestamps_ms, dtype=np.float64)
    n_frames = int(len(times))
    if (
        xy.ndim != 3
        or mk.ndim != 2
        or times.ndim != 1
        or n_frames < 2
        or len(xy) != n_frames
        or len(mk) != n_frames
    ):
        return xy, mk, np.asarray(timestamps_ms), {
            "version": BOUNDARY_TRIM_VERSION,
            "applied": False,
            "segments_before": 0,
            "segments_after": 0,
            "trimmed_leading_bursts": 0,
            "trimmed_trailing_bursts": 0,
            "multi_segment_detected": False,
            "original_frames": n_frames,
            "kept_frames": n_frames,
        }

    observed = mk.astype(bool)
    hand = np.maximum(observed[:, :21].sum(1), observed[:, 21:42].sum(1)) >= int(minimum_hand_points)
    hand_idx = np.flatnonzero(hand)
    if len(hand_idx) == 0:
        return xy, mk, np.asarray(timestamps_ms), {
            "version": BOUNDARY_TRIM_VERSION,
            "applied": False,
            "segments_before": 0,
            "segments_after": 0,
            "trimmed_leading_bursts": 0,
            "trimmed_trailing_bursts": 0,
            "multi_segment_detected": False,
            "original_frames": n_frames,
            "kept_frames": n_frames,
        }

    segments: list[dict] = []
    seg_start = int(hand_idx[0])
    seg_prev = int(hand_idx[0])
    seg_count = 1
    for raw_i in hand_idx[1:]:
        idx = int(raw_i)
        if float(times[idx] - times[seg_prev]) > float(max_gap_ms):
            segments.append({
                "start_index": seg_start,
                "end_index": seg_prev,
                "hand_frames": seg_count,
                "start_ms": float(times[seg_start]),
                "end_ms": float(times[seg_prev]),
            })
            seg_start = idx
            seg_count = 1
        else:
            seg_count += 1
        seg_prev = idx
    segments.append({
        "start_index": seg_start,
        "end_index": seg_prev,
        "hand_frames": seg_count,
        "start_ms": float(times[seg_start]),
        "end_ms": float(times[seg_prev]),
    })

    clip_start_ms = float(times[0])
    clip_end_ms = float(times[-1])
    remaining = list(segments)
    trimmed_leading = 0
    trimmed_trailing = 0

    while len(remaining) >= 2:
        first = remaining[0]
        rest_max = max(seg["hand_frames"] for seg in remaining[1:])
        if (
            (first["start_ms"] - clip_start_ms) <= float(leading_window_ms)
            and first["hand_frames"] < rest_max
            and first["hand_frames"] <= float(max_burst_ratio) * rest_max
        ):
            remaining.pop(0)
            trimmed_leading += 1
        else:
            break

    while len(remaining) >= 2:
        last = remaining[-1]
        rest_max = max(seg["hand_frames"] for seg in remaining[:-1])
        if (
            (clip_end_ms - last["end_ms"]) <= float(trailing_window_ms)
            and last["hand_frames"] < rest_max
            and last["hand_frames"] <= float(max_burst_ratio) * rest_max
        ):
            remaining.pop()
            trimmed_trailing += 1
        else:
            break

    applied = False
    out_xy = xy
    out_mk = mk
    out_times = np.asarray(timestamps_ms)
    if trimmed_leading > 0 or trimmed_trailing > 0:
        kept_start = remaining[0]["start_index"]
        kept_end = remaining[-1]["end_index"] + 1
        if kept_end - kept_start >= 2:
            out_xy = xy[kept_start:kept_end]
            out_mk = mk[kept_start:kept_end]
            out_times = out_times[kept_start:kept_end]
            applied = True

    report = {
        "version": BOUNDARY_TRIM_VERSION,
        "applied": applied,
        "segments_before": len(segments),
        "segments_after": len(remaining),
        "trimmed_leading_bursts": trimmed_leading,
        "trimmed_trailing_bursts": trimmed_trailing,
        "multi_segment_detected": len(remaining) > 1,
        "original_frames": n_frames,
        "kept_frames": int(len(out_times)),
        "kept_start_ms": round(float(out_times[0]), 2),
        "kept_end_ms": round(float(out_times[-1]), 2),
    }
    return out_xy, out_mk, out_times, report


def _decode_jpeg_rgb(raw_bytes: bytes) -> np.ndarray:
    import cv2

    if len(raw_bytes) < 4 or raw_bytes[:2] != b"\xff\xd8" or raw_bytes[-2:] != b"\xff\xd9":
        raise ValueError("Invalid JPEG magic bytes in export archive.")
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None or bgr.ndim != 3 or bgr.shape[2] != 3:
        raise ValueError("Failed to decode JPEG frame from export archive.")
    return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


def read_dir_member_bounded(export_dir: Path, member_name: str, max_bytes: int) -> bytes:
    """Safely read a bounded file inside an unpacked export directory (no traversal or symlink escape)."""
    safe_name = validate_zip_member_path(member_name)
    resolved_root = Path(export_dir).resolve()
    raw_target = resolved_root / safe_name
    # Reject symlinks anywhere along the relative path before resolving.
    probe = resolved_root
    for part in Path(safe_name).parts:
        probe = probe / part
        if probe.is_symlink():
            raise ValueError(f"Symlink rejected in export directory: {safe_name}")
    target = ensure_within(resolved_root, raw_target)
    if not target.exists():
        raise ValueError(f"Missing export file: {safe_name}")
    if not target.is_file():
        raise ValueError(f"Expected file, got non-file in export directory: {safe_name}")
    file_size = target.stat().st_size
    if file_size > max_bytes:
        raise ValueError(f"Export file exceeds byte limit ({file_size} > {max_bytes}): {safe_name}")
    with target.open("rb") as handle:
        data = handle.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError(f"Export file exceeds byte limit: {safe_name}")
    return data


def _extract_sample_from_reader(
    read_member,
    row: dict,
    assets_dir: Path,
) -> dict:
    """Extract MediaPipe xy49 landmarks directly from verified JPEG frames via a bounded member reader."""
    import mediapipe as mp

    frames_json_path = validate_zip_member_path(str(row.get("frames_json_path") or ""))
    sample_dir = str(Path(frames_json_path).parent.as_posix())
    frames_json_bytes = read_member(frames_json_path, MAX_FRAMES_JSON_BYTES)
    expected_json_sha = str(row.get("frames_json_sha256") or "").strip().lower()
    if expected_json_sha and hashlib.sha256(frames_json_bytes).hexdigest() != expected_json_sha:
        raise ValueError("frames.json SHA-256 mismatch inside export archive.")

    frames_doc = json.loads(frames_json_bytes.decode("utf-8"))
    declared_frames = frames_doc.get("frames")
    if not isinstance(declared_frames, list) or not (2 <= len(declared_frames) <= MAX_FRAMES_PER_SAMPLE):
        raise ValueError(f"Invalid frame count in export sample: {len(declared_frames) if isinstance(declared_frames, list) else 0}")

    hand_model, pose_model = create_landmarkers(assets_dir)
    coordinates, masks, times = [], [], []
    width = height = 0
    last_stamp = -1
    try:
        with hand_model, pose_model:
            for idx, entry in enumerate(declared_frames):
                rel_frame = validate_zip_member_path(str(entry.get("path") or ""))
                if not rel_frame.startswith("frames/") or not rel_frame.endswith(".jpg"):
                    raise ValueError(f"Unexpected frame path in frames.json: {rel_frame}")
                member_path = validate_zip_member_path(f"{sample_dir}/{rel_frame}")
                jpeg_bytes = read_member(member_path, MAX_JPEG_BYTES)
                expected_sha = str(entry.get("sha256") or "").strip().lower()
                if expected_sha and hashlib.sha256(jpeg_bytes).hexdigest() != expected_sha:
                    raise ValueError(f"Frame SHA-256 mismatch for {member_path}")

                rgb = _decode_jpeg_rgb(jpeg_bytes)
                fh, fw = int(rgb.shape[0]), int(rgb.shape[1])
                if idx == 0:
                    width, height = fw, fh
                elif (fw, fh) != (width, height):
                    raise ValueError("Inconsistent frame dimensions within export sample.")

                ts_raw = float(entry.get("timestamp_ms", idx * (1000.0 / 15.0)))
                stamp = int(round(ts_raw))
                if stamp <= last_stamp:
                    stamp = last_stamp + 1
                last_stamp = stamp

                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                xy, mask = map_results(
                    hand_model.detect_for_video(image, stamp),
                    pose_model.detect_for_video(image, stamp),
                )
                coordinates.append(xy)
                masks.append(mask)
                times.append(float(stamp))
    finally:
        pass

    return {
        "landmarks": np.asarray(coordinates, dtype=np.float32),
        "mask": np.asarray(masks, dtype=np.uint8),
        "timestamps_ms": np.asarray(times, dtype=np.float64),
        "width": width,
        "height": height,
        "decoded_frames": len(times),
        "timestamp_source": "export_frames_json",
    }


def extract_sample_from_export_zip(
    zf: zipfile.ZipFile,
    row: dict,
    assets_dir: Path,
) -> dict:
    """Extract MediaPipe xy49 landmarks directly from verified JPEG frames inside a Bunga export ZIP."""
    return _extract_sample_from_reader(
        lambda member, limit: read_zip_member_bounded(zf, member, limit),
        row,
        assets_dir,
    )


def extract_sample_from_export_dir(
    export_dir: Path,
    row: dict,
    assets_dir: Path,
) -> dict:
    """Extract MediaPipe xy49 landmarks directly from verified JPEG frames inside an unpacked export directory."""
    return _extract_sample_from_reader(
        lambda member, limit: read_dir_member_bounded(export_dir, member, limit),
        row,
        assets_dir,
    )


def _discover_export_sources(exports_path: Path) -> list[tuple[str, Path]]:
    """Discover export ZIP files and/or unpacked export directories containing manifest.csv."""
    if exports_path.is_file() and exports_path.suffix.lower() == ".zip":
        return [("zip", exports_path)]
    if exports_path.is_dir():
        if (exports_path / "manifest.csv").is_file() and not (exports_path / "manifest.csv").is_symlink():
            return [("dir", exports_path)]
        sources: list[tuple[str, Path]] = []
        for entry in sorted(exports_path.iterdir(), key=lambda p: p.name):
            if entry.is_symlink():
                continue
            if entry.is_file() and entry.suffix.lower() == ".zip":
                sources.append(("zip", entry))
            elif entry.is_dir():
                manifest_file = entry / "manifest.csv"
                if manifest_file.is_file() and not manifest_file.is_symlink():
                    sources.append(("dir", entry))
        if not sources:
            raise ValueError(f"No .zip export archives or unpacked export directories found at {exports_path}")
        return sources
    raise ValueError(f"Expected a .zip file or directory of export .zip/folders: {exports_path}")


def import_export_zips(
    exports_path: Path,
    output_dir: Path,
    assets_dir: Path,
    *,
    feature_version: str = FEATURE_VERSION_V2,
    reject_mirrored: bool = True,
) -> dict:
    """Import export ZIP file(s) and/or unpacked export directories into verified .npz feature caches."""
    exports_path = Path(exports_path).resolve()
    output_dir = Path(output_dir).resolve()
    assets_dir = Path(assets_dir).resolve()
    spec = get_feature_spec(feature_version)
    identity = extractor_identity(assets_dir)

    export_sources = _discover_export_sources(exports_path)

    features_dir = output_dir / "features"
    features_dir.mkdir(parents=True, exist_ok=True)

    seen_cids: set[str] = set()
    seen_source_hashes: set[str] = set()
    rows_out: list[dict] = []
    skipped_non_canonical: list[dict] = []
    skipped_duplicates: list[dict] = []

    for source_kind, source_path in export_sources:
        if source_kind == "zip":
            source_sha_digest = file_hash(source_path)
            zf_ctx = zipfile.ZipFile(source_path, "r")
        else:
            source_sha_digest = file_hash(ensure_within(source_path, source_path / "manifest.csv"))
            zf_ctx = None

        try:
            if zf_ctx is not None:
                for member_name in zf_ctx.namelist():
                    validate_zip_member_path(member_name)
                manifest_bytes = read_zip_member_bounded(zf_ctx, "manifest.csv", MAX_MANIFEST_BYTES)
                read_member = lambda member, limit, _zf=zf_ctx: read_zip_member_bounded(_zf, member, limit)
            else:
                manifest_bytes = read_dir_member_bounded(source_path, "manifest.csv", MAX_MANIFEST_BYTES)
                read_member = lambda member, limit, _dir=source_path: read_dir_member_bounded(_dir, member, limit)

            reader = csv.DictReader(io.StringIO(manifest_bytes.decode("utf-8")))
            manifest_rows = list(reader)

            for row in manifest_rows:
                cid = str(row.get("contribution_id") or "").strip()
                if not SAFE_ID_RE.fullmatch(cid):
                    raise ValueError(f"Invalid contribution_id in {source_path.name}: {cid!r}")
                raw_label = str(row.get("label_display_name") or row.get("label_code") or "").strip()
                canonical_label = CANONICAL_LABEL_MAP.get(_normalize_label_text(raw_label))
                if canonical_label is None:
                    skipped_non_canonical.append({
                        "contribution_id": cid,
                        "zip_file": source_path.name,
                        "raw_label": raw_label,
                    })
                    continue

                source_sha = str(row.get("source_sha256") or "").strip().lower()
                if cid in seen_cids or (source_sha and source_sha in seen_source_hashes):
                    skipped_duplicates.append({
                        "contribution_id": cid,
                        "zip_file": source_path.name,
                        "label": canonical_label,
                    })
                    continue
                seen_cids.add(cid)
                if source_sha:
                    seen_source_hashes.add(source_sha)

                signer_id = _sanitize_signer_id(row.get("signer_pseudonym"), fallback=cid[:8])
                cache_path = ensure_within(features_dir, features_dir / f"{cid}.npz")
                meta_path = ensure_within(features_dir, features_dir / f"{cid}.json")

                if meta_path.exists() and cache_path.exists():
                    existing = json.loads(meta_path.read_text(encoding="utf-8"))
                    if (
                        existing.get("preprocess_hash") == spec["preprocess_hash"]
                        and existing.get("extractor") == identity
                        and existing.get("cache_sha256") == file_hash(cache_path)
                        and existing.get("label") == canonical_label
                        and (existing.get("boundary_trim") or {}).get("version") == BOUNDARY_TRIM_VERSION
                    ):
                        rows_out.append(existing)
                        continue

                info: dict = {
                    "id": cid,
                    "contribution_id": cid,
                    "source": "contribution_export",
                    "export_kind": source_kind,
                    "zip_file": source_path.name,
                    "zip_sha256": source_sha_digest,
                    "source_sha256": source_sha or None,
                    "signer_id": signer_id,
                    "label": canonical_label,
                    "class_index": LABELS.index(canonical_label),
                    "feature_version": spec["feature_version"],
                    "preprocess_hash": spec["preprocess_hash"],
                    "extractor": identity,
                }

                try:
                    extracted = _extract_sample_from_reader(read_member, row, assets_dir)
                    trimmed_lm, trimmed_mk, trimmed_times, trim_info = trim_boundary_hand_bursts(
                        extracted["landmarks"],
                        extracted["mask"],
                        extracted["timestamps_ms"],
                        max_gap_ms=float(spec["preprocess"]["max_gap_ms"]),
                        minimum_hand_points=int(spec["preprocess"]["minimum_hand_points"]),
                    )
                    orientation = check_unmirrored_orientation(trimmed_lm, trimmed_mk)
                    info["orientation_check"] = orientation
                    info["boundary_trim"] = trim_info
                    info["multi_segment_detected"] = bool(trim_info["multi_segment_detected"])
                    info["decoded_frames"] = extracted["decoded_frames"]
                    info["timestamp_source"] = extracted["timestamp_source"]
                    if reject_mirrored and orientation["likely_mirrored"]:
                        info.update(usable=False, reason="likely_mirrored_orientation")
                        features = np.empty((0, spec["feature_count"]), dtype=np.float32)
                    else:
                        transformed = preprocess(
                            trimmed_lm,
                            trimmed_mk,
                            trimmed_times,
                            extracted["width"],
                            extracted["height"],
                            feature_version=spec["feature_version"],
                        )
                        info.update(usable=True, quality=transformed.quality)
                        features = transformed.values

                    tmp_path = cache_path.with_suffix(".tmp")
                    with tmp_path.open("wb") as handle:
                        np.savez_compressed(
                            handle,
                            features=features,
                            landmarks=trimmed_lm,
                            mask=trimmed_mk,
                            timestamps_ms=trimmed_times,
                            width=extracted["width"],
                            height=extracted["height"],
                        )
                    tmp_path.replace(cache_path)
                    info["npz_path"] = str(cache_path)
                    info["cache_sha256"] = file_hash(cache_path)
                except InvalidSequence as exc:
                    info.update(usable=False, reason=exc.code)
                except Exception as exc:
                    info.update(usable=False, reason="extraction_error", detail=str(exc))

                write_json(meta_path, info)
                rows_out.append(info)
        finally:
            if zf_ctx is not None:
                zf_ctx.close()

    usable_rows = [r for r in rows_out if r.get("usable")]
    mirrored_count = sum(1 for r in rows_out if (r.get("orientation_check") or {}).get("likely_mirrored"))
    multi_segment_count = sum(1 for r in rows_out if r.get("multi_segment_detected"))
    boundary_trimmed_count = sum(1 for r in rows_out if (r.get("boundary_trim") or {}).get("applied"))
    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "feature_version": spec["feature_version"],
        "preprocess_hash": spec["preprocess_hash"],
        "extractor": identity,
        "zip_files": [p.name for _, p in export_sources],
        "export_sources": [{"kind": kind, "name": p.name} for kind, p in export_sources],
        "total_canonical": len(rows_out),
        "usable": len(usable_rows),
        "unusable": len(rows_out) - len(usable_rows),
        "likely_mirrored_flagged": mirrored_count,
        "boundary_trimmed_count": boundary_trimmed_count,
        "multi_segment_flagged": multi_segment_count,
        "skipped_non_canonical_count": len(skipped_non_canonical),
        "skipped_duplicates_count": len(skipped_duplicates),
        "usable_by_signer": dict(Counter(r["signer_id"] for r in usable_rows)),
        "usable_by_label": dict(Counter(r["label"] for r in usable_rows)),
        "unusable_by_reason": dict(Counter(r.get("reason", "unknown") for r in rows_out if not r.get("usable"))),
        "skipped_non_canonical": skipped_non_canonical,
        "rows": sorted(rows_out, key=lambda r: (r["signer_id"], r["label"], r["id"])),
    }
    write_json(output_dir / "contributions_extraction.json", summary)
    return summary


def _load_external_staging_entries(
    staging_root: Path,
    *,
    feature_version: str = FEATURE_VERSION_V2,
) -> dict[str, list[dict]]:
    """Load verified external staging entries respecting strict anti-leakage boundaries.

    Returns buckets:
      - ``retrain_positive``: WL-BISINDO approved positives with ``positive_split == 'retrain_candidate'``
      - ``unseen_val_positive``: WL-BISINDO approved positives with ``positive_split == 'unseen_val'``
      - ``ood_val``: real OOD clips with ``ood_split == 'val'`` (Hard OOD + Natural OOD)
    NEVER loads ``locked_unseen_test`` (wl_signer_04), ``ood_test``, ``reserve``, or ``rejected_dialect_mismatch``.
    """
    staging_root = Path(staging_root).resolve()
    manifest_csv = ensure_within(staging_root, staging_root / "external_manifest.csv")
    if not manifest_csv.exists():
        raise ValueError(f"External staging manifest not found: {manifest_csv}")

    buckets: dict[str, list[dict]] = {
        "retrain_positive": [],
        "unseen_val_positive": [],
        "ood_val": [],
    }
    with manifest_csv.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            if str(row.get("preprocess_usable", "")).lower() != "true":
                continue
            role = str(row.get("role") or "")
            ood_split = str(row.get("ood_split") or "all")
            rel = Path(str(row["file_path"]))
            npz_rel = Path("_extracted_npz") / role / ood_split / ("__".join(rel.with_suffix("").parts) + ".npz")
            npz_path = ensure_within(staging_root, staging_root / npz_rel)
            if not npz_path.exists():
                continue

            if role == "pos_candidate_review" and row.get("review_status") == "approved_positive":
                label = str(row.get("mapped_label") or "")
                if label not in LABELS:
                    continue
                pos_split = str(row.get("positive_split") or "")
                entry = {
                    "id": f"ext:{row['sha256'][:16]}",
                    "source": "wl_bisindo",
                    "signer_id": str(row.get("signer_id") or "wl_unknown"),
                    "label": label,
                    "class_index": LABELS.index(label),
                    "npz_path": str(npz_path),
                    "cache_sha256": file_hash(npz_path),
                    "feature_version": feature_version,
                    "needs_preprocess_from_raw": True,
                }
                if pos_split == "retrain_candidate":
                    buckets["retrain_positive"].append(entry)
                elif pos_split == "unseen_val":
                    buckets["unseen_val_positive"].append(entry)
            elif role in ("ood_unknown_sign", "ood_non_sign") and ood_split == "val":
                buckets["ood_val"].append({
                    "id": f"oodval:{row['sha256'][:16]}",
                    "source": str(row.get("source_name") or role),
                    "role": role,
                    "signer_id": str(row.get("signer_id") or "ood_unknown"),
                    "original_label": str(row.get("original_label") or ""),
                    "npz_path": str(npz_path),
                    "cache_sha256": file_hash(npz_path),
                    "feature_version": feature_version,
                    "needs_preprocess_from_raw": True,
                })
    return buckets


def prepare_multisigner_dataset(
    base_work: Path,
    output_work: Path,
    *,
    contributions_report: Path | None = None,
    external_staging: Path | None = None,
    mode: str = "production",
    holdout_signer: str | None = None,
    feature_version: str = FEATURE_VERSION_V2,
) -> dict:
    """Build a versioned, hash-locked multi-signer training/validation/OOD manifest for temporal-v3.

    Modes:
      - ``cross_signer``: holds out every clip from ``holdout_signer`` (e.g., Bunga's 40 classes)
        into ``test`` so 40-class unseen-signer generalization can be evaluated with zero leakage.
      - ``production``: places all non-validation signers into ``train`` (for final deployment),
        using ``wl_signer_03`` + base validation split for model selection & real OOD calibration,
        while leaving ``wl_signer_04`` locked externally.
    """
    if mode not in ("production", "cross_signer"):
        raise ValueError("mode must be 'production' or 'cross_signer'.")
    if mode == "cross_signer" and not holdout_signer:
        raise ValueError("holdout_signer is required when mode='cross_signer'.")

    base_work = Path(base_work).resolve()
    output_work = Path(output_work).resolve()
    output_work.mkdir(parents=True, exist_ok=True)
    spec = get_feature_spec(feature_version)

    base_manifest = json.loads((base_work / "manifest.json").read_text(encoding="utf-8"))
    base_extraction = json.loads((base_work / "extraction.json").read_text(encoding="utf-8"))
    if base_manifest.get("feature_version") != feature_version:
        raise ValueError(f"Base work feature_version mismatch: {base_manifest.get('feature_version')} != {feature_version}")
    base_ext_by_id = {r["id"]: r for r in base_extraction["rows"]}

    samples: list[dict] = []
    for row in base_manifest["rows"]:
        if not row.get("included"):
            continue
        ext_info = base_ext_by_id.get(row["id"])
        if not ext_info or not ext_info.get("usable"):
            continue
        npz_path = ensure_within(base_work / "features", base_work / "features" / f"{row['id']}.npz")
        # Preserve Kaggle's held-out validation/test splits; train split feeds fit/train.
        split = row["split"]
        inner_split = row.get("inner_split")
        if mode == "cross_signer":
            # In cross-signer mode, the holdout signer is the 40-class test set; Kaggle train+test feed fit/train
            # consistently (test clips enter inner_split='fit'), while Kaggle selection & validation remain intact.
            if row["split"] == "test":
                split, inner_split = "train", "fit"
            elif row["split"] == "train":
                split = "train"
            else:
                split, inner_split = "validation", None
        samples.append({
            "id": f"kaggle:{row['id']}",
            "source": "kaggle_bisindo_40",
            "signer_id": "kaggle_s0",
            "label": row["label"],
            "class_index": int(row["class_index"]),
            "split": split,
            "inner_split": inner_split if split == "train" else None,
            "npz_path": str(npz_path),
            "cache_sha256": ext_info["cache_sha256"],
            "needs_preprocess_from_raw": False,
        })

    contrib_signers: set[str] = set()
    holdout_excluded: list[dict] = []
    if contributions_report is not None:
        report_path = Path(contributions_report).resolve()
        contrib_doc = json.loads(report_path.read_text(encoding="utf-8"))
        if contrib_doc.get("preprocess_hash") != spec["preprocess_hash"]:
            raise ValueError("Contribution extraction preprocess_hash does not match target feature_version.")
        for row in contrib_doc.get("rows", []):
            sid = str(row["signer_id"])
            if not row.get("usable"):
                if mode == "cross_signer" and sid == holdout_signer:
                    holdout_excluded.append({
                        "id": f"contrib:{row['id']}",
                        "signer_id": sid,
                        "label": row["label"],
                        "class_index": int(row["class_index"]),
                        "reason": str(row.get("reason") or "unusable"),
                        "multi_segment_detected": bool(row.get("multi_segment_detected", False)),
                    })
                continue
            contrib_signers.add(sid)
            if mode == "cross_signer" and sid == holdout_signer:
                split, inner = "test", None
            else:
                split, inner = "train", "fit"
            samples.append({
                "id": f"contrib:{row['id']}",
                "source": "contribution_export",
                "signer_id": sid,
                "label": row["label"],
                "class_index": int(row["class_index"]),
                "split": split,
                "inner_split": inner,
                "npz_path": str(Path(row["npz_path"]).resolve()),
                "cache_sha256": row["cache_sha256"],
                "needs_preprocess_from_raw": False,
            })

    if mode == "cross_signer" and holdout_signer not in contrib_signers:
        raise ValueError(
            f"holdout_signer={holdout_signer!r} not found in imported contributions: {sorted(contrib_signers)}"
        )

    unseen_val_samples: list[dict] = []
    ood_val_samples: list[dict] = []
    if external_staging is not None:
        ext_buckets = _load_external_staging_entries(external_staging, feature_version=feature_version)
        for entry in ext_buckets["retrain_positive"]:
            samples.append({
                **entry,
                "split": "train",
                "inner_split": "fit",
            })
        unseen_val_samples = ext_buckets["unseen_val_positive"]
        ood_val_samples = ext_buckets["ood_val"]

    train_signers = sorted({s["signer_id"] for s in samples if s["split"] == "train"})
    manifest = {
        "version": 2,
        "format": "multisigner_manifest_v1",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "mode": mode,
        "holdout_signer": holdout_signer if mode == "cross_signer" else None,
        "feature_version": spec["feature_version"],
        "preprocess_hash": spec["preprocess_hash"],
        "labels": list(LABELS),
        "extractor": base_extraction["extractor"],
        "split_status": (
            f"multisigner_cross_signer_holdout:{holdout_signer}"
            if mode == "cross_signer"
            else "multisigner_production_with_external_unseen_val"
        ),
        "signer_independent": bool(mode == "cross_signer" or unseen_val_samples),
        "train_signers": train_signers,
        "counts_by_split": dict(Counter(s["split"] for s in samples)),
        "counts_by_signer": dict(Counter(s["signer_id"] for s in samples)),
        "unseen_val_count": len(unseen_val_samples),
        "ood_val_count": len(ood_val_samples),
        "holdout_unusable_count": len(holdout_excluded),
        "holdout_excluded": holdout_excluded,
        "samples": samples,
        "unseen_val_samples": unseen_val_samples,
        "ood_val_samples": ood_val_samples,
        "limitations": [
            "External locked test (wl_signer_04) and ood_test are excluded from this manifest to prevent leakage.",
            "Report cross-signer 40-class metrics separately from same-signer metrics.",
        ],
    }
    manifest["manifest_hash"] = canonical_hash(manifest)
    write_json(output_work / "multisigner_manifest.json", manifest)
    return manifest
