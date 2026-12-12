"""Pinned MediaPipe Tasks extraction. CPU landmark extraction is not model training."""
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
import json
import multiprocessing
import os
from pathlib import Path
import urllib.request
import numpy as np
from app.words.contract import (
    FEATURE_VERSION,
    FEATURE_VERSION_V2,
    LABELS,
    POSE_INDICES,
    canonical_hash,
    get_feature_spec,
)
from .data import file_hash, load_manifest, write_json
from app.words.features import InvalidSequence, preprocess

ASSETS = {
    "hand_landmarker.task": "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    "pose_landmarker_lite.task": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
}


def fetch_assets(directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    lock = directory / "assets.json"
    old = json.loads(lock.read_text()) if lock.exists() else {}
    result = {}
    for name, url in ASSETS.items():
        target = directory / name
        if target.exists() and name in old and file_hash(target) == old[name]["sha256"]:
            result[name] = old[name]
            continue
        temporary = target.with_suffix(".download")
        size = 0
        try:
            with urllib.request.urlopen(url, timeout=60) as response, temporary.open("wb") as handle:
                while chunk := response.read(65536):
                    size += len(chunk)
                    if size > 50 * 1024 * 1024:
                        raise ValueError("Extractor asset exceeds size limit.")
                    handle.write(chunk)
            if size < 1024:
                raise ValueError("Incomplete extractor asset.")
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
        result[name] = {"url": url, "sha256": file_hash(target), "bytes": target.stat().st_size}
    write_json(lock, result)
    return result


def extractor_identity(directory):
    import importlib.metadata
    directory = Path(directory)
    lock = json.loads((directory / "assets.json").read_text())
    for name in ASSETS:
        if name not in lock or file_hash(directory / name) != lock[name]["sha256"]:
            raise ValueError("MediaPipe asset checksum mismatch; do not silently replace extractors.")
    return {"runtime": "mediapipe-tasks-python", "version": importlib.metadata.version("mediapipe"),
            "assets": lock, "running_mode": "VIDEO", "num_hands": 2, "num_poses": 1,
            "min_detection_confidence": .5, "min_presence_confidence": .5,
            "min_tracking_confidence": .5, "pose_visibility": .5,
            "orientation": "unmirrored", "hand_slots": "MediaPipe handedness Left then Right"}


def _initialize_worker(log_path):
    os.environ["TF_CPP_MIN_LOG_LEVEL"] = "3"
    os.environ["GLOG_minloglevel"] = "2"
    os.environ["OMP_NUM_THREADS"] = "1"
    # Native TFLite diagnostics stay in a local log, not in progress output.
    fd = os.open(log_path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    os.dup2(fd, 2)
    os.close(fd)


def open_video(path):
    """Open a video and return (capture, width, height, fps) with the contract checks."""
    import cv2
    cv2.setNumThreads(1)
    capture = cv2.VideoCapture(str(path))
    if not capture.isOpened():
        raise ValueError("Video cannot be opened.")
    width, height = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)), int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = capture.get(cv2.CAP_PROP_FPS)
    if not np.isfinite(fps) or fps <= 0:
        capture.release()
        raise ValueError("Video has no usable timestamps/frame rate.")
    return capture, width, height, fps


def sampled_frames(capture, fps, state):
    """Yield (timestamp_ms, RGB frame) at 15 Hz from decoded PTS.

    Shared by training extraction and the browser parity export so both see
    exactly the same frames. ``state`` receives decoded_frames/fallback.
    """
    import cv2
    index, next_sample, last_timestamp, count = 0, 0., -1, 0
    state.update(decoded_frames=0, fallback=False)
    while True:
        ok, frame = capture.read()
        if not ok:
            break
        timestamp = float(capture.get(cv2.CAP_PROP_POS_MSEC))
        if not np.isfinite(timestamp) or (index and timestamp <= last_timestamp):
            timestamp, state["fallback"] = index * 1000 / fps, True
        index += 1
        state["decoded_frames"] = index
        if timestamp + 0.001 < next_sample:
            continue
        stamp = int(round(timestamp))
        if stamp <= last_timestamp:
            raise ValueError("Decoded timestamps do not increase.")
        last_timestamp = stamp
        next_sample = timestamp + 1000 / 15 - 1
        if count >= 150:
            raise ValueError("Raw sequence exceeds frame contract.")
        count += 1
        yield stamp, cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)


