"""Pure NumPy preprocessing; never fits statistics on validation/test data."""
from dataclasses import dataclass
import numpy as np
from .contract import (
    FEATURE_VERSION,
    FEATURE_VERSION_V2,
    POINT_COUNT,
    get_feature_spec,
)

KINEMATIC_CLIP = 5.0
MIN_PALM_SCALE = 1e-3
ANCHOR_INDICES = (42, 43, 44)  # nose, left shoulder, right shoulder


class InvalidSequence(ValueError):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


@dataclass
class Features:
    values: np.ndarray
    quality: dict


def compute_kinematic_features(base: np.ndarray) -> np.ndarray:
    """Expand resampled shoulder-normalized [T, 49, 3] into bisindo.xy49.v2 [T, 337].

    Layout:
      - [0:147]   global shoulder-normalized (x, y, obs_mask) for 49 points
      - [147:227] wrist-centered, palm-scaled handshape (x, y) for 20 fingers × 2 hands
      - [227:325] frame-to-frame velocity (dx, dy) for 49 points
      - [325:337] wrist-to-(nose, left_shoulder, right_shoulder) vectors (dx, dy) × 2 hands
    """
    arr = np.asarray(base, dtype=np.float32)
    if arr.ndim != 3 or arr.shape[1:] != (POINT_COUNT, 3):
        raise ValueError("Expected base feature tensor of shape [T, 49, 3].")
    steps = arr.shape[0]
    xy = arr[:, :, :2]
    mask = arr[:, :, 2]
    valid = (mask > 0.5) | (xy[:, :, 0] != 0.0) | (xy[:, :, 1] != 0.0)

    hand_local = np.zeros((steps, 40, 2), dtype=np.float32)
    for hand_idx, (wrist, mid_mcp, idx_mcp) in enumerate(((0, 9, 5), (21, 30, 26))):
        out_base = hand_idx * 20
        for t in range(steps):
            if not valid[t, wrist]:
                continue
            origin = xy[t, wrist]
            scale = 0.0
            if valid[t, mid_mcp]:
                scale = float(np.linalg.norm(xy[t, mid_mcp] - origin))
            if scale < MIN_PALM_SCALE and valid[t, idx_mcp]:
                scale = float(np.linalg.norm(xy[t, idx_mcp] - origin))
            if scale < MIN_PALM_SCALE:
                continue
            for finger_offset in range(20):
                pt = wrist + 1 + finger_offset
                if valid[t, pt]:
                    rel = (xy[t, pt] - origin) / scale
                    hand_local[t, out_base + finger_offset] = np.clip(rel, -KINEMATIC_CLIP, KINEMATIC_CLIP)

    velocity = np.zeros((steps, POINT_COUNT, 2), dtype=np.float32)
    if steps > 1:
        both = valid[1:] & valid[:-1]
        diff = np.clip(xy[1:] - xy[:-1], -KINEMATIC_CLIP, KINEMATIC_CLIP)
        velocity[1:] = np.where(both[:, :, None], diff, 0.0)

    anchors = np.zeros((steps, 6, 2), dtype=np.float32)
    slot = 0
    for wrist in (0, 21):
        for anchor in ANCHOR_INDICES:
            both = valid[:, wrist] & valid[:, anchor]
            rel = np.clip(xy[:, wrist] - xy[:, anchor], -KINEMATIC_CLIP, KINEMATIC_CLIP)
            anchors[:, slot] = np.where(both[:, None], rel, 0.0)
            slot += 1

    return np.concatenate(
        [
            arr.reshape(steps, -1),
            hand_local.reshape(steps, -1),
            velocity.reshape(steps, -1),
            anchors.reshape(steps, -1),
        ],
        axis=1,
    ).astype(np.float32, copy=False)


