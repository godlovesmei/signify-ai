import numpy as np
import pytest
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