def create_landmarkers(assets):
    """Fresh VIDEO-mode landmarkers. Trackers must be reset per video."""
    from mediapipe.tasks import python
    from mediapipe.tasks.python import vision
    base = python.BaseOptions
    hands_options = vision.HandLandmarkerOptions(
        base_options=base(model_asset_path=str(Path(assets) / "hand_landmarker.task")),
        running_mode=vision.RunningMode.VIDEO, num_hands=2)
    pose_options = vision.PoseLandmarkerOptions(
        base_options=base(model_asset_path=str(Path(assets) / "pose_landmarker_lite.task")),
        running_mode=vision.RunningMode.VIDEO, num_poses=1)
    hand_model = vision.HandLandmarker.create_from_options(hands_options)
    try:
        return hand_model, vision.PoseLandmarker.create_from_options(pose_options)
    except BaseException:
        hand_model.close()
        raise


POSE_WRIST_MIN_SEPARATION = 0.08
POSE_WRIST_MATCH_MAX_DIST = 0.12
POSE_WRIST_SINGLE_MATCH_DIST = 0.07


def disambiguate_hand_slot(
    reported_slot: int,
    wrist_x: float,
    wrist_y: float,
    pose_xy: np.ndarray,
    pose_mask: np.ndarray,
    detected_hand_count: int,
) -> int:
    """Correct MediaPipe handedness flicker using anatomical pose wrists (indices 47=L, 48=R)."""
    has_left = bool(pose_mask[47])
    has_right = bool(pose_mask[48])
    if has_left and has_right:
        lx, ly = float(pose_xy[47, 0]), float(pose_xy[47, 1])
        rx, ry = float(pose_xy[48, 0]), float(pose_xy[48, 1])
        wrist_sep = float(np.hypot(lx - rx, ly - ry))
        if wrist_sep < POSE_WRIST_MIN_SEPARATION:
            return reported_slot
        d_left = float(np.hypot(wrist_x - lx, wrist_y - ly))
        d_right = float(np.hypot(wrist_x - rx, wrist_y - ry))
        if reported_slot == 0 and d_right < POSE_WRIST_MATCH_MAX_DIST and d_right * 2.0 < d_left:
            return 1
        if reported_slot == 1 and d_left < POSE_WRIST_MATCH_MAX_DIST and d_left * 2.0 < d_right:
            return 0
        return reported_slot
    if detected_hand_count == 1:
        if reported_slot == 0 and has_right and not has_left:
            d_right = float(np.hypot(wrist_x - float(pose_xy[48, 0]), wrist_y - float(pose_xy[48, 1])))
            if d_right < POSE_WRIST_SINGLE_MATCH_DIST:
                return 1
        elif reported_slot == 1 and has_left and not has_right:
            d_left = float(np.hypot(wrist_x - float(pose_xy[47, 0]), wrist_y - float(pose_xy[47, 1])))
            if d_left < POSE_WRIST_SINGLE_MATCH_DIST:
                return 0
    return reported_slot


def map_results(hand_result, pose_result):
    """Map MediaPipe results to the bisindo.xy49.v1 slots and observation mask."""
    xy, mask = np.zeros((49, 2), np.float32), np.zeros(49, np.uint8)
    if pose_result and pose_result.pose_landmarks:
        for output, source in enumerate(POSE_INDICES, 42):
            point = pose_result.pose_landmarks[0][source]
            if point.visibility >= .5 and point.presence >= .5:
                xy[output] = [point.x, point.y]
                mask[output] = 1
    hand_landmarks = hand_result.hand_landmarks if hand_result else []
    handedness = hand_result.handedness if hand_result else []
    valid_hands = [
        (points, categories[0])
        for points, categories in zip(hand_landmarks, handedness)
        if categories and len(points) == 21
    ]
    scores = [-1., -1.]
    for points, category in valid_hands:
        reported_slot = 0 if category.category_name == "Left" else 1
        slot = disambiguate_hand_slot(
            reported_slot,
            float(points[0].x),
            float(points[0].y),
            xy,
            mask,
            len(valid_hands),
        )
        if category.score <= scores[slot]:
            continue
        scores[slot] = category.score
        xy[slot * 21:(slot + 1) * 21] = [[p.x, p.y] for p in points]
        mask[slot * 21:(slot + 1) * 21] = 1
    return xy, mask


