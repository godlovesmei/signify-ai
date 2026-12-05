import json
from pathlib import Path
import numpy as np
import pytest
from app.words.segmentation import AutomaticSegmenter
from app.schemas.words import WordSequence
from helpers import raw_sequence

FIXTURE_PATH = Path(__file__).resolve().parent / "fixtures" / "segmentation_replay.json"


def push(segmenter, positions):
    xy, mask, _ = raw_sequence()
    outputs = []
    for i, position in enumerate(positions):
        frame, visibility = xy[0].copy(), mask[0].copy()
        if position is None:
            visibility[:42] = 0
        else:
            frame[:21, 0] = position
        result = segmenter.push(i * 1000 / 15, frame, visibility, 640, 480)
        if result:
            outputs.append(result)
    return outputs


def test_holding_one_pose_emits_once_without_buttons():
    results = push(AutomaticSegmenter(), [None] * 5 + [.45] * 60)
    assert len(results) == 1 and results[0].valid
    assert results[0].reason == "end_pause"
    request = results[0].request("test", "a" * 64)
    assert WordSequence.model_validate(request).final is True


def test_same_word_can_be_performed_again_after_rearm():
    motion = list(np.linspace(.45, .7, 12))
    results = push(AutomaticSegmenter(), [None] * 5 + motion + [.7] * 16 + [None] * 8 + motion + [.7] * 16)
    assert len(results) == 2 and all(result.valid for result in results)
    assert results[0].attempt_id != results[1].attempt_id


def test_idle_and_tracking_loss_are_not_word_completions():
    assert push(AutomaticSegmenter(), [None] * 100) == []
    results = push(AutomaticSegmenter(), list(np.linspace(.45, .7, 8)) + [None] * 10)
    assert len(results) == 1 and results[0].valid is False
    assert results[0].reason == "tracking_lost"


def test_reset_discards_buffer_and_nonmonotonic_frames_are_rejected():
    segmenter = AutomaticSegmenter()
    push(segmenter, list(np.linspace(.45, .7, 8)))
    segmenter.reset()
    assert segmenter.state == "WAITING" and segmenter.frames == []
    xy, mask, _ = raw_sequence()
    segmenter.push(100, xy[0], mask[0], 640, 480)
    with pytest.raises(ValueError, match="strictly increase"):
        segmenter.push(100, xy[0], mask[0], 640, 480)


def test_shared_replay_fixtures_match_python_segmenter():
    payload = json.loads(FIXTURE_PATH.read_text())
    for scenario in payload["scenarios"]:
        segmenter = AutomaticSegmenter(scenario["config"])
        emitted = []
        for step in scenario["steps"]:
            out = segmenter.push(
                step["timestamp_ms"],
                step["landmarks"],
                step["mask"],
                scenario["width"],
                scenario["height"],
            )
            assert segmenter.state == step["expected_state"]
            assert (out is not None) is step["emitted"]
            if out is not None:
                emitted.append({
                    "valid": out.valid,
                    "reason": out.reason,
                    "frame_count": len(out.frames),
                    "timestamps_ms": [round(f.timestamp_ms - out.frames[0].timestamp_ms, 6) for f in out.frames],
                    "first_frame_timestamp_ms": out.frames[0].timestamp_ms,
                    "last_frame_timestamp_ms": out.frames[-1].timestamp_ms,
                    "first_point_0": np.round(out.frames[0].xy[0], 6).tolist(),
                    "last_point_0": np.round(out.frames[-1].xy[0], 6).tolist(),
                })
        assert emitted == scenario["expected_segments"], scenario["name"]
