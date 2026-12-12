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


def test_single_active_hand_not_damped_by_stationary_resting_hand():
    """Moving right hand while all 21 left-hand landmarks stay visible & still must trigger collection."""
    segmenter = AutomaticSegmenter()
    xy, mask, _ = raw_sequence()
    # Both hands fully visible (left=0..20 stationary, right=21..41 moves only during active phase).
    base_frame = xy[0].copy()
    base_mask = mask[0].copy()
    base_mask[:42] = 1
    base_frame[:21] = [0.25, 0.80]
    base_frame[21:42] = [0.65, 0.55]

    emitted = []
    # Complete initial presence-triggered segment, then rearm back to WAITING while BOTH hands stay visible.
    t_idx = 0
    while not emitted and t_idx < 25:
        out = segmenter.push(t_idx * 1000 / 15, base_frame.copy(), base_mask, 640, 480)
        t_idx += 1
        if out:
            emitted.append(out)
    assert len(emitted) == 1
    assert segmenter.state == "WAIT_REARM"

    while segmenter.state != "WAITING" and t_idx < 45:
        segmenter.push(t_idx * 1000 / 15, base_frame.copy(), base_mask, 640, 480)
        t_idx += 1
    assert segmenter.state == "WAITING"

    # Now ONLY right hand moves cleanly across 10 frames while left hand stays completely frozen.
    for x in np.linspace(0.65, 0.85, 10):
        f = base_frame.copy()
        f[21:42, 0] = x
        segmenter.push(t_idx * 1000 / 15, f, base_mask, 640, 480)
        t_idx += 1
    assert segmenter.state == "COLLECTING"

    # Hold still to finish segment via end_pause
    second_out = None
    for _ in range(15):
        f = base_frame.copy()
        f[21:42, 0] = 0.85
        res = segmenter.push(t_idx * 1000 / 15, f, base_mask, 640, 480)
        t_idx += 1
        if res is not None:
            second_out = res
            break
    assert second_out is not None and second_out.valid is True and second_out.reason == "end_pause"


def test_hand_exit_commits_complete_natural_sign_when_enabled():
    """Natural sign (raise -> sign -> lower out of frame while shoulders stay visible) commits cleanly."""
    segmenter = AutomaticSegmenter({"tracking_gap_ms": 350, "hand_exit_commit_ms": 350})
    motion = list(np.linspace(0.45, 0.72, 14))
    results = push(segmenter, [None] * 4 + motion + [None] * 10)
    assert len(results) == 1
    assert results[0].valid is True
    assert results[0].reason == "hand_exit"
    # Trailing no-hand frames must be trimmed from the committed segment.
    assert segmenter.observed_hand(results[0].frames[-1]) is True
    assert results[0].motion_end_ms == results[0].frames[-1].timestamp_ms


def test_hand_exit_still_rejects_short_flicker_and_lost_shoulders():
    """Short flicker (< minimum_segment_ms) or missing body must still fail closed as tracking_lost."""
    segmenter = AutomaticSegmenter({"tracking_gap_ms": 350, "hand_exit_commit_ms": 350})
    short_motion = list(np.linspace(0.45, 0.7, 5))
    results = push(segmenter, [None] * 3 + short_motion + [None] * 10)
    assert len(results) == 1 and results[0].valid is False and results[0].reason == "tracking_lost"

    # Full-length sign followed by body/camera occlusion (shoulders gone) must NOT commit hand_exit.
    segmenter_occ = AutomaticSegmenter({"tracking_gap_ms": 350, "hand_exit_commit_ms": 350})
    xy, mask, _ = raw_sequence()
    emitted = []
    for i in range(28):
        frame, vis = xy[0].copy(), mask[0].copy()
        if i < 16:
            frame[:21, 0] = 0.45 + 0.015 * i
        else:
            vis[:] = 0  # both hands AND shoulders lost
        out = segmenter_occ.push(i * 1000 / 15, frame, vis, 640, 480)
        if out:
            emitted.append(out)
    assert len(emitted) == 1 and emitted[0].valid is False and emitted[0].reason == "tracking_lost"
