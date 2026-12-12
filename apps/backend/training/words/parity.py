"""Browser/Python extractor parity on identical decoded frames.

Export (extraction environment, MediaPipe Python): decode validation videos
with the exact training sampler, write lossless PNG frames plus RGB hashes, and
re-run the Python landmarkers to prove the cached reference is reproducible.

Compare (API/Torch environment, no MediaPipe): read browser landmarks produced
from those frames, measure landmark/mask agreement and run the frozen model on
both sequences through the same decision code as the API.

Validation only. The opened test split is never read here.
"""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import numpy as np
from app.words.artifacts import file_hash, write_json
from app.words.contract import FEATURE_VERSION, POSE_INDICES, PREPROCESS_HASH, canonical_hash

PARITY_FORMAT = 1
SPLIT = "validation"

# Pre-registered on 2026-11-20 before any browser result existed. Do not tune
# these after reading a parity report; change them only with a new report id.
GATES = {
    "input_identity": "every browser frame RGB SHA-256 and timestamp equals the export",
    "python_reference_reproducible": "Python re-run on exported frames equals the training cache "
                                     "(timestamps and masks exact, landmarks max abs diff <= 1e-6)",
    "decision_agreement_min": 0.97,
    "label_agreement_min": 0.99,
}


def _rgb_hash(rgb):
    return hashlib.sha256(np.ascontiguousarray(rgb, dtype=np.uint8).tobytes()).hexdigest()


def _validation_rows(work):
    extraction = json.loads((Path(work) / "extraction.json").read_text())
    manifest = json.loads((Path(work) / "manifest.json").read_text())
    by_id = {row["id"]: row for row in manifest["rows"]}
    rows = [r for r in extraction["rows"] if r["split"] == SPLIT]
    if any(r["split"] == "test" for r in rows):
        raise ValueError("Parity must not read the test split.")
    return sorted(rows, key=lambda r: r["path"]), by_id, manifest


