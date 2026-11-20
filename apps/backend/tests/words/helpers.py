import numpy as np
from uuid import uuid4
from app.words.contract import FEATURE_VERSION, canonical_hash


def raw_sequence(frames=30, both_hands=False):
    xy = np.zeros((frames, 49, 2), dtype=float)
    mask = np.zeros((frames, 49), dtype=int)
    for i in range(frames):
        xy[i, :21] = [.45 + .03 * np.sin(i / 6), .5]
    mask[:, :21] = 1
    xy[:, 43], xy[:, 44] = [.4, .3], [.6, .3]
    mask[:, 43:45] = 1
    if both_hands:
        xy[:, 21:42], mask[:, 21:42] = [.6, .5], 1
    return xy, mask, np.arange(frames) * 1000 / 15


def payload(metadata=None):
    xy, mask, timestamps = raw_sequence()
    return {"attempt_id": str(uuid4()), "model_version": "test-v1", "feature_version": FEATURE_VERSION,
            "extractor_id": canonical_hash((metadata or {}).get("extractor", {"test": True})),
            "final": True, "orientation": "unmirrored", "width": 640, "height": 480,
            "landmarks": xy.tolist(), "mask": mask.tolist(), "timestamps_ms": timestamps.tolist()}

