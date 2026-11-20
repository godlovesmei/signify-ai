"""Versioned model input contract shared by extraction, training and inference."""
import hashlib
import json

FEATURE_VERSION = "bisindo.xy49.v1"
POSE_INDICES = (0, 11, 12, 13, 14, 15, 16)
POINT_COUNT = 49
FEATURE_COUNT = POINT_COUNT * 3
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


def canonical_hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     allow_nan=False).encode()).hexdigest()


PREPROCESS_HASH = canonical_hash(PREPROCESS)

