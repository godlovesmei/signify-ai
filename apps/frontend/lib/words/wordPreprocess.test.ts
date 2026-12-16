import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FEATURE_COUNT_V1,
  FEATURE_COUNT_V2,
  InvalidWordSequenceError,
  preprocessWordSequence,
  WORD_FEATURE_VERSION_V1,
  WORD_FEATURE_VERSION_V2,
} from './wordPreprocess';

interface ParityFixture {
  model_version: string;
  feature_version: string;
  input_size: number;
  samples: Array<{
    id: string;
    label: string;
    width: number;
    height: number;
    timestamps_ms: number[];
    landmarks: [number, number][][];
    mask: (0 | 1)[][];
    expected_steps: number;
    expected_features_first_frame: number[];
    expected_features_last_frame: number[];
    expected_logits: number[];
  }>;
}

const PARITY_FIXTURE_PATH = resolve(
  __dirname,
  '../../tests/fixtures/word_v3_bigru_parity.json',
);

function buildSyntheticSequence(frames = 30) {
  const landmarks: [number, number][][] = [];
  const mask: (0 | 1)[][] = [];
  const timestampsMs: number[] = [];
  for (let i = 0; i < frames; i += 1) {
    const pts: [number, number][] = Array.from({ length: 49 }, () => [0, 0]);
    const m: (0 | 1)[] = Array.from({ length: 49 }, () => 0);
    for (let p = 0; p < 21; p += 1) {
      pts[p] = [0.45 + 0.03 * Math.sin(i / 6) + p * 0.002, 0.5 - p * 0.002];
      m[p] = 1;
    }
    pts[42] = [0.5, 0.2];
    pts[43] = [0.4, 0.3];
    pts[44] = [0.6, 0.3];
    m[42] = 1;
    m[43] = 1;
    m[44] = 1;
    landmarks.push(pts);
    mask.push(m);
    timestampsMs.push((i * 1000) / 15);
  }
  return { landmarks, mask, timestampsMs };
}

describe('wordPreprocess', () => {
  it('matches Python bisindo.xy49.v2 kinematic features across all 16 validation parity clips', () => {
    const fixture = JSON.parse(readFileSync(PARITY_FIXTURE_PATH, 'utf8')) as ParityFixture;
    expect(fixture.feature_version).toBe(WORD_FEATURE_VERSION_V2);
    expect(fixture.input_size).toBe(FEATURE_COUNT_V2);
    expect(fixture.samples.length).toBeGreaterThanOrEqual(8);

    let worstGlobalDiff = 0;
    let worstKinematicDiff = 0;
    for (const sample of fixture.samples) {
      const result = preprocessWordSequence(
        sample.landmarks,
        sample.mask,
        sample.timestamps_ms,
        sample.width,
        sample.height,
        WORD_FEATURE_VERSION_V2,
      );
      expect(result.steps, sample.id).toBe(sample.expected_steps);
      expect(result.featureCount).toBe(FEATURE_COUNT_V2);
      expect(result.values.length).toBe(sample.expected_steps * FEATURE_COUNT_V2);

      for (let f = 0; f < FEATURE_COUNT_V2; f += 1) {
        const diffFirst = Math.abs(
          result.values[f] - sample.expected_features_first_frame[f],
        );
        const diffLast = Math.abs(
          result.values[(result.steps - 1) * FEATURE_COUNT_V2 + f] -
            sample.expected_features_last_frame[f],
        );
        const maxHere = Math.max(diffFirst, diffLast);
        if (f < FEATURE_COUNT_V1) {
          worstGlobalDiff = Math.max(worstGlobalDiff, maxHere);
          expect(maxHere, `${sample.id} global[${f}]`).toBeLessThanOrEqual(2e-5);
        } else {
          worstKinematicDiff = Math.max(worstKinematicDiff, maxHere);
          expect(maxHere, `${sample.id} kinematic[${f}]`).toBeLessThanOrEqual(5e-4);
        }
      }
    }
    expect(worstGlobalDiff).toBeLessThanOrEqual(2e-5);
    expect(worstKinematicDiff).toBeLessThanOrEqual(5e-4);
  });

  it('enforces v1 vs v2 gap tolerances and rejects invalid sequences with typed codes', () => {
    const { landmarks, mask, timestampsMs } = buildSyntheticSequence(30);
    const v1 = preprocessWordSequence(
      landmarks,
      mask,
      timestampsMs,
      640,
      480,
      WORD_FEATURE_VERSION_V1,
    );
    expect(v1.featureCount).toBe(FEATURE_COUNT_V1);

    const gap267 = timestampsMs.map((t, idx) => (idx >= 15 ? t + 200 : t));
    expect(() =>
      preprocessWordSequence(landmarks, mask, gap267, 640, 480, WORD_FEATURE_VERSION_V1),
    ).toThrow(InvalidWordSequenceError);

    const v2Gap = preprocessWordSequence(
      landmarks,
      mask,
      gap267,
      640,
      480,
      WORD_FEATURE_VERSION_V2,
    );
    expect(v2Gap.featureCount).toBe(FEATURE_COUNT_V2);

    const gap500 = timestampsMs.map((t, idx) => (idx >= 15 ? t + 500 : t));
    expect(() =>
      preprocessWordSequence(landmarks, mask, gap500, 640, 480, WORD_FEATURE_VERSION_V2),
    ).toThrow(/gap/i);

    const noHandsMask = mask.map((row) => row.map((v, idx) => (idx < 42 ? 0 : v)) as (0 | 1)[]);
    expect(() =>
      preprocessWordSequence(landmarks, noHandsMask, timestampsMs, 640, 480, WORD_FEATURE_VERSION_V2),
    ).toThrow(/hand/i);
  });
});