def export_fixtures(work, assets, output, limit=None):
    import cv2
    import mediapipe as mp
    from .extraction import create_landmarkers, extractor_identity, map_results, open_video, sampled_frames

    work, assets, output = Path(work).resolve(), Path(assets).resolve(), Path(output).resolve()
    identity = extractor_identity(assets)
    rows, by_id, manifest = _validation_rows(work)
    if limit:
        # Balanced pilot across classes instead of the first labels alphabetically.
        rows = [r for label in manifest["labels"] for r in [x for x in rows if x["label"] == label][:limit]]
    videos, reference, skipped = [], [], []
    for row in rows:
        cache = work / "features" / (row["id"] + ".npz")
        if not cache.exists():
            skipped.append({"id": row["id"], "path": row["path"], "reason": row.get("reason", "no_cache")})
            continue
        source = Path(manifest["raw_root"]) / row["path"]
        if file_hash(source) != by_id[row["id"]]["sha256"]:
            raise ValueError("Raw video changed after manifest preparation.")
        cached = np.load(cache)
        frame_dir = output / "frames" / row["id"]
        frame_dir.mkdir(parents=True, exist_ok=True)
        capture, width, height, fps = open_video(source)
        frames, coordinates, masks, presence_binding, state = [], [], [], 0, {}
        try:
            hand_model, pose_model = create_landmarkers(assets)
            with hand_model, pose_model:
                for index, (stamp, rgb) in enumerate(sampled_frames(capture, fps, state)):
                    name = f"frames/{row['id']}/{index:03d}.png"
                    ok, encoded = cv2.imencode(".png", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR),
                                               [cv2.IMWRITE_PNG_COMPRESSION, 3])
                    if not ok or not np.array_equal(cv2.cvtColor(cv2.imdecode(encoded, cv2.IMREAD_COLOR),
                                                                 cv2.COLOR_BGR2RGB), rgb):
                        raise ValueError("Lossless PNG round trip failed.")
                    (output / name).write_bytes(encoded.tobytes())
                    frames.append({"file": name, "timestamp_ms": stamp, "rgb_sha256": _rgb_hash(rgb)})
                    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                    hand_result = hand_model.detect_for_video(image, stamp)
                    pose_result = pose_model.detect_for_video(image, stamp)
                    xy, mask = map_results(hand_result, pose_result)
                    if pose_result.pose_landmarks:
                        # Browser tasks-vision 0.10.21 does not expose presence.
                        # Count where presence alone removed a visible point.
                        points = pose_result.pose_landmarks[0]
                        presence_binding += sum(points[i].visibility >= .5 and points[i].presence < .5
                                                for i in POSE_INDICES)
                    coordinates.append(xy)
                    masks.append(mask)
        finally:
            capture.release()
        times = np.asarray([f["timestamp_ms"] for f in frames], dtype=np.float64)
        rerun_xy, rerun_mask = np.asarray(coordinates), np.asarray(masks)
        same_shape = rerun_xy.shape == cached["landmarks"].shape and times.shape == cached["timestamps_ms"].shape
        reference.append({
            "id": row["id"], "frames": len(frames),
            "timestamps_equal": bool(same_shape and np.array_equal(times, cached["timestamps_ms"])),
            "mask_equal": bool(same_shape and np.array_equal(rerun_mask, cached["mask"])),
            "landmarks_max_abs_diff": (float(np.abs(rerun_xy - cached["landmarks"]).max())
                                       if same_shape and len(frames) else None),
            "pose_presence_binding_points": int(presence_binding),
            "pose_points_total": int(len(frames) * len(POSE_INDICES)),
        })
        videos.append({"id": row["id"], "path": row["path"], "label": row["label"],
                       "width": width, "height": height, "frames": frames})
        print(json.dumps({"exported": len(videos), "total": len(rows)}), flush=True)
    summary = {
        "videos": len(reference),
        "skipped": skipped,
        "timestamps_equal": sum(r["timestamps_equal"] for r in reference),
        "mask_equal": sum(r["mask_equal"] for r in reference),
        "landmarks_max_abs_diff": max((r["landmarks_max_abs_diff"] or 0.) for r in reference) if reference else None,
        "pose_presence_binding_points": sum(r["pose_presence_binding_points"] for r in reference),
        "pose_points_total": sum(r["pose_points_total"] for r in reference),
    }
    summary["reproducible"] = bool(reference) and summary["timestamps_equal"] == summary["mask_equal"] == len(reference) \
        and summary["landmarks_max_abs_diff"] <= 1e-6
    fixture = {"format": PARITY_FORMAT, "created_at": datetime.now(timezone.utc).isoformat(),
               "split": SPLIT, "pilot_per_class": limit, "feature_version": FEATURE_VERSION,
               "preprocess_hash": PREPROCESS_HASH, "dataset_manifest_hash": manifest["manifest_hash"],
               "cache_root": str(work / "features"),
               "python_extractor": identity, "python_reference": summary, "videos": videos}
    write_json(output / "manifest.json", fixture)
    write_json(output / "python_reference.json", {"summary": summary, "videos": reference})
    return summary


def _read_browser(path):
    header, videos = None, {}
    for line in Path(path).read_text().splitlines():
        if not line.strip():
            continue
        record = json.loads(line)
        if record.get("type") == "runtime":
            header = record
        elif record.get("type") == "video":
            videos[record["id"]] = record
    if header is None:
        raise ValueError("Browser results have no runtime header.")
    return header, videos


def _decision(runtime, metadata, landmarks, mask, times, width, height):
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    request = SimpleNamespace(attempt_id=uuid4(), model_version=metadata["model_version"],
                              feature_version=feature_version,
                              # Offline comparison only: both sequences are scored by the
                              # same frozen model. The API contract check is not bypassed.
                              extractor_id=canonical_hash(metadata["extractor"]),
                              landmarks=landmarks, mask=mask, timestamps_ms=times, width=width, height=height)
    return runtime.predict(request)


def _probabilities(runtime, metadata, landmarks, mask, times, width, height):
    import torch
    from app.words.features import InvalidSequence, preprocess
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    temperature = float(metadata.get("policy", {}).get("temperature", 1.0))
    if not np.isfinite(temperature) or temperature <= 0:
        temperature = 1.0
    try:
        values = preprocess(
            landmarks, mask, times, width, height, feature_version=feature_version
        ).values
    except InvalidSequence:
        return None
    with torch.inference_mode():
        logits = runtime.model(torch.from_numpy(values).unsqueeze(0), torch.tensor([len(values)]))
        scores = torch.softmax(logits / temperature, 1)
    return scores[0].numpy()


def _quantiles(values):
    if not len(values):
        return None
    values = np.asarray(values, dtype=np.float64)
    return {"count": int(len(values)), "median": float(np.median(values)), "p95": float(np.percentile(values, 95)),
            "p99": float(np.percentile(values, 99)), "max": float(values.max())}


