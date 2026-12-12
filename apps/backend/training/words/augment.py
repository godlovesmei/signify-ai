"""Skeleton sequence augmentations (train split only) and synthetic OOD negatives."""
import numpy as np
from app.words.contract import FEATURE_VERSION_V2, POINT_COUNT, PREPROCESS_V2
from app.words.features import KINEMATIC_CLIP, compute_kinematic_features

# Canonical relaxed resting hand template (21 joints in wrist-relative palm units, fingers hanging down).
_RESTING_HAND_LOCAL = np.array([
    [0.00, 0.00],  # 0 wrist
    [0.14, 0.08], [0.22, 0.18], [0.25, 0.28], [0.24, 0.36],  # 1..4 thumb
    [0.10, 0.24], [0.11, 0.40], [0.09, 0.50], [0.07, 0.57],  # 5..8 index
    [0.02, 0.26], [0.02, 0.44], [0.01, 0.55], [0.00, 0.62],  # 9..12 middle
    [-0.06, 0.25], [-0.07, 0.42], [-0.08, 0.52], [-0.08, 0.58],  # 13..16 ring
    [-0.14, 0.22], [-0.15, 0.36], [-0.15, 0.44], [-0.15, 0.50],  # 17..20 pinky
], dtype=np.float32)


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


def _synthesize_resting_non_dominant_hand(
    xy: np.ndarray,
    mask: np.ndarray,
    rng: np.random.Generator,
) -> tuple[np.ndarray, np.ndarray]:
    """Synthesize a visible resting non-dominant hand on single-handed clips.

    Breaks the spurious binary-mask shortcut observed on wide-framing unseen signers
    (e.g., wl_signer_03) where the resting left hand remains inside the camera frame.
    """
    steps = len(xy)
    lh_frac = float((mask[:, :21].sum(axis=1) >= 10).mean())
    rh_frac = float((mask[:, 21:42].sum(axis=1) >= 10).mean())

    if lh_frac < 0.2 and rh_frac >= 0.5:
        target_slice = slice(0, 21)
        x_sign = 1.0  # unmirrored viewer-right = signer's anatomical left side
    elif rh_frac < 0.2 and lh_frac >= 0.5:
        target_slice = slice(21, 42)
        x_sign = -1.0  # unmirrored viewer-left = signer's anatomical right side
    else:
        return xy, mask

    # Choose a realistic lower-side resting anchor & palm scale in shoulder-normalized units.
    base_x = x_sign * float(rng.uniform(0.45, 0.90))
    base_y = float(rng.uniform(0.70, 1.35))
    palm_scale = float(rng.uniform(0.24, 0.38))
    angle = float(rng.uniform(-18.0, 18.0) * np.pi / 180.0)
    cos_a, sin_a = np.cos(angle), np.sin(angle)

    template = _RESTING_HAND_LOCAL.copy()
    if x_sign < 0:
        template[:, 0] *= -1.0
    rot_x = template[:, 0] * cos_a - template[:, 1] * sin_a
    rot_y = template[:, 0] * sin_a + template[:, 1] * cos_a
    hand_pose = np.stack([rot_x, rot_y], axis=-1) * palm_scale + np.array([base_x, base_y], dtype=np.float32)

    # Apply over 60%..100% of frames (simulating resting hand entering or staying in wide frame).
    span_len = max(1, int(round(steps * float(rng.uniform(0.6, 1.0)))))
    start = int(rng.integers(0, max(1, steps - span_len + 1)))
    end = min(steps, start + span_len)

    drift = np.cumsum(rng.normal(0.0, 0.0025, size=(end - start, 1, 2)).astype(np.float32), axis=0)
    jitter = rng.normal(0.0, 0.003, size=(end - start, 21, 2)).astype(np.float32)
    synth = np.clip(hand_pose[None, :, :] + drift + jitter, -KINEMATIC_CLIP, KINEMATIC_CLIP)

    missing_frames = mask[start:end, target_slice].sum(axis=1) < 10
    if np.any(missing_frames):
        idx = np.flatnonzero(missing_frames) + start
        xy[idx, target_slice] = synth[missing_frames]
        mask[idx, target_slice] = 1.0
    return xy, mask


