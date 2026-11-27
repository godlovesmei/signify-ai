import type { WordSequenceQuality } from './wordApi';

export const WORD_FEATURE_VERSION_V1 = 'bisindo.xy49.v1' as const;
export const WORD_FEATURE_VERSION_V2 = 'bisindo.xy49.v2' as const;

export type WordFeatureVersion =
  | typeof WORD_FEATURE_VERSION_V1
  | typeof WORD_FEATURE_VERSION_V2;

export const POINT_COUNT = 49;
export const FEATURE_COUNT_V1 = POINT_COUNT * 3; // 147
export const FEATURE_COUNT_V2 = 337; // 147 + 80 + 98 + 12

const KINEMATIC_CLIP = 5.0;
const MIN_PALM_SCALE = 1e-3;
const ANCHOR_INDICES = [42, 43, 44] as const;

interface PreprocessConfig {
  samplingHz: number;
  maxDurationMs: number;
  maxSteps: number;
  maxGapMs: number;
  minimumSteps: number;
  minimumShoulderFraction: number;
  minimumHandFraction: number;
  minimumHandPoints: number;
  minimumShoulderPixels: number;
}

const PREPROCESS_V1_CONFIG: PreprocessConfig = {
  samplingHz: 15,
  maxDurationMs: 7000,
  maxSteps: 112,
  maxGapMs: 200,
  minimumSteps: 8,
  minimumShoulderFraction: 0.8,
  minimumHandFraction: 0.7,
  minimumHandPoints: 10,
  minimumShoulderPixels: 5,
};

const PREPROCESS_V2_CONFIG: PreprocessConfig = {
  ...PREPROCESS_V1_CONFIG,
  maxGapMs: 350,
};

export class InvalidWordSequenceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'InvalidWordSequenceError';
  }
}

export interface PreprocessedWordSequence {
  values: Float32Array;
  steps: number;
  featureCount: number;
  quality: WordSequenceQuality;
}

