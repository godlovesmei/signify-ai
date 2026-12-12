import json
from pathlib import Path
import numpy as np
import pytest

from training.words.evaluation import (
    _ensure_within,
    _perturb_boundary_pad,
    _perturb_geometry,
    _perturb_hand_dropout,
    _perturb_speed,
    aggregate_live_eval_sessions,
    match_stream_events,
    temporal_iou,
    wilson_ci,
)
from helpers import raw_sequence


def test_wilson_ci_bounds_and_edge_cases():
    empty = wilson_ci(0, 0)
    assert empty["rate"] is None and empty["ci_low"] is None and empty["ci_high"] is None

    perfect = wilson_ci(100, 100)
    assert perfect["rate"] == 1.0
    assert 0.95 < perfect["ci_low"] < 1.0
    assert perfect["ci_high"] == 1.0

    zero = wilson_ci(0, 100)
    assert zero["rate"] == 0.0
    assert zero["ci_low"] == 0.0
    assert 0.0 < zero["ci_high"] < 0.05

    mid = wilson_ci(314, 320)
    assert mid["numerator"] == 314 and mid["denominator"] == 320
    assert abs(mid["rate"] - 314 / 320) < 1e-5
    assert mid["ci_low"] < mid["rate"] < mid["ci_high"]


def test_temporal_iou_and_stream_event_matching():
    assert temporal_iou((0, 1000), (0, 1000)) == pytest.approx(1.0)
    assert temporal_iou((0, 1000), (500, 1500)) == pytest.approx(1 / 3)
    assert temporal_iou((0, 1000), (1000, 2000)) == 0.0

    gt = [
        {"label": "Halo", "start_ms": 1000, "end_ms": 2000},
        {"label": "Halo", "start_ms": 3500, "end_ms": 4500},
        {"label": "Makan", "start_ms": 6000, "end_ms": 7200},
    ]
    preds = [
        {"valid_segment": True, "decision": "RECOGNIZED", "label": "Halo", "start_ms": 950, "end_ms": 2100},
        # Duplicate commit overlapping GT 0
        {"valid_segment": True, "decision": "RECOGNIZED", "label": "Halo", "start_ms": 1500, "end_ms": 2150},
        # Valid second repeat of Halo
        {"valid_segment": True, "decision": "RECOGNIZED", "label": "Halo", "start_ms": 3450, "end_ms": 4600},
        # Wrong label on Makan
        {"valid_segment": True, "decision": "RECOGNIZED", "label": "Minum", "start_ms": 6050, "end_ms": 7150},
        # False commit during pure idle window
        {"valid_segment": True, "decision": "RECOGNIZED", "label": "Apa", "start_ms": 8200, "end_ms": 8800},
    ]
    idle = [(0, 900), (8000, 9500)]
    res = match_stream_events(gt, preds, idle, iou_threshold=0.5)
    assert res["tp"] == 2
    assert res["fp"] == 3
    assert res["fn"] == 1
    assert res["segmentation_matched"] == 3
    assert res["duplicate_commits"] == 2  # extra Halo + wrong-label Minum overlapping GT
    assert res["idle_false_commits"] == 1


def test_perturbation_helpers_preserve_contract_shapes():
    xy, mask, times = raw_sequence(30)
    clip = {
        "id": "demo",
        "label": "Halo",
        "label_index": 11,
        "landmarks": xy.astype(np.float32),
        "mask": mask.astype(np.uint8),
        "timestamps_ms": times.astype(np.float64),
        "width": 400,
        "height": 300,
    }
    slow = _perturb_speed(clip, 0.75)
    fast = _perturb_speed(clip, 1.50)
    assert len(slow["timestamps_ms"]) > len(clip["timestamps_ms"])
    assert len(fast["timestamps_ms"]) < len(clip["timestamps_ms"])
    assert np.all(np.diff(slow["timestamps_ms"]) > 0)

    padded = _perturb_boundary_pad(clip, 4, np.random.default_rng(1))
    assert len(padded["timestamps_ms"]) == len(clip["timestamps_ms"]) + 8
    assert np.all(np.diff(padded["timestamps_ms"]) > 0)

    dropped = _perturb_hand_dropout(clip, 0.30)
    assert dropped["mask"][:, :42].sum() < clip["mask"][:, :42].sum()

    geo = _perturb_geometry(clip, jitter_sigma=0.01, scale=0.9, angle_deg=10.0, rng=np.random.default_rng(2))
    assert geo["landmarks"].shape == clip["landmarks"].shape
    assert np.isfinite(geo["landmarks"]).all()


def test_ensure_within_rejects_path_traversal(tmp_path: Path):
    base = tmp_path / "sandbox"
    base.mkdir()
    inside = base / "file.json"
    assert _ensure_within(base, inside) == inside.resolve()
    with pytest.raises(ValueError, match="escapes"):
        _ensure_within(base, base / ".." / "outside.json")


def test_aggregate_live_eval_sessions(tmp_path: Path):
    sessions_dir = tmp_path / "sessions"
    sessions_dir.mkdir()
    session_a = {
        "protocol": "u01-ood",
        "metadata": {
            "signerCode": "P01",
            "deviceLabel": "Desktop-Chrome",
            "lighting": "bright",
            "background": "plain",
            "distance": "normal",
        },
        "telemetry": {"coldStartMs": 1250.0, "extractFps": 14.8},
        "trials": [
            {"expectedOutcome": "UNRECOGNIZED", "decision": "UNRECOGNIZED", "passed": True, "e2eMs": 520.0, "inferenceMs": 12.1},
            {"expectedOutcome": "UNRECOGNIZED", "decision": "RECOGNIZED", "passed": False, "e2eMs": 495.0, "inferenceMs": 11.4},
        ],
    }
    session_b = {
        "protocol": "u03-occlusion",
        "metadata": {
            "signerCode": "P02",
            "deviceLabel": "Android-Chrome",
            "lighting": "dim",
            "background": "cluttered",
            "distance": "normal",
        },
        "telemetry": {"coldStartMs": 2100.0, "extractFps": 12.2},
        "trials": [
            {"expectedOutcome": "INVALID_INPUT", "decision": "INVALID_INPUT", "passed": True, "e2eMs": 410.0, "inferenceMs": 0.0},
            {"expectedOutcome": "RECOGNIZED", "decision": "RECOGNIZED", "passed": True, "e2eMs": 610.0, "inferenceMs": 18.2},
        ],
    }
    (sessions_dir / "s1.json").write_text(json.dumps(session_a), encoding="utf-8")
    (sessions_dir / "s2.json").write_text(json.dumps(session_b), encoding="utf-8")

    out_file = tmp_path / "summary.json"
    summary = aggregate_live_eval_sessions(sessions_dir, out_file)
    assert out_file.exists()
    assert summary["session_files_count"] == 2
    assert summary["protocol_summary"]["u01-ood"]["outside_vocabulary_far"]["numerator"] == 1
    assert summary["protocol_summary"]["u01-ood"]["outside_vocabulary_far"]["denominator"] == 2
    assert summary["protocol_summary"]["u03-occlusion"]["no_hand_invalid_rate"]["rate"] == 1.0
    assert summary["protocol_summary"]["u03-occlusion"]["no_hand_false_recognized"]["rate"] == 0.0
    assert summary["realtime_telemetry"]["e2e_ms"]["count"] == 4
