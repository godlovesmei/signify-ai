import { describe, expect, it } from 'vitest';

import { MEDIAPIPE_ASSETS, WORD_FEATURE_CONTRACT, buildBrowserExtractorMetadata } from './extractorConfig';
import {
  formatXy49Landmarks,
  formatXy49Mask,
  mapMediaPipeResultsToXy49,
  type NormalizedLandmarkLike,
} from './landmarkMapping';

function makeHand(baseX: number, baseY: number): NormalizedLandmarkLike[] {
  return Array.from({ length: 21 }, (_, idx) => ({
    x: baseX + idx * 0.001,
    y: baseY + idx * 0.002,
    z: 0,
  }));
}

function makePose(overrides: Record<number, Partial<NormalizedLandmarkLike>> = {}): NormalizedLandmarkLike[] {
  return Array.from({ length: 33 }, (_, idx) => ({
    x: 0.5 + idx * 0.001,
    y: 0.2 + idx * 0.001,
    z: 0,
    visibility: 0.9,
    ...overrides[idx],
  }));
}

describe('mapMediaPipeResultsToXy49', () => {
  it('maps Left hand to 0..20, Right hand to 21..41, and selected pose indices to 42..48', () => {
    const right = makeHand(0.6, 0.4);
    const left = makeHand(0.3, 0.5);
    const pose = makePose({
      13: { x: 0.1, y: 0.2, visibility: 0.49 }, // below visibility threshold -> masked out
      14: { x: 0.8, y: 0.7, visibility: 0.8, presence: 0.4 }, // below presence threshold -> masked out
    });

    const mapped = mapMediaPipeResultsToXy49(
      {
        landmarks: [right, left],
        handedness: [
          [{ categoryName: 'Right', score: 0.92 }],
          [{ categoryName: 'Left', score: 0.88 }],
        ],
      },
      { landmarks: [pose] },
    );

    expect(mapped.landmarks).toHaveLength(98);
    expect(mapped.mask).toHaveLength(49);

    const formatted = formatXy49Landmarks(mapped.landmarks);
    const mask = formatXy49Mask(mapped.mask);

    expect(mask.slice(0, 21).every((v) => v === 1)).toBe(true);
    expect(mask.slice(21, 42).every((v) => v === 1)).toBe(true);
    expect(formatted[0][0]).toBeCloseTo(0.3, 5);
    expect(formatted[21][0]).toBeCloseTo(0.6, 5);

    // Pose indices [0, 11, 12, 13, 14, 15, 16] -> outputs 42..48
    expect(mask.slice(42)).toEqual([1, 1, 1, 0, 0, 1, 1]);
    expect(formatted[42][0]).toBeCloseTo(0.5, 5);
    expect(formatted[43][0]).toBeCloseTo(0.511, 5);
    expect(formatted[45]).toEqual([0, 0]);
    expect(formatted[46]).toEqual([0, 0]);
  });

  it('keeps the highest-scoring detection when two detections share the same handedness', () => {
    const lowScore = makeHand(0.1, 0.1);
    const highScore = makeHand(0.7, 0.7);

    const mapped = mapMediaPipeResultsToXy49(
      {
        landmarks: [lowScore, highScore],
        handedness: [
          [{ category_name: 'Left', score: 0.6 }],
          [{ categoryName: 'Left', score: 0.95 }],
        ],
      },
      { landmarks: [] },
    );

    const formatted = formatXy49Landmarks(mapped.landmarks);
    const mask = formatXy49Mask(mapped.mask);
    expect(formatted[0][0]).toBeCloseTo(0.7, 5);
    expect(mask.slice(0, 21).every((v) => v === 1)).toBe(true);
    expect(mask.slice(21, 42).every((v) => v === 0)).toBe(true);
  });

  it('ignores non-finite landmarks and malformed hand lengths safely', () => {
    const broken = makeHand(0.2, 0.2);
    broken[5] = { x: Number.NaN, y: 0.5 };

    const mapped = mapMediaPipeResultsToXy49(
      {
        landmarks: [broken, makeHand(0.4, 0.4).slice(0, 10)],
        handedness: [
          [{ categoryName: 'Right', score: 0.9 }],
          [{ categoryName: 'Left', score: 0.9 }],
        ],
      },
      {
        landmarks: [makePose({ 0: { x: Number.POSITIVE_INFINITY, y: 0.2, visibility: 0.99 } })],
      },
    );

    expect(Array.from(mapped.mask.slice(0, 42)).every((v) => v === 0)).toBe(true);
    expect(mapped.mask[42]).toBe(0);
    expect(mapped.mask[43]).toBe(1);
  });

  it('matches pinned Python extractor assets and pose contract', () => {
    const metadata = buildBrowserExtractorMetadata('CPU');
    expect(WORD_FEATURE_CONTRACT.featureVersion).toBe('bisindo.xy49.v1');
    expect(WORD_FEATURE_CONTRACT.poseIndices).toEqual([0, 11, 12, 13, 14, 15, 16]);
    expect(metadata.assets['hand_landmarker.task'].sha256).toBe(
      MEDIAPIPE_ASSETS['hand_landmarker.task'].sha256,
    );
    expect(metadata.assets['pose_landmarker_lite.task'].sha256).toBe(
      MEDIAPIPE_ASSETS['pose_landmarker_lite.task'].sha256,
    );
  });
});
