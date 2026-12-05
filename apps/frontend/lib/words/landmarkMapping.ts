import { WORD_FEATURE_CONTRACT } from './extractorConfig';

export interface NormalizedLandmarkLike {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
  presence?: number;
}

export interface HandednessCategoryLike {
  categoryName?: string;
  category_name?: string;
  score: number;
}

export interface HandLandmarkerResultLike {
  landmarks?: ReadonlyArray<ReadonlyArray<NormalizedLandmarkLike>>;
  handedness?: ReadonlyArray<ReadonlyArray<HandednessCategoryLike>>;
}

export interface PoseLandmarkerResultLike {
  landmarks?: ReadonlyArray<ReadonlyArray<NormalizedLandmarkLike>>;
}

export interface MappedXy49Frame {
  landmarks: Float32Array;
  mask: Uint8Array;
}

/**
 * Map MediaPipe hand + pose results onto the pinned bisindo.xy49.v1 layout:
 * indices 0..20 = Left hand, 21..41 = Right hand, 42..48 = pose [0,11,12,13,14,15,16].
 */
export function mapMediaPipeResultsToXy49(
  handResult: HandLandmarkerResultLike | null | undefined,
  poseResult: PoseLandmarkerResultLike | null | undefined,
): MappedXy49Frame {
  const {
    pointCount,
    handLandmarkCount,
    poseOffset,
    poseIndices,
    poseVisibilityThreshold,
  } = WORD_FEATURE_CONTRACT;

  const landmarks = new Float32Array(pointCount * 2);
  const mask = new Uint8Array(pointCount);

  const handLandmarks = handResult?.landmarks ?? [];
  const handedness = handResult?.handedness ?? [];
  const bestScores: [number, number] = [-1, -1];
  const pairCount = Math.min(handLandmarks.length, handedness.length);

  for (let i = 0; i < pairCount; i += 1) {
    const points = handLandmarks[i];
    const categories = handedness[i];
    if (!categories?.length || points.length !== handLandmarkCount) {
      continue;
    }

    const category = categories[0];
    const label = category.categoryName ?? category.category_name;
    if (label !== 'Left' && label !== 'Right') {
      continue;
    }
    if (typeof category.score !== 'number' || !Number.isFinite(category.score)) {
      continue;
    }

    const slot = label === 'Left' ? 0 : 1;
    if (category.score <= bestScores[slot]) {
      continue;
    }

    let validPoints = true;
    for (let p = 0; p < handLandmarkCount; p += 1) {
      const point = points[p];
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        validPoints = false;
        break;
      }
    }
    if (!validPoints) {
      continue;
    }

    bestScores[slot] = category.score;
    const baseIndex = slot * handLandmarkCount;
    for (let p = 0; p < handLandmarkCount; p += 1) {
      const point = points[p];
      const outIndex = baseIndex + p;
      landmarks[outIndex * 2] = point.x;
      landmarks[outIndex * 2 + 1] = point.y;
      mask[outIndex] = 1;
    }
  }

  const primaryPose = poseResult?.landmarks?.[0];
  if (primaryPose) {
    for (let offset = 0; offset < poseIndices.length; offset += 1) {
      const point = primaryPose[poseIndices[offset]];
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        continue;
      }
      const visibility = typeof point.visibility === 'number' ? point.visibility : 0;
      const presence = typeof point.presence === 'number' ? point.presence : 1;
      if (visibility >= poseVisibilityThreshold && presence >= poseVisibilityThreshold) {
        const outIndex = poseOffset + offset;
        landmarks[outIndex * 2] = point.x;
        landmarks[outIndex * 2 + 1] = point.y;
        mask[outIndex] = 1;
      }
    }
  }

  return { landmarks, mask };
}

export function formatXy49Landmarks(landmarks: Float32Array): [number, number][] {
  if (landmarks.length !== WORD_FEATURE_CONTRACT.pointCount * 2) {
    throw new Error(`Expected ${WORD_FEATURE_CONTRACT.pointCount * 2} landmark floats, got ${landmarks.length}`);
  }
  const rows: [number, number][] = new Array(WORD_FEATURE_CONTRACT.pointCount);
  for (let i = 0; i < WORD_FEATURE_CONTRACT.pointCount; i += 1) {
    rows[i] = [landmarks[i * 2], landmarks[i * 2 + 1]];
  }
  return rows;
}

export function formatXy49Mask(mask: Uint8Array): (0 | 1)[] {
  if (mask.length !== WORD_FEATURE_CONTRACT.pointCount) {
    throw new Error(`Expected ${WORD_FEATURE_CONTRACT.pointCount} mask entries, got ${mask.length}`);
  }
  const row: (0 | 1)[] = new Array(WORD_FEATURE_CONTRACT.pointCount);
  for (let i = 0; i < WORD_FEATURE_CONTRACT.pointCount; i += 1) {
    row[i] = mask[i] ? 1 : 0;
  }
  return row;
}