def extract_video(path, assets):
    import mediapipe as mp
    capture, width, height, fps = open_video(path)
    coordinates, masks, times, state = [], [], [], {}
    try:
        # Reset trackers per video. Never carry tracker state across dataset splits.
        hand_model, pose_model = create_landmarkers(assets)
        with hand_model, pose_model:
            for stamp, rgb in sampled_frames(capture, fps, state):
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                xy, mask = map_results(hand_model.detect_for_video(image, stamp),
                                       pose_model.detect_for_video(image, stamp))
                coordinates.append(xy)
                masks.append(mask)
                times.append(stamp)
    finally:
        capture.release()
    return {"landmarks": np.asarray(coordinates), "mask": np.asarray(masks),
            "timestamps_ms": np.asarray(times, dtype=np.float64), "width": width, "height": height,
            "decoded_frames": state.get("decoded_frames", 0),
            "timestamp_source": "fps_fallback" if state.get("fallback") else "decoded_pts"}


def _extract_one(row, raw, work, assets, identity, feature_version=FEATURE_VERSION):
    spec = get_feature_spec(feature_version)
    cache = Path(work) / "features" / (row["id"] + ".npz")
    metadata = cache.with_suffix(".json")
    source = Path(raw) / row["path"]
    if file_hash(source) != row["sha256"]:
        raise ValueError("Raw video changed after manifest preparation.")
    if metadata.exists() and cache.exists():
        old = json.loads(metadata.read_text())
        if (old.get("preprocess_hash") == spec["preprocess_hash"] and old.get("extractor") == identity
                and old.get("cache_sha256") == file_hash(cache)):
            return old
    result = extract_video(source, assets)
    info = {"id": row["id"], "path": row["path"], "label": row["label"], "split": row["split"],
            "feature_version": spec["feature_version"],
            "preprocess_hash": spec["preprocess_hash"], "extractor": identity,
            "decoded_frames": result["decoded_frames"], "timestamp_source": result["timestamp_source"]}
    try:
        transformed = preprocess(
            result["landmarks"], result["mask"], result["timestamps_ms"],
            result["width"], result["height"], feature_version=spec["feature_version"],
        )
        info.update(usable=True, quality=transformed.quality)
        features = transformed.values
    except InvalidSequence as error:
        info.update(usable=False, reason=error.code)
        features = np.empty((0, spec["feature_count"]), np.float32)
    cache.parent.mkdir(parents=True, exist_ok=True)
    temporary = cache.with_suffix(".tmp")
    with temporary.open("wb") as handle:
        np.savez_compressed(handle, features=features, landmarks=result["landmarks"], mask=result["mask"],
                            timestamps_ms=result["timestamps_ms"], width=result["width"], height=result["height"])
    temporary.replace(cache)
    info["cache_sha256"] = file_hash(cache)
    write_json(metadata, info)
    return info


def extract_dataset(work, assets, workers=2, limit=None, feature_version=None):
    work, assets = Path(work).resolve(), Path(assets).resolve()
    manifest = load_manifest(work)
    resolved_fv = feature_version or manifest.get("feature_version", FEATURE_VERSION)
    spec = get_feature_spec(resolved_fv)
    identity = extractor_identity(assets)
    rows = [r for r in manifest["rows"] if r["included"]]
    if limit:
        # Balanced pilot, not the first alphabetically sorted classes only.
        rows = [r for label in manifest["labels"] for r in [x for x in rows if x["label"] == label][:limit]]
    results = []
    with ProcessPoolExecutor(max_workers=workers, mp_context=multiprocessing.get_context("spawn"),
                             initializer=_initialize_worker, initargs=(str(work / "extraction-native.log"),)) as pool:
        futures = {
            pool.submit(_extract_one, row, manifest["raw_root"], work, assets, identity, resolved_fv): row
            for row in rows
        }
        for future in as_completed(futures):
            row = futures[future]
            try:
                result = future.result()
            except Exception as error:
                result = {"id": row["id"], "path": row["path"], "label": row["label"],
                          "split": row["split"], "usable": False, "reason": "extraction_error",
                          "detail": str(error)}
            results.append(result)
            if len(results) % 40 == 0 or len(results) == len(rows):
                print(json.dumps({"extracted": len(results), "total": len(rows),
                                  "usable": sum(r["usable"] for r in results)}), flush=True)
    report = {"manifest_hash": manifest["manifest_hash"], "feature_version": spec["feature_version"],
              "preprocess_hash": spec["preprocess_hash"], "extractor": identity,
              "pilot": bool(limit), "rows": sorted(results, key=lambda r: r["path"])}
    write_json(work / ("pilot_extraction.json" if limit else "extraction.json"), report)
    return report