function clampKinematic(value: number): number {
  if (value > KINEMATIC_CLIP) return KINEMATIC_CLIP;
  if (value < -KINEMATIC_CLIP) return -KINEMATIC_CLIP;
  return value;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function searchSortedLeft(sorted: number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Expand shoulder-normalized base tensor [T, 49, 3] into bisindo.xy49.v2 [T, 337].
 * Mirrors apps/backend/app/words/features.py:compute_kinematic_features.
 */
export function computeKinematicFeatures(
  base: Float32Array,
  steps: number,
): Float32Array {
  if (base.length !== steps * FEATURE_COUNT_V1) {
    throw new Error('Expected base feature tensor of shape [T, 49, 3].');
  }

  const out = new Float32Array(steps * FEATURE_COUNT_V2);
  const valid = new Uint8Array(steps * POINT_COUNT);

  for (let t = 0; t < steps; t += 1) {
    const baseRow = t * FEATURE_COUNT_V1;
    const outRow = t * FEATURE_COUNT_V2;
    for (let i = 0; i < FEATURE_COUNT_V1; i += 1) {
      out[outRow + i] = base[baseRow + i];
    }
    for (let p = 0; p < POINT_COUNT; p += 1) {
      const idx = baseRow + p * 3;
      const x = base[idx];
      const y = base[idx + 1];
      const m = base[idx + 2];
      valid[t * POINT_COUNT + p] = m > 0.5 || x !== 0 || y !== 0 ? 1 : 0;
    }
  }

  // [147:227] wrist-centered, palm-scaled handshape (20 fingers x 2 coords x 2 hands)
  const handDefs: ReadonlyArray<readonly [number, number, number]> = [
    [0, 9, 5],
    [21, 30, 26],
  ];
  for (let handIdx = 0; handIdx < handDefs.length; handIdx += 1) {
    const [wrist, midMcp, idxMcp] = handDefs[handIdx];
    const handOutOffset = FEATURE_COUNT_V1 + handIdx * 40;
    for (let t = 0; t < steps; t += 1) {
      if (!valid[t * POINT_COUNT + wrist]) continue;
      const baseRow = t * FEATURE_COUNT_V1;
      const ox = base[baseRow + wrist * 3];
      const oy = base[baseRow + wrist * 3 + 1];

      let scale = 0;
      if (valid[t * POINT_COUNT + midMcp]) {
        scale = Math.hypot(
          base[baseRow + midMcp * 3] - ox,
          base[baseRow + midMcp * 3 + 1] - oy,
        );
      }
      if (scale < MIN_PALM_SCALE && valid[t * POINT_COUNT + idxMcp]) {
        scale = Math.hypot(
          base[baseRow + idxMcp * 3] - ox,
          base[baseRow + idxMcp * 3 + 1] - oy,
        );
      }
      if (scale < MIN_PALM_SCALE) continue;

      const outRow = t * FEATURE_COUNT_V2 + handOutOffset;
      for (let fingerOffset = 0; fingerOffset < 20; fingerOffset += 1) {
        const pt = wrist + 1 + fingerOffset;
        if (!valid[t * POINT_COUNT + pt]) continue;
        const dx = (base[baseRow + pt * 3] - ox) / scale;
        const dy = (base[baseRow + pt * 3 + 1] - oy) / scale;
        out[outRow + fingerOffset * 2] = clampKinematic(dx);
        out[outRow + fingerOffset * 2 + 1] = clampKinematic(dy);
      }
    }
  }

  // [227:325] frame-to-frame velocity (dx, dy) for 49 points
  const velocityOffset = FEATURE_COUNT_V1 + 80;
  for (let t = 1; t < steps; t += 1) {
    const curBase = t * FEATURE_COUNT_V1;
    const prevBase = (t - 1) * FEATURE_COUNT_V1;
    const outRow = t * FEATURE_COUNT_V2 + velocityOffset;
    for (let p = 0; p < POINT_COUNT; p += 1) {
      if (valid[t * POINT_COUNT + p] && valid[(t - 1) * POINT_COUNT + p]) {
        out[outRow + p * 2] = clampKinematic(
          base[curBase + p * 3] - base[prevBase + p * 3],
        );
        out[outRow + p * 2 + 1] = clampKinematic(
          base[curBase + p * 3 + 1] - base[prevBase + p * 3 + 1],
        );
      }
    }
  }

  // [325:337] wrist-to-(nose, left_shoulder, right_shoulder) vectors
  const anchorOffset = velocityOffset + POINT_COUNT * 2;
  const wrists = [0, 21] as const;
  for (let t = 0; t < steps; t += 1) {
    const baseRow = t * FEATURE_COUNT_V1;
    const outRow = t * FEATURE_COUNT_V2 + anchorOffset;
    let slot = 0;
    for (const wrist of wrists) {
      const wValid = valid[t * POINT_COUNT + wrist];
      const wx = base[baseRow + wrist * 3];
      const wy = base[baseRow + wrist * 3 + 1];
      for (const anchor of ANCHOR_INDICES) {
        if (wValid && valid[t * POINT_COUNT + anchor]) {
          out[outRow + slot * 2] = clampKinematic(wx - base[baseRow + anchor * 3]);
          out[outRow + slot * 2 + 1] = clampKinematic(wy - base[baseRow + anchor * 3 + 1]);
        }
        slot += 1;
      }
    }
  }

  return out;
}

/**
 * Pure TypeScript port of apps/backend/app/words/features.py:preprocess.
 */
export function preprocessWordSequence(
  landmarks: ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>>,
  mask: ReadonlyArray<ReadonlyArray<number>>,
  timestampsMs: ReadonlyArray<number>,
  width: number,
  height: number,
  featureVersion: string = WORD_FEATURE_VERSION_V2,
): PreprocessedWordSequence {
  if (
    featureVersion !== WORD_FEATURE_VERSION_V1 &&
    featureVersion !== WORD_FEATURE_VERSION_V2
  ) {
    throw new InvalidWordSequenceError(
      'unsupported_feature_version',
      `Unsupported feature_version: ${featureVersion}`,
    );
  }
  const cfg =
    featureVersion === WORD_FEATURE_VERSION_V2
      ? PREPROCESS_V2_CONFIG
      : PREPROCESS_V1_CONFIG;

  const n = landmarks.length;
  if (n < 2 || mask.length !== n || timestampsMs.length !== n) {
    throw new InvalidWordSequenceError(
      'invalid_shape',
      'Expected [N,49,2], [N,49] and N timestamps.',
    );
  }
  if (!(width >= 16 && width <= 8192 && height >= 16 && height <= 8192)) {
    throw new InvalidWordSequenceError(
      'invalid_dimensions',
      'Invalid original frame dimensions.',
    );
  }

  for (let i = 0; i < n; i += 1) {
    const t = timestampsMs[i];
    if (!Number.isFinite(t) || (i > 0 && t <= timestampsMs[i - 1])) {
      throw new InvalidWordSequenceError(
        'invalid_values',
        'Coordinates must be finite; timestamps strictly increase.',
      );
    }
    const framePts = landmarks[i];
    const frameMask = mask[i];
    if (!framePts || framePts.length !== POINT_COUNT || !frameMask || frameMask.length !== POINT_COUNT) {
      throw new InvalidWordSequenceError(
        'invalid_shape',
        'Expected [N,49,2], [N,49] and N timestamps.',
      );
    }
    for (let p = 0; p < POINT_COUNT; p += 1) {
      const pair = framePts[p];
      const m = frameMask[p];
      if (
        !pair ||
        pair.length !== 2 ||
        !Number.isFinite(pair[0]) ||
        !Number.isFinite(pair[1]) ||
        (m !== 0 && m !== 1)
      ) {
        throw new InvalidWordSequenceError(
          'invalid_values',
          'Coordinates must be finite; timestamps strictly increase.',
        );
      }
    }
  }

  if (timestampsMs[n - 1] - timestampsMs[0] > cfg.maxDurationMs) {
    throw new InvalidWordSequenceError(
      'sequence_too_long',
      'Sequence exceeds seven seconds.',
    );
  }

  const handObserved: boolean[] = new Array(n);
  let firstHand = -1;
  let lastHand = -1;
  for (let i = 0; i < n; i += 1) {
    let left = 0;
    let right = 0;
    const row = mask[i];
    for (let p = 0; p < 21; p += 1) {
      left += row[p];
      right += row[21 + p];
    }
    const ok = Math.max(left, right) >= cfg.minimumHandPoints;
    handObserved[i] = ok;
    if (ok) {
      if (firstHand === -1) firstHand = i;
      lastHand = i;
    }
  }

  if (firstHand === -1) {
    throw new InvalidWordSequenceError(
      'no_hands',
      'No sufficiently observed hand in the sequence.',
    );
  }

  const start = firstHand;
  const end = lastHand + 1;
  const mLen = end - start;
  const trimmedTimes = new Array<number>(mLen);
  const t0 = timestampsMs[start];
  let handCount = 0;
  let shoulderCount = 0;
  const handTimes: number[] = [];
  const shoulderMidX: number[] = [];
  const shoulderMidY: number[] = [];
  const shoulderDists: number[] = [];

  for (let i = 0; i < mLen; i += 1) {
    const src = start + i;
    const relTime = timestampsMs[src] - t0;
    trimmedTimes[i] = relTime;
    if (handObserved[src]) {
      handCount += 1;
      handTimes.push(relTime);
    }
    if (mask[src][43] === 1 && mask[src][44] === 1) {
      shoulderCount += 1;
      const lx = landmarks[src][43][0] * width;
      const ly = landmarks[src][43][1] * height;
      const rx = landmarks[src][44][0] * width;
      const ry = landmarks[src][44][1] * height;
      shoulderMidX.push((lx + rx) / 2);
      shoulderMidY.push((ly + ry) / 2);
      shoulderDists.push(Math.hypot(lx - rx, ly - ry));
    }
  }

  const handFraction = Math.round((handCount / mLen) * 10000) / 10000;
  const shoulderFraction = Math.round((shoulderCount / mLen) * 10000) / 10000;
  const quality: WordSequenceQuality = {
    hand_fraction: handFraction,
    shoulder_fraction: shoulderFraction,
    source_frames: mLen,
    trimmed_frames: start + (n - end),
  };

  if (
    handFraction < cfg.minimumHandFraction ||
    shoulderFraction < cfg.minimumShoulderFraction
  ) {
    throw new InvalidWordSequenceError(
      'insufficient_observation',
      'Keep shoulders and at least one hand visible.',
    );
  }

  if (mLen < 2) {
    throw new InvalidWordSequenceError(
      'missing_frames',
      'A long gap interrupts the observed movement.',
    );
  }
  for (let i = 1; i < handTimes.length; i += 1) {
    if (handTimes[i] - handTimes[i - 1] > cfg.maxGapMs) {
      throw new InvalidWordSequenceError(
        'missing_frames',
        'A long gap interrupts the observed movement.',
      );
    }
  }

  const centerX = median(shoulderMidX);
  const centerY = median(shoulderMidY);
  const scale = median(shoulderDists);
  if (scale < cfg.minimumShoulderPixels) {
    throw new InvalidWordSequenceError(
      'invalid_body_scale',
      'Shoulders are too close or unreliable.',
    );
  }

  const lastRelTime = trimmedTimes[mLen - 1];
  const stepMs = 1000 / cfg.samplingHz;
  const gridLen = Math.ceil((lastRelTime + 0.001) / stepMs);
  if (gridLen < cfg.minimumSteps) {
    throw new InvalidWordSequenceError(
      'sequence_too_short',
      'Not enough observed movement frames.',
    );
  }
  if (gridLen > cfg.maxSteps) {
    throw new InvalidWordSequenceError(
      'sequence_too_long',
      'Too many sampled time steps.',
    );
  }

  const grid = new Array<number>(gridLen);
  for (let i = 0; i < gridLen; i += 1) {
    grid[i] = i * stepMs;
  }

  const base = new Float32Array(gridLen * FEATURE_COUNT_V1);
  const nearestTolerance = Math.min(stepMs / 2, 35);

  for (let point = 0; point < POINT_COUNT; point += 1) {
    const vt: number[] = [];
    const vx: number[] = [];
    const vy: number[] = [];
    for (let i = 0; i < mLen; i += 1) {
      const src = start + i;
      if (mask[src][point] === 1) {
        vt.push(trimmedTimes[i]);
        vx.push((landmarks[src][point][0] * width - centerX) / scale);
        vy.push((landmarks[src][point][1] * height - centerY) / scale);
      }
    }
    if (vt.length === 0) continue;

    for (let i = 0; i < gridLen; i += 1) {
      const t = grid[i];
      const right = searchSortedLeft(vt, t);
      let near = -1;
      if (right - 1 >= 0 && right < vt.length) {
        near =
          Math.abs(vt[right - 1] - t) <= Math.abs(vt[right] - t)
            ? right - 1
            : right;
      } else if (right - 1 >= 0) {
        near = right - 1;
      } else if (right < vt.length) {
        near = right;
      }

      const outIdx = i * FEATURE_COUNT_V1 + point * 3;
      if (near !== -1 && Math.abs(vt[near] - t) <= nearestTolerance) {
        base[outIdx] = vx[near];
        base[outIdx + 1] = vy[near];
        base[outIdx + 2] = 1;
      } else if (
        right > 0 &&
        right < vt.length &&
        vt[right] - vt[right - 1] <= cfg.maxGapMs
      ) {
        const weight = (t - vt[right - 1]) / (vt[right] - vt[right - 1]);
        base[outIdx] = (1 - weight) * vx[right - 1] + weight * vx[right];
        base[outIdx + 1] = (1 - weight) * vy[right - 1] + weight * vy[right];
      }
    }
  }

  quality.steps = gridLen;
  quality.duration_ms = Math.round(lastRelTime * 100) / 100;
  quality.scale_pixels = Math.round(scale * 100) / 100;

  if (featureVersion === WORD_FEATURE_VERSION_V2) {
    return {
      values: computeKinematicFeatures(base, gridLen),
      steps: gridLen,
      featureCount: FEATURE_COUNT_V2,
      quality,
    };
  }
  return {
    values: base,
    steps: gridLen,
    featureCount: FEATURE_COUNT_V1,
    quality,
  };
}
