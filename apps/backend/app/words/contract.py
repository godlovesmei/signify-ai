"""Versioned model input contract shared by extraction, training and inference."""
import hashlib
import json

FEATURE_VERSION = "bisindo.xy49.v1"
FEATURE_VERSION_V2 = "bisindo.xy49.v2"
POSE_INDICES = (0, 11, 12, 13, 14, 15, 16)
POINT_COUNT = 49
FEATURE_COUNT = POINT_COUNT * 3
HAND_LOCAL_FEATURE_COUNT = 40 * 2
VELOCITY_FEATURE_COUNT = POINT_COUNT * 2
ANCHOR_FEATURE_COUNT = 2 * 3 * 2
FEATURE_COUNT_V2 = (
    FEATURE_COUNT + HAND_LOCAL_FEATURE_COUNT + VELOCITY_FEATURE_COUNT + ANCHOR_FEATURE_COUNT
)
LABELS = (
    "Apa", "Apa Kabar", "Bagaimana", "Baik", "Belajar", "Berapa", "Berdiri", "Bingung",
    "Dia", "Dimana", "Duduk", "Halo", "Kalian", "Kami", "Kamu", "Kapan", "Kemana",
    "Kita", "Makan", "Mandi", "Marah", "Melihat", "Membaca", "Menulis", "Mereka",
    "Minum", "Pendek", "Ramah", "Sabar", "Saya", "Sedih", "Selamat Malam",
    "Selamat Pagi", "Selamat Siang", "Selamat Sore", "Senang", "Siapa", "Terima Kasih",
    "Tidur", "Tinggi",
)
PREPROCESS = {
    "feature_version": FEATURE_VERSION,
    "sampling_hz": 15,
    "max_duration_ms": 7000,
    "max_steps": 112,
    "max_gap_ms": 200,
    "minimum_steps": 8,
    "minimum_shoulder_fraction": 0.8,
    "minimum_hand_fraction": 0.7,
    "minimum_hand_points": 10,
    "minimum_shoulder_pixels": 5,
    "point_order": "left_hand_0:21,right_hand_0:21,pose_0_11_12_13_14_15_16",
    "coordinates": "unmirrored normalized image xy; aspect-correct pixel coordinates",
    "mask": "observed=1,missing_or_interpolated=0; sequence padding uses lengths separately",
    "normalization": "clip_median_shoulder_midpoint_and_distance",
    "trim": "leading_and_trailing_frames_without_observed_hand",
}
PREPROCESS_V2 = {
    **PREPROCESS,
    "feature_version": FEATURE_VERSION_V2,
    "max_gap_ms": 350,
    "kinematics": "global_xy_mask_147+hand_local_wrist_palm_80+velocity_98+wrist_face_shoulder_12",
}


def canonical_hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     allow_nan=False).encode()).hexdigest()


PREPROCESS_HASH = canonical_hash(PREPROCESS)
PREPROCESS_HASH_V2 = canonical_hash(PREPROCESS_V2)

FEATURE_SPECS = {
    FEATURE_VERSION: {
        "feature_version": FEATURE_VERSION,
        "feature_count": FEATURE_COUNT,
        "preprocess": PREPROCESS,
        "preprocess_hash": PREPROCESS_HASH,
    },
    FEATURE_VERSION_V2: {
        "feature_version": FEATURE_VERSION_V2,
        "feature_count": FEATURE_COUNT_V2,
        "preprocess": PREPROCESS_V2,
        "preprocess_hash": PREPROCESS_HASH_V2,
    },
}


def get_feature_spec(feature_version: str = FEATURE_VERSION) -> dict:
    spec = FEATURE_SPECS.get(feature_version)
    if spec is None:
        raise ValueError(f"Unsupported feature_version: {feature_version}")
    return spec