def recompute_features(source_work, target_work, feature_version=FEATURE_VERSION_V2):
    """Recompute versioned feature tensors from verified raw landmarks in an existing work dir.

    Preserves the exact train/validation/test and fit/selection splits so v2 models
    are apples-to-apples comparable against baseline-v1 without re-decoding 2,000 MP4s.
    """
    source_work, target_work = Path(source_work).resolve(), Path(target_work).resolve()
    spec = get_feature_spec(feature_version)
    source_manifest = load_manifest(source_work)
    source_extraction = json.loads((source_work / "extraction.json").read_text())
    if source_extraction.get("pilot") or source_extraction["manifest_hash"] != source_manifest["manifest_hash"]:
        raise ValueError("Full, matching source extraction is required for feature recomputation.")
    source_rows = {row["id"]: row for row in source_extraction["rows"]}
    identity = source_extraction["extractor"]

    new_manifest = dict(source_manifest)
    new_manifest.pop("manifest_hash", None)
    new_manifest["feature_version"] = spec["feature_version"]
    new_manifest["preprocess_hash"] = spec["preprocess_hash"]
    new_manifest["source_manifest_hash"] = source_manifest["manifest_hash"]
    new_manifest["manifest_hash"] = canonical_hash(new_manifest)

    target_features_dir = target_work / "features"
    target_features_dir.mkdir(parents=True, exist_ok=True)
    results = []
    included = [r for r in new_manifest["rows"] if r["included"]]
    for row in included:
        src_info = source_rows[row["id"]]
        src_npz = source_work / "features" / (row["id"] + ".npz")
        if file_hash(src_npz) != src_info["cache_sha256"]:
            raise ValueError(f"Source feature cache checksum mismatch for {row['path']}.")
        with np.load(src_npz, allow_pickle=False) as cache:
            landmarks = cache["landmarks"]
            mask = cache["mask"]
            timestamps_ms = cache["timestamps_ms"]
            width = int(cache["width"])
            height = int(cache["height"])
        info = {
            "id": row["id"], "path": row["path"], "label": row["label"], "split": row["split"],
            "feature_version": spec["feature_version"],
            "preprocess_hash": spec["preprocess_hash"], "extractor": identity,
            "decoded_frames": src_info.get("decoded_frames", len(timestamps_ms)),
            "timestamp_source": src_info.get("timestamp_source", "decoded_pts"),
        }
        try:
            transformed = preprocess(
                landmarks, mask, timestamps_ms, width, height, feature_version=spec["feature_version"],
            )
            info.update(usable=True, quality=transformed.quality)
            features = transformed.values
        except InvalidSequence as error:
            info.update(usable=False, reason=error.code)
            features = np.empty((0, spec["feature_count"]), np.float32)
        out_npz = target_features_dir / (row["id"] + ".npz")
        tmp = out_npz.with_suffix(".tmp")
        with tmp.open("wb") as handle:
            np.savez_compressed(
                handle, features=features, landmarks=landmarks, mask=mask,
                timestamps_ms=timestamps_ms, width=width, height=height,
            )
        tmp.replace(out_npz)
        info["cache_sha256"] = file_hash(out_npz)
        write_json(out_npz.with_suffix(".json"), info)
        results.append(info)

    write_json(target_work / "manifest.json", new_manifest)
    report = {
        "manifest_hash": new_manifest["manifest_hash"],
        "feature_version": spec["feature_version"],
        "preprocess_hash": spec["preprocess_hash"],
        "extractor": identity,
        "pilot": False,
        "rows": sorted(results, key=lambda r: r["path"]),
    }
    write_json(target_work / "extraction.json", report)

    by_id = {r["id"]: r for r in results}
    quality_summary = {
        "dataset_manifest_hash": new_manifest["manifest_hash"],
        "feature_version": spec["feature_version"],
        "split_status": new_manifest["split_status"],
        "original_by_split": dict(Counter(r["split"] for r in included)),
        "usable_by_split": dict(Counter(r["split"] for r in included if by_id[r["id"]]["usable"])),
        "usable_inner_train": dict(
            Counter(r["inner_split"] for r in included if r["split"] == "train" and by_id[r["id"]]["usable"])
        ),
        "classes": {
            label: {
                "raw": sum(1 for r in included if r["label"] == label),
                "usable_by_split": dict(
                    Counter(r["split"] for r in included if r["label"] == label and by_id[r["id"]]["usable"])
                ),
                "excluded_by_reason": dict(
                    Counter(
                        by_id[r["id"]].get("reason", "unknown")
                        for r in included
                        if r["label"] == label and not by_id[r["id"]]["usable"]
                    )
                ),
            }
            for label in LABELS
        },
    }
    write_json(target_work / "dataset_quality.json", quality_summary)
    return quality_summary
