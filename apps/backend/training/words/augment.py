"""Skeleton sequence augmentations (train split only) and synthetic OOD negatives."""
import numpy as np
from app.words.contract import FEATURE_VERSION_V2, POINT_COUNT, PREPROCESS_V2
from app.words.features import compute_kinematic_features


def _resample_base(base: np.ndarray, new_len: int) -> np.ndarray:
    """Linearly resample [T, 49, 3] along time; keep binary observation mask."""
    old_len = len(base)
    if new_len == old_len:
        return base.copy()
    idx = np.linspace(0.0, old_len - 1.0, new_len, dtype=np.float32)
    low = np.floor(idx).astype(np.int64)
    high = np.minimum(low + 1, old_len - 1)
    alpha = (idx - low)[:, None, None]
    xy = (1.0 - alpha) * base[low, :, :2] + alpha * base[high, :, :2]
    nearest = np.round(idx).astype(np.int64)
    mask = base[nearest, :, 2:3]
    out = np.concatenate([xy, mask], axis=2).astype(np.float32)
    return out


def augment_sequence(values: np.ndarray, rng: np.random.Generator,
                     feature_version: str = FEATURE_VERSION_V2) -> np.ndarray:
    """Augment one training sequence without leaking across splits or corrupting masks."""
    base = values[:, : POINT_COUNT * 3].reshape(-1, POINT_COUNT, 3).astype(np.float32, copy=True)
    steps = len(base)
    max_steps = PREPROCESS_V2["max_steps"]
    min_steps = PREPROCESS_V2["minimum_steps"]

    # 1. Temporal speed warp (0.75x .. 1.30x)
    if rng.random() < 0.8:
        speed = float(rng.uniform(0.75, 1.30))
        new_steps = int(np.clip(round(steps / speed), min_steps, max_steps))
        base = _resample_base(base, new_steps)
        steps = len(base)

    # 2. Spatial scale (+/-12%), shift (+/-8%), and in-plane rotation (+/-10 deg)
    xy = base[:, :, :2]
    mask = base[:, :, 2]
    active = (mask > 0.5) | (xy[:, :, 0] != 0.0) | (xy[:, :, 1] != 0.0)
    if rng.random() < 0.85:
        scale = float(rng.uniform(0.88, 1.12))
        angle = float(rng.uniform(-10.0, 10.0) * np.pi / 180.0)
        cos_a, sin_a = np.cos(angle), np.sin(angle)
        shift = rng.uniform(-0.08, 0.08, size=(1, 1, 2)).astype(np.float32)
        rx = xy[:, :, 0] * cos_a - xy[:, :, 1] * sin_a
        ry = xy[:, :, 0] * sin_a + xy[:, :, 1] * cos_a
        transformed = np.stack([rx, ry], axis=-1) * scale + shift
        xy = np.where(active[:, :, None], transformed, 0.0)

    # 3. Mild Gaussian coordinate jitter (webcam tracking noise simulation)
    if rng.random() < 0.7:
        sigma = float(rng.uniform(0.004, 0.012))
        noise = rng.normal(0.0, sigma, size=xy.shape).astype(np.float32)
        xy = np.where(active[:, :, None], xy + noise, 0.0)

    # 4. Random short hand-dropout (1..4 frames) simulating live tracking blinks
    if steps >= 12 and rng.random() < 0.45:
        drop_len = int(rng.integers(1, 5))
        start = int(rng.integers(1, max(2, steps - drop_len)))
        hand_slice = slice(0, 21) if rng.random() < 0.5 else slice(21, 42)
        xy[start : start + drop_len, hand_slice] = 0.0
        mask[start : start + drop_len, hand_slice] = 0.0

    base = np.concatenate([xy, mask[:, :, None]], axis=2).astype(np.float32)

    # 5. Random neutral/pause boundary padding (0..6 frames, simulating live segmenter)
    if rng.random() < 0.6 and steps < max_steps:
        lead = int(rng.integers(0, min(5, max_steps - steps + 1)))
        trail = int(rng.integers(0, min(7, max_steps - steps - lead + 1)))
        parts = []
        if lead > 0:
            lead_block = np.repeat(base[:1], lead, axis=0)
            lead_block[:, :, :2] += rng.normal(0.0, 0.003, size=lead_block[:, :, :2].shape).astype(np.float32)
            parts.append(lead_block)
        parts.append(base)
        if trail > 0:
            trail_block = np.repeat(base[-1:], trail, axis=0)
            trail_block[:, :, :2] += rng.normal(0.0, 0.003, size=trail_block[:, :, :2].shape).astype(np.float32)
            parts.append(trail_block)
        base = np.concatenate(parts, axis=0)

    if feature_version == FEATURE_VERSION_V2:
        return compute_kinematic_features(base)
    return base.reshape(len(base), -1).astype(np.float32, copy=False)


def build_synthetic_negatives(samples, feature_version: str = FEATURE_VERSION_V2, seed: int = 17):
    """Build diagnostic negative sequences from validation clips only.

    Includes:
      - incomplete prefixes (25%, 45%)
      - cross-class transition splices (tail of class A + head of class B)
      - static held pose / idle clips (single repeated boundary frame)
    """
    rng = np.random.default_rng(seed)
    negatives = []

    # 1. Incomplete prefixes
    for seq, label, sid in samples:
        if len(seq) >= 16:
            for frac in (0.25, 0.45):
                cut = max(8, int(len(seq) * frac))
                negatives.append((seq[:cut], -1, f"{sid}:prefix{frac}"))

    # 2. Cross-class transition splices
    if len(samples) >= 4:
        order = rng.permutation(len(samples))
        for i in range(min(len(samples), 120)):
            a_seq, a_lbl, a_id = samples[int(order[i])]
            b_idx = int(order[(i + 1) % len(samples)])
            b_seq, b_lbl, b_id = samples[b_idx]
            if a_lbl == b_lbl or len(a_seq) < 12 or len(b_seq) < 12:
                continue
            a_base = a_seq[len(a_seq) // 2 :, : POINT_COUNT * 3].reshape(-1, POINT_COUNT, 3)
            b_base = b_seq[: len(b_seq) // 2, : POINT_COUNT * 3].reshape(-1, POINT_COUNT, 3)
            merged = np.concatenate([a_base, b_base], axis=0)[: PREPROCESS_V2["max_steps"]]
            feat = (
                compute_kinematic_features(merged)
                if feature_version == FEATURE_VERSION_V2
                else merged.reshape(len(merged), -1).astype(np.float32)
            )
            negatives.append((feat, -1, f"{a_id}+{b_id}:splice"))

    # 3. Static held poses / idle clips
    for i in range(0, len(samples), max(1, len(samples) // 60)):
        seq, _, sid = samples[i]
        frame = seq[:1, : POINT_COUNT * 3].reshape(1, POINT_COUNT, 3)
        hold_len = int(rng.integers(12, 26))
        held = np.repeat(frame, hold_len, axis=0)
        feat = (
            compute_kinematic_features(held)
            if feature_version == FEATURE_VERSION_V2
            else held.reshape(hold_len, -1).astype(np.float32)
        )
        negatives.append((feat, -1, f"{sid}:static_hold"))

    return negatives
