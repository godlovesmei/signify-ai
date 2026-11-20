"""Pure NumPy preprocessing; never fits statistics on validation/test data."""
from dataclasses import dataclass
import numpy as np
from .contract import PREPROCESS, POINT_COUNT


class InvalidSequence(ValueError):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


@dataclass
class Features:
    values: np.ndarray
    quality: dict


def preprocess(landmarks, mask, timestamps_ms, width, height):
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
    if times[-1] - times[0] > PREPROCESS["max_duration_ms"]:
        raise InvalidSequence("sequence_too_long", "Sequence exceeds seven seconds.")
    observed = observed.astype(bool)
    hand = np.maximum(observed[:, :21].sum(1), observed[:, 21:42].sum(1)) >= PREPROCESS["minimum_hand_points"]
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
    if (quality["hand_fraction"] < PREPROCESS["minimum_hand_fraction"]
            or quality["shoulder_fraction"] < PREPROCESS["minimum_shoulder_fraction"]):
        raise InvalidSequence("insufficient_observation", "Keep shoulders and at least one hand visible.")
    if len(times) < 2 or np.any(np.diff(times[hand]) > PREPROCESS["max_gap_ms"]):
        raise InvalidSequence("missing_frames", "A long gap interrupts the observed movement.")
    pixels = xy * np.array([width, height])
    center = np.median((pixels[shoulders, 43] + pixels[shoulders, 44]) / 2, axis=0)
    scale = float(np.median(np.linalg.norm(pixels[shoulders, 43] - pixels[shoulders, 44], axis=1)))
    if scale < PREPROCESS["minimum_shoulder_pixels"]:
        raise InvalidSequence("invalid_body_scale", "Shoulders are too close or unreliable.")
    normalized = (pixels - center) / scale
    grid = np.arange(0, times[-1] + 0.001, 1000 / PREPROCESS["sampling_hz"])
    if len(grid) < PREPROCESS["minimum_steps"]:
        raise InvalidSequence("sequence_too_short", "Not enough observed movement frames.")
    if len(grid) > PREPROCESS["max_steps"]:
        raise InvalidSequence("sequence_too_long", "Too many sampled time steps.")
    output = np.zeros((len(grid), POINT_COUNT, 3), dtype=np.float32)
    # Interpolate only observed endpoints within the permitted gap. The input
    # mask remains zero for interpolated samples; padding is not a landmark mask.
    nearest_tolerance = min(1000 / PREPROCESS["sampling_hz"] / 2, 35)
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
            elif 0 < right < len(vt) and vt[right] - vt[right - 1] <= PREPROCESS["max_gap_ms"]:
                weight = (t - vt[right - 1]) / (vt[right] - vt[right - 1])
                output[i, point, :2] = (1 - weight) * coords[right - 1] + weight * coords[right]
    quality.update(steps=len(grid), duration_ms=round(float(times[-1]), 2), scale_pixels=round(scale, 2))
    return Features(output.reshape(len(grid), -1), quality)