def compare(fixtures, browser_results, artifact, output):
    from app.words.runtime import WordRuntime

    fixtures = Path(fixtures).resolve()
    fixture = json.loads((fixtures / "manifest.json").read_text())
    reference = json.loads((fixtures / "python_reference.json").read_text())["summary"]
    if fixture["split"] != SPLIT:
        raise ValueError("Parity fixtures must come from validation.")
    header, browser = _read_browser(browser_results)
    runtime = WordRuntime(SimpleNamespace(artifact_dir=Path(artifact), inference_device="cpu",
                                          max_parallel_inference=1, max_body_bytes=512 * 1024))
    runtime.load()
    if runtime.metadata is None:
        raise ValueError(f"Model artifact could not be loaded: {runtime.load_error}")
    metadata = runtime.metadata
    if fixture["python_extractor"] != metadata["extractor"]:
        raise ValueError("Fixture Python extractor differs from the model training extractor.")
    cache_root = Path(fixture["cache_root"])
    rows, errors = [], {"hand": [], "pose": []}
    totals = {"frames": 0, "frames_hash_equal": 0, "timestamps_equal_videos": 0, "points": 0, "mask_equal": 0,
              "python_only": 0, "browser_only": 0, "hand_slot_frames": 0, "hand_slot_equal": 0,
              "hand_slot_swaps": 0}
    for video in fixture["videos"]:
        result = browser.get(video["id"])
        cached = np.load(cache_root / (video["id"] + ".npz"))
        width, height = video["width"], video["height"]
        py_xy, py_mask, times = cached["landmarks"].astype(np.float64), cached["mask"].astype(np.uint8), cached["timestamps_ms"]
        row = {"id": video["id"], "label": video["label"], "frames": len(video["frames"])}
        if result is None:
            row.update(missing_browser=True)
            rows.append(row)
            continue
        expected_hashes = [f["rgb_sha256"] for f in video["frames"]]
        expected_times = [f["timestamp_ms"] for f in video["frames"]]
        hash_equal = sum(a == b for a, b in zip(result["rgb_sha256"], expected_hashes))
        timestamps_equal = result["timestamps_ms"] == expected_times
        totals["frames"] += len(expected_hashes)
        totals["frames_hash_equal"] += hash_equal if len(result["rgb_sha256"]) == len(expected_hashes) else 0
        totals["timestamps_equal_videos"] += int(timestamps_equal)
        br_xy = np.asarray(result["landmarks"], dtype=np.float64).reshape(-1, 49, 2)
        br_mask = np.asarray(result["mask"], dtype=np.uint8).reshape(-1, 49)
        if br_xy.shape != py_xy.shape:
            row.update(shape_mismatch=True)
            rows.append(row)
            continue
        both = (py_mask == 1) & (br_mask == 1)
        totals["points"] += py_mask.size
        totals["mask_equal"] += int((py_mask == br_mask).sum())
        totals["python_only"] += int(((py_mask == 1) & (br_mask == 0)).sum())
        totals["browser_only"] += int(((py_mask == 0) & (br_mask == 1)).sum())
        py_slots = np.stack([py_mask[:, :21].all(1), py_mask[:, 21:42].all(1)], 1)
        br_slots = np.stack([br_mask[:, :21].all(1), br_mask[:, 21:42].all(1)], 1)
        totals["hand_slot_frames"] += len(py_slots)
        totals["hand_slot_equal"] += int((py_slots == br_slots).all(1).sum())
        totals["hand_slot_swaps"] += int(((py_slots == [True, False]).all(1) & (br_slots == [False, True]).all(1)).sum()
                                         + ((py_slots == [False, True]).all(1) & (br_slots == [True, False]).all(1)).sum())
        pixels = np.array([width, height])
        shoulders = (py_mask[:, 43] == 1) & (py_mask[:, 44] == 1)
        scale = float(np.median(np.linalg.norm((py_xy[shoulders, 43] - py_xy[shoulders, 44]) * pixels, axis=1))) \
            if shoulders.any() else None
        if scale:
            distance = np.linalg.norm((br_xy - py_xy) * pixels, axis=2) / scale
            errors["hand"].extend(distance[:, :42][both[:, :42]].tolist())
            errors["pose"].extend(distance[:, 42:][both[:, 42:]].tolist())
        py_decision = _decision(runtime, metadata, py_xy, py_mask, times, width, height)
        br_decision = _decision(runtime, metadata, br_xy, br_mask, times, width, height)
        py_scores = _probabilities(runtime, metadata, py_xy, py_mask, times, width, height)
        br_scores = _probabilities(runtime, metadata, br_xy, br_mask, times, width, height)

        def key(decision):
            return decision["decision"], decision["label"] if decision["decision"] != "INVALID_INPUT" else decision["reason"]

        row.update(hash_equal=hash_equal == len(expected_hashes), timestamps_equal=timestamps_equal,
                   python=key(py_decision), browser=key(br_decision),
                   decision_equal=key(py_decision) == key(br_decision),
                   python_top1=int(py_scores.argmax()) if py_scores is not None else None,
                   browser_top1=int(br_scores.argmax()) if br_scores is not None else None,
                   max_probability_diff=float(np.abs(py_scores - br_scores).max())
                   if py_scores is not None and br_scores is not None else None,
                   mask_agreement=float((py_mask == br_mask).mean()))
        rows.append(row)
    compared = [r for r in rows if "decision_equal" in r]
    usable_both = [r for r in compared if r["python_top1"] is not None and r["browser_top1"] is not None]
    labels = metadata["labels"]

    def accuracy(side):
        hits = [r for r in compared if r[side][0] == "RECOGNIZED" and r[side][1] == r["label"]]
        return {"recognized_correct": len(hits), "attempts": len(compared)}

    decision_agreement = sum(r["decision_equal"] for r in compared) / len(compared) if compared else 0.
    label_agreement = sum(r["python_top1"] == r["browser_top1"] for r in usable_both) / len(usable_both) \
        if usable_both else 0.
    gates = {
        "input_identity": bool(compared) and len(compared) == len(fixture["videos"])
        and totals["frames_hash_equal"] == totals["frames"]
        and totals["timestamps_equal_videos"] == len(compared),
        "python_reference_reproducible": bool(reference["reproducible"]),
        "decision_agreement": decision_agreement >= GATES["decision_agreement_min"],
        "label_agreement": label_agreement >= GATES["label_agreement_min"],
    }
    if not gates["input_identity"] or not gates["python_reference_reproducible"]:
        verdict = "invalid_harness"
    else:
        verdict = "pass" if gates["decision_agreement"] and gates["label_agreement"] else "fail"
    report = {
        "format": PARITY_FORMAT, "created_at": datetime.now(timezone.utc).isoformat(), "split": SPLIT,
        "verdict": verdict, "gates": gates, "gate_definitions": GATES,
        "model_version": metadata["model_version"], "artifact_hash": metadata["artifact_hash"],
        "python_extractor": metadata["extractor"], "python_extractor_id": canonical_hash(metadata["extractor"]),
        "browser_runtime": header["runtime"], "browser_extractor": header["extractor"],
        "browser_extractor_id": canonical_hash(header["extractor"]),
        "fixture_created_at": fixture["created_at"], "pilot_per_class": fixture["pilot_per_class"],
        "python_reference": reference,
        "videos": {"fixtures": len(fixture["videos"]), "compared": len(compared), "usable_both": len(usable_both),
                   "missing_or_mismatched": len(rows) - len(compared)},
        "decision_agreement": decision_agreement, "label_agreement": label_agreement,
        "accuracy": {"python": accuracy("python"), "browser": accuracy("browser")},
        "points": {**totals, "mask_agreement": totals["mask_equal"] / totals["points"] if totals["points"] else None},
        "normalized_error_shoulder_widths": {"hand": _quantiles(errors["hand"]), "pose": _quantiles(errors["pose"])},
        "max_probability_diff": _quantiles([r["max_probability_diff"] for r in compared
                                            if r["max_probability_diff"] is not None]),
        "disagreements": [{**r, "label_index": labels.index(r["label"])} for r in compared if not r["decision_equal"]],
        "per_video": rows,
        "browser_detect_ms": _quantiles([ms for r in browser.values() for ms in r.get("detect_ms", [])]),
        "limitations": [
            "Validation clips of one signer; not a camera, device or signer-independence result.",
            "Identical decoded frames isolate the extractor runtime; live camera decoding/lighting is not measured.",
            "tasks-vision 0.10.21 web does not expose pose presence; the browser mask uses visibility only.",
        ],
    }
    write_json(Path(output), report)
    return {k: report[k] for k in ("verdict", "gates", "decision_agreement", "label_agreement", "videos")}