def augment_sequence(
    values: np.ndarray,
    rng: np.random.Generator,
    feature_version: str = FEATURE_VERSION_V2,
    profile: str = "v2",
) -> np.ndarray:
    """Augment one training sequence without leaking across splits or corrupting masks.

    Profiles:
      - ``v2``: legacy temporal-v2 augmentation contract (preserved for exact reproducibility).
      - ``v3``: multi-signer hardened augmentation adding temporal boundary crops, wider
        anisotropic spatial perturbations, resting non-dominant hand synthesis, and end-hold padding.
    """
    if profile not in ("v2", "v3"):
        raise ValueError(f"Unsupported augmentation profile: {profile}")
    v3 = profile == "v3"
    base = values[:, : POINT_COUNT * 3].reshape(-1, POINT_COUNT, 3).astype(np.float32, copy=True)
    steps = len(base)
    max_steps = PREPROCESS_V2["max_steps"]
    min_steps = PREPROCESS_V2["minimum_steps"]

    # 0 (v3). Random temporal boundary crop (breaks overfitting to raise/drop framing edges)
    if v3 and steps >= 16 and rng.random() < 0.65:
        max_trim = max(1, int(steps * 0.18))
        lead_cut = int(rng.integers(0, max_trim + 1))
        trail_cut = int(rng.integers(0, max_trim + 1))
        if steps - lead_cut - trail_cut >= min_steps:
            base = base[lead_cut : steps - trail_cut if trail_cut > 0 else steps]
            steps = len(base)

    # 1. Temporal speed warp
    speed_prob = 0.85 if v3 else 0.80
    if rng.random() < speed_prob:
        speed = float(rng.uniform(0.70, 1.40) if v3 else rng.uniform(0.75, 1.30))
        new_steps = int(np.clip(round(steps / speed), min_steps, max_steps))
        base = _resample_base(base, new_steps)
        steps = len(base)

    # 2. Spatial scale, shift, and in-plane rotation
    xy = base[:, :, :2]
    mask = base[:, :, 2]
    active = (mask > 0.5) | (xy[:, :, 0] != 0.0) | (xy[:, :, 1] != 0.0)
    spatial_prob = 0.90 if v3 else 0.85
    if rng.random() < spatial_prob:
        if v3:
            scale_x = float(rng.uniform(0.84, 1.16))
            scale_y = float(rng.uniform(0.84, 1.16))
            angle = float(rng.uniform(-14.0, 14.0) * np.pi / 180.0)
            shift = rng.uniform(-0.20, 0.20, size=(1, 1, 2)).astype(np.float32)
        else:
            s = float(rng.uniform(0.88, 1.12))
            scale_x = scale_y = s
            angle = float(rng.uniform(-10.0, 10.0) * np.pi / 180.0)
            shift = rng.uniform(-0.08, 0.08, size=(1, 1, 2)).astype(np.float32)
        cos_a, sin_a = np.cos(angle), np.sin(angle)
        rx = (xy[:, :, 0] * cos_a - xy[:, :, 1] * sin_a) * scale_x
        ry = (xy[:, :, 0] * sin_a + xy[:, :, 1] * cos_a) * scale_y
        transformed = np.stack([rx, ry], axis=-1) + shift
        xy = np.where(active[:, :, None], np.clip(transformed, -KINEMATIC_CLIP, KINEMATIC_CLIP), 0.0)

    # 2b (v3). Resting non-dominant hand synthesis + pose arm dropout
    if v3 and rng.random() < 0.45:
        xy, mask = _synthesize_resting_non_dominant_hand(xy, mask, rng)
        active = (mask > 0.5) | (xy[:, :, 0] != 0.0) | (xy[:, :, 1] != 0.0)

    if v3 and rng.random() < 0.25:
        # Randomly drop pose elbows/wrists (45..48) to mirror occasional lower-frame crops.
        drop_idx = int(rng.integers(45, 49))
        xy[:, drop_idx] = 0.0
        mask[:, drop_idx] = 0.0
        active[:, drop_idx] = False

    # 3. Mild Gaussian coordinate jitter (webcam tracking noise simulation)
    if rng.random() < 0.7:
        sigma = float(rng.uniform(0.004, 0.015) if v3 else rng.uniform(0.004, 0.012))
        noise = rng.normal(0.0, sigma, size=xy.shape).astype(np.float32)
        xy = np.where(active[:, :, None], np.clip(xy + noise, -KINEMATIC_CLIP, KINEMATIC_CLIP), 0.0)

    # 4. Random short hand-dropout (1..4 frames) simulating live tracking blinks
    if steps >= 12 and rng.random() < 0.45:
        drop_len = int(rng.integers(1, 5))
        start = int(rng.integers(1, max(2, steps - drop_len)))
        hand_slice = slice(0, 21) if rng.random() < 0.5 else slice(21, 42)
        xy[start : start + drop_len, hand_slice] = 0.0
        mask[start : start + drop_len, hand_slice] = 0.0

    base = np.concatenate([xy, mask[:, :, None]], axis=2).astype(np.float32)

    # 5. Random neutral/pause boundary padding (simulating live prebuffer & 400ms end_pause)
    pad_prob = 0.65 if v3 else 0.60
    max_trail = 9 if v3 else 7
    if rng.random() < pad_prob and steps < max_steps:
        lead = int(rng.integers(0, min(5, max_steps - steps + 1)))
        trail = int(rng.integers(0, min(max_trail, max_steps - steps - lead + 1)))
        parts = []
        if lead > 0:
            lead_block = np.repeat(base[:1], lead, axis=0)
            lead_active = (lead_block[:, :, 2] > 0.5) | (lead_block[:, :, 0] != 0.0) | (lead_block[:, :, 1] != 0.0)
            lead_jitter = rng.normal(0.0, 0.003, size=lead_block[:, :, :2].shape).astype(np.float32)
            lead_block[:, :, :2] = np.where(
                lead_active[:, :, None],
                np.clip(lead_block[:, :, :2] + lead_jitter, -KINEMATIC_CLIP, KINEMATIC_CLIP),
                0.0,
            )
            parts.append(lead_block)
        parts.append(base)
        if trail > 0:
            trail_block = np.repeat(base[-1:], trail, axis=0)
            trail_active = (trail_block[:, :, 2] > 0.5) | (trail_block[:, :, 0] != 0.0) | (trail_block[:, :, 1] != 0.0)
            trail_jitter = rng.normal(0.0, 0.003, size=trail_block[:, :, :2].shape).astype(np.float32)
            trail_block[:, :, :2] = np.where(
                trail_active[:, :, None],
                np.clip(trail_block[:, :, :2] + trail_jitter, -KINEMATIC_CLIP, KINEMATIC_CLIP),
                0.0,
            )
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
