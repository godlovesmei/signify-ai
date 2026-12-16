import json
from pathlib import Path
import numpy as np
import pytest
from app.words.segmentation import AutomaticSegmenter, SEGMENTATION_V2
from app.schemas.words import WordSequence
from helpers import raw_sequence

FIXTURE_PATH = Path(__file__).resolve().parent / "fixtures" / "segmentation_replay.json"
MANIFEST_PATH = (
    Path(__file__).resolve().parents[3]
    / "frontend"
    / "public"
    / "models"
    / "bisindo-words"
    / "manifest.json"
)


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


def test_segmentation_v2_matches_frontend_manifest_exactly():
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    assert manifest["segmentation"] == SEGMENTATION_V2


def test_v2_ema_and_hysteresis_tolerate_single_tremor_spike_during_quiet_hold():
    """A 1-frame tremor jitter spike during end_pause must not reset quiet_since in v2."""
    xy, mask, _ = raw_sequence()
    base = xy[0].copy()
    vis = mask[0].copy()
    vis[43] = vis[44] = 1
    base[43] = [0.35, 0.5]
    base[44] = [0.6625, 0.5]  # 200px shoulder scale at 640x480
    vis[:21] = 0
    vis[21:42] = 1

    seg = AutomaticSegmenter(SEGMENTATION_V2)
    dt = 1000 / 15
    t = 0.0
    # 1) Clear motion for 10 frames (~600ms) -> enters COLLECTING
    for i in range(10):
        f = base.copy()
        f[21:42, 0] = 0.45 + 0.025 * i
        seg.push(t, f, vis, 640, 480)
        t += dt
    assert seg.state == "COLLECTING"

    # 2) Quiet hold with a 1-frame ~3.3px tremor bump on frame 3 (~0.37 shoulder/s EMA, between 0.28 and 0.40)
    emitted = None
    hold_offsets = [0.0, 0.0, 0.0, 0.006, 0.0, 0.0, 0.0, 0.0, 0.0]
    for offset in hold_offsets:
        f = base.copy()
        f[21:42, 0] = 0.675 + offset
        out = seg.push(t, f, vis, 640, 480)
        t += dt
        if out is not None:
            emitted = out
            break

    assert emitted is not None and emitted.valid is True
    assert emitted.reason == "end_pause"
    assert emitted.emitted_at_ms is not None and emitted.motion_end_ms is not None
    assert emitted.emitted_at_ms - emitted.motion_end_ms >= SEGMENTATION_V2["end_pause_ms"]


def test_v2_hand_exit_records_nonzero_endpoint_wait_and_bypasses_rearm():
    """hand_exit in v2 must record emitted_at_ms >= motion_end_ms + hand_exit_commit_ms and jump straight to WAITING."""
    seg = AutomaticSegmenter(SEGMENTATION_V2)
    motion = list(np.linspace(0.45, 0.75, 14))
    results = push(seg, [None] * 3 + motion + [None] * 8)
    assert len(results) == 1
    out = results[0]
    assert out.valid is True
    assert out.reason == "hand_exit"
    assert out.emitted_at_ms is not None and out.motion_end_ms is not None
    assert out.emitted_at_ms - out.motion_end_ms >= SEGMENTATION_V2["hand_exit_commit_ms"]
    assert seg.state == "WAITING"


def test_brief_mid_sign_hand_dropout_clears_quiet_timer_instead_of_premature_end_pause():
    """Missing hand frames must reset quiet_since so reappearance does not fire a premature end_pause."""
    seg = AutomaticSegmenter(SEGMENTATION_V2)
    motion = list(np.linspace(0.45, 0.70, 10))
    # Move -> 2 brief quiet frames -> 2 dropped-hand frames (133ms < 250ms hand_exit) -> reappear + resume motion -> hold
    seq = [None] * 2 + motion + [0.70, 0.70, None, None, 0.72, 0.78, 0.84, 0.90] + [0.90] * 8
    results = push(seg, seq)
    assert len(results) == 1
    assert results[0].valid is True
    assert results[0].reason == "end_pause"
    # Segment must include the post-gap continuation frames (last point near 0.90, not cut short at 0.70)
    assert results[0].frames[-1].xy[0, 0] == pytest.approx(0.90, abs=1e-3)


def test_v2_discards_spurious_stationary_hand_lift_and_anchors_hand_exit_to_last_hand():
    """Stationary hand lift with no real motion must silently reset to WAITING, and 10 FPS hand_exit commits at 300ms."""
    seg_idle = AutomaticSegmenter(SEGMENTATION_V2)
    # Hand appears in frame and stays completely stationary for 20 frames (~1.3s) -> must NOT emit bogus segment
    idle_results = push(seg_idle, [None, None] + [0.5] * 20)
    assert idle_results == []
    assert seg_idle.state == "WAITING"

    # At 10 FPS (100ms/frame), anchoring hand_exit to last observed hand commits right at 300ms (3 missing frames), not 400ms
    seg_10fps = AutomaticSegmenter(SEGMENTATION_V2)
    xy, mask, _ = raw_sequence()
    emitted = []
    for i in range(18):
        frame, vis = xy[0].copy(), mask[0].copy()
        if i < 10:
            frame[:21, 0] = 0.42 + 0.03 * i
        else:
            vis[:42] = 0
        out = seg_10fps.push(i * 100.0, frame, vis, 640, 480)
        if out is not None:
            emitted.append(out)
    assert len(emitted) == 1
    assert emitted[0].valid is True
    assert emitted[0].reason == "hand_exit"
    assert emitted[0].emitted_at_ms - emitted[0].motion_end_ms == pytest.approx(300.0, abs=1e-6)
    assert seg_10fps.state == "WAITING"