def preprocess(landmarks, mask, timestamps_ms, width, height, feature_version=FEATURE_VERSION):
    spec = get_feature_spec(feature_version)
    cfg = spec["preprocess"]
    xy = np.asarray(landmarks, dtype=np.float64)
    observed = np.asarray(mask)
    times = np.asarray(timestamps_ms, dtype=np.float64)
    if (xy.ndim != 3 or xy.shape[1:] != (POINT_COUNT, 2) or len(xy) < 2
            or observed.shape != xy.shape[:2] or times.shape != (len(xy),)):
        raise InvalidSequence("invalid_shape", "Expected [N,49,2], [N,49] and N timestamps.")
    if (not np.isfinite(xy).all() or not np.isfinite(times).all()
            or not np.isin(observed, [0, 1]).all() or np.any(np.diff(times) <= 0)):
        raise InvalidSequence("invalid_values", "Coordinates must be finite; timestamps strictly increase.")
    if not (16 <= width <= 8192 and 16 <= height <= 8192):
        raise InvalidSequence("invalid_dimensions", "Invalid original frame dimensions.")
    if times[-1] - times[0] > cfg["max_duration_ms"]:
        raise InvalidSequence("sequence_too_long", "Sequence exceeds seven seconds.")
    observed = observed.astype(bool)
    hand = np.maximum(observed[:, :21].sum(1), observed[:, 21:42].sum(1)) >= cfg["minimum_hand_points"]
    indices = np.flatnonzero(hand)
    if not len(indices):
        raise InvalidSequence("no_hands", "No sufficiently observed hand in the sequence.")
    start, end = int(indices[0]), int(indices[-1]) + 1
    xy, observed, times, hand = xy[start:end], observed[start:end], times[start:end], hand[start:end]
    times = times - times[0]
    shoulders = observed[:, 43] & observed[:, 44]
    quality = {"hand_fraction": round(float(hand.mean()), 4),
               "shoulder_fraction": round(float(shoulders.mean()), 4),
               "source_frames": len(xy), "trimmed_frames": start + len(landmarks) - end}
    if (quality["hand_fraction"] < cfg["minimum_hand_fraction"]
            or quality["shoulder_fraction"] < cfg["minimum_shoulder_fraction"]):
        raise InvalidSequence("insufficient_observation", "Keep shoulders and at least one hand visible.")
    if len(times) < 2 or np.any(np.diff(times[hand]) > cfg["max_gap_ms"]):
        raise InvalidSequence("missing_frames", "A long gap interrupts the observed movement.")
    pixels = xy * np.array([width, height])
    center = np.median((pixels[shoulders, 43] + pixels[shoulders, 44]) / 2, axis=0)
    scale = float(np.median(np.linalg.norm(pixels[shoulders, 43] - pixels[shoulders, 44], axis=1)))
    if scale < cfg["minimum_shoulder_pixels"]:
        raise InvalidSequence("invalid_body_scale", "Shoulders are too close or unreliable.")
    normalized = (pixels - center) / scale
    grid = np.arange(0, times[-1] + 0.001, 1000 / cfg["sampling_hz"])
    if len(grid) < cfg["minimum_steps"]:
        raise InvalidSequence("sequence_too_short", "Not enough observed movement frames.")
    if len(grid) > cfg["max_steps"]:
        raise InvalidSequence("sequence_too_long", "Too many sampled time steps.")
    output = np.zeros((len(grid), POINT_COUNT, 3), dtype=np.float32)
    # Interpolate only observed endpoints within the permitted gap. The input
    # mask remains zero for interpolated samples; padding is not a landmark mask.
    nearest_tolerance = min(1000 / cfg["sampling_hz"] / 2, 35)
    for point in range(POINT_COUNT):
        valid = np.flatnonzero(observed[:, point])
        if not len(valid):
            continue
        vt, coords = times[valid], normalized[valid, point]
        for i, t in enumerate(grid):
            right = int(np.searchsorted(vt, t))
            near = min((j for j in (right - 1, right) if 0 <= j < len(vt)),
                       key=lambda j: abs(vt[j] - t))
            if abs(vt[near] - t) <= nearest_tolerance:
                output[i, point, :2], output[i, point, 2] = coords[near], 1
            elif 0 < right < len(vt) and vt[right] - vt[right - 1] <= cfg["max_gap_ms"]:
                weight = (t - vt[right - 1]) / (vt[right] - vt[right - 1])
                output[i, point, :2] = (1 - weight) * coords[right - 1] + weight * coords[right]
    quality.update(steps=len(grid), duration_ms=round(float(times[-1]), 2), scale_pixels=round(scale, 2))
    if feature_version == FEATURE_VERSION_V2:
        return Features(compute_kinematic_features(output), quality)
    return Features(output.reshape(len(grid), -1), quality)

