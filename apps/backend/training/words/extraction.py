"""Pinned MediaPipe Tasks extraction. CPU landmark extraction is not model training."""
from concurrent.futures import ProcessPoolExecutor, as_completed
import json
import multiprocessing
import os
from pathlib import Path
import urllib.request
import numpy as np
from app.words.contract import FEATURE_VERSION, POSE_INDICES, PREPROCESS_HASH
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


def map_results(hand_result, pose_result):
    """Map MediaPipe results to the bisindo.xy49.v1 slots and observation mask."""
    xy, mask = np.zeros((49, 2), np.float32), np.zeros(49, np.uint8)
    scores = [-1., -1.]
    for points, categories in zip(hand_result.hand_landmarks, hand_result.handedness):
        if not categories:
            continue
        category = categories[0]
        slot = 0 if category.category_name == "Left" else 1
        if category.score <= scores[slot]:
            continue
        scores[slot] = category.score
        xy[slot * 21:(slot + 1) * 21] = [[p.x, p.y] for p in points]
        mask[slot * 21:(slot + 1) * 21] = 1
    if pose_result.pose_landmarks:
        for output, source in enumerate(POSE_INDICES, 42):
            point = pose_result.pose_landmarks[0][source]
            if point.visibility >= .5 and point.presence >= .5:
                xy[output] = [point.x, point.y]
                mask[output] = 1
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


def _extract_one(row, raw, work, assets, identity):
    cache = Path(work) / "features" / (row["id"] + ".npz")
    metadata = cache.with_suffix(".json")
    source = Path(raw) / row["path"]
    if file_hash(source) != row["sha256"]:
        raise ValueError("Raw video changed after manifest preparation.")
    if metadata.exists() and cache.exists():
        old = json.loads(metadata.read_text())
        if (old.get("preprocess_hash") == PREPROCESS_HASH and old.get("extractor") == identity
                and old.get("cache_sha256") == file_hash(cache)):
            return old
    result = extract_video(source, assets)
    info = {"id": row["id"], "path": row["path"], "label": row["label"], "split": row["split"],
            "preprocess_hash": PREPROCESS_HASH, "extractor": identity,
            "decoded_frames": result["decoded_frames"], "timestamp_source": result["timestamp_source"]}
    try:
        transformed = preprocess(result["landmarks"], result["mask"], result["timestamps_ms"], result["width"], result["height"])
        info.update(usable=True, quality=transformed.quality)
        features = transformed.values
    except InvalidSequence as error:
        info.update(usable=False, reason=error.code)
        features = np.empty((0, 147), np.float32)
    cache.parent.mkdir(parents=True, exist_ok=True)
    temporary = cache.with_suffix(".tmp")
    with temporary.open("wb") as handle:
        np.savez_compressed(handle, features=features, landmarks=result["landmarks"], mask=result["mask"],
                            timestamps_ms=result["timestamps_ms"], width=result["width"], height=result["height"])
    temporary.replace(cache)
    info["cache_sha256"] = file_hash(cache)
    write_json(metadata, info)
    return info


def extract_dataset(work, assets, workers=2, limit=None):
    work, assets = Path(work).resolve(), Path(assets).resolve()
    manifest = load_manifest(work)
    identity = extractor_identity(assets)
    rows = [r for r in manifest["rows"] if r["included"]]
    if limit:
        # Balanced pilot, not the first alphabetically sorted classes only.
        rows = [r for label in manifest["labels"] for r in [x for x in rows if x["label"] == label][:limit]]
    results = []
    with ProcessPoolExecutor(max_workers=workers, mp_context=multiprocessing.get_context("spawn"),
                             initializer=_initialize_worker, initargs=(str(work / "extraction-native.log"),)) as pool:
        futures = {pool.submit(_extract_one, row, manifest["raw_root"], work, assets, identity): row for row in rows}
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
    report = {"manifest_hash": manifest["manifest_hash"], "feature_version": FEATURE_VERSION,
              "preprocess_hash": PREPROCESS_HASH, "extractor": identity,
              "pilot": bool(limit), "rows": sorted(results, key=lambda r: r["path"])}
    write_json(work / ("pilot_extraction.json" if limit else "extraction.json"), report)
    return report
