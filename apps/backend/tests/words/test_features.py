import numpy as np
import pytest
from app.words.contract import FEATURE_COUNT_V2, FEATURE_VERSION_V2
from app.words.features import preprocess, InvalidSequence
from helpers import raw_sequence


def test_normalization_preserves_body_relative_motion_across_resolution_and_translation():
    xy, mask, times = raw_sequence()
    original = preprocess(xy, mask, times, 640, 480)
    shifted = xy.copy()
    shifted[mask.astype(bool)] += [.1, .05]
    translated = preprocess(shifted, mask, times, 640, 480)
    doubled = preprocess(xy, mask, times, 1280, 960)
    np.testing.assert_allclose(original.values, translated.values, atol=1e-6)
    np.testing.assert_allclose(original.values, doubled.values, atol=1e-6)
    assert original.values.shape[1] == 147
    assert np.ptp(original.values[:, 0]) > 0


def test_one_hand_is_valid_but_no_hands_is_not():
    xy, mask, times = raw_sequence()
    assert preprocess(xy, mask, times, 640, 480).quality["hand_fraction"] == 1
    mask[:, :42] = 0
    with pytest.raises(InvalidSequence, match="No sufficiently observed hand"):
        preprocess(xy, mask, times, 640, 480)


def test_point_missingness_and_padding_are_not_invented_observations():
    xy, mask, times = raw_sequence()
    # A single finger disappears while the rest of one hand is observed.
    mask[12, 0] = 0
    result = preprocess(xy, mask, times, 640, 480).values.reshape(-1, 49, 3)
    assert result[12, 0, 2] == 0
    assert np.any(result[12, 0, :2] != 0)


def test_long_temporal_gap_is_rejected_instead_of_repeating_last_frame():
    xy, mask, times = raw_sequence()
    times[15:] += 500
    with pytest.raises(InvalidSequence) as error:
        preprocess(xy, mask, times, 640, 480)
    assert error.value.code == "missing_frames"


@pytest.mark.parametrize("problem", ["nan", "time_backwards", "bad_shape", "bad_mask", "no_shoulders", "too_short"])
def test_invalid_sequences_have_explicit_reasons(problem):
    xy, mask, times = raw_sequence()
    if problem == "nan": xy[0, 0, 0] = np.nan
    if problem == "time_backwards": times[2] = times[1]
    if problem == "bad_shape": xy = xy[:, :48]
    if problem == "bad_mask": mask[0, 0] = 2
    if problem == "no_shoulders": mask[:, 43:45] = 0
    if problem == "too_short": xy, mask, times = xy[:3], mask[:3], times[:3]
    with pytest.raises(InvalidSequence):
        preprocess(xy, mask, times, 640, 480)


def test_v2_kinematic_features_shape_and_invariance():
    xy, mask, times = raw_sequence(both_hands=True)
    # Give fingers distinct geometry relative to wrist so palm-scale is non-degenerate.
    xy[:, 9] = xy[:, 0] + [0.02, -0.05]
    xy[:, 8] = xy[:, 0] + [0.03, -0.08]
    xy[:, 30] = xy[:, 21] + [-0.02, -0.05]
    xy[:, 42] = [0.5, 0.2]
    mask[:, 42] = 1
    original = preprocess(xy, mask, times, 640, 480, feature_version=FEATURE_VERSION_V2)
    shifted = xy.copy()
    shifted[mask.astype(bool)] += [0.08, -0.04]
    translated = preprocess(shifted, mask, times, 640, 480, feature_version=FEATURE_VERSION_V2)
    doubled = preprocess(xy, mask, times, 1280, 960, feature_version=FEATURE_VERSION_V2)
    assert original.values.shape[1] == FEATURE_COUNT_V2 == 337
    assert np.isfinite(original.values).all()
    assert np.max(np.abs(original.values)) <= 5.0
    np.testing.assert_allclose(original.values, translated.values, atol=1e-5)
    np.testing.assert_allclose(original.values, doubled.values, atol=1e-5)
    # Velocity channel is zero at frame 0 and non-zero once the hand moves.
    assert np.all(original.values[0, 227:325] == 0)
    assert np.max(np.abs(original.values[1:, 227:325])) > 0
    # Handshape and wrist-anchor channels are populated.
    assert np.max(np.abs(original.values[:, 147:227])) > 0
    assert np.max(np.abs(original.values[:, 325:337])) > 0


def test_v2_gap_tolerance_accepts_267ms_and_rejects_500ms():
    xy, mask, times = raw_sequence()
    gap_267 = times.copy()
    gap_267[15:] += 200.0  # 66.7 + 200 = 266.7 ms gap
    with pytest.raises(InvalidSequence) as err_v1:
        preprocess(xy, mask, gap_267, 640, 480)
    assert err_v1.value.code == "missing_frames"
    v2 = preprocess(xy, mask, gap_267, 640, 480, feature_version=FEATURE_VERSION_V2)
    assert v2.values.shape[1] == FEATURE_COUNT_V2

    gap_500 = times.copy()
    gap_500[15:] += 500.0
    with pytest.raises(InvalidSequence) as err_v2:
        preprocess(xy, mask, gap_500, 640, 480, feature_version=FEATURE_VERSION_V2)
    assert err_v2.value.code == "missing_frames"

