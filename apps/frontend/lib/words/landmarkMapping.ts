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

const POSE_LEFT_WRIST_OUT_INDEX = 47;
const POSE_RIGHT_WRIST_OUT_INDEX = 48;
const POSE_WRIST_MIN_SEPARATION = 0.08;
const POSE_WRIST_MATCH_MAX_DIST = 0.12;
const POSE_WRIST_SINGLE_MATCH_DIST = 0.07;

function disambiguateHandSlot(
  reportedSlot: 0 | 1,
  wristX: number,
  wristY: number,
  landmarks: Float32Array,
  mask: Uint8Array,
  detectedHandCount: number,
): 0 | 1 {
  const hasLeft = mask[POSE_LEFT_WRIST_OUT_INDEX] === 1;
  const hasRight = mask[POSE_RIGHT_WRIST_OUT_INDEX] === 1;
  if (hasLeft && hasRight) {
    const lx = landmarks[POSE_LEFT_WRIST_OUT_INDEX * 2];
    const ly = landmarks[POSE_LEFT_WRIST_OUT_INDEX * 2 + 1];
    const rx = landmarks[POSE_RIGHT_WRIST_OUT_INDEX * 2];
    const ry = landmarks[POSE_RIGHT_WRIST_OUT_INDEX * 2 + 1];
    const wristSep = Math.hypot(lx - rx, ly - ry);
    if (wristSep < POSE_WRIST_MIN_SEPARATION) {
      return reportedSlot;
    }
    const dLeft = Math.hypot(wristX - lx, wristY - ly);
    const dRight = Math.hypot(wristX - rx, wristY - ry);
    if (reportedSlot === 0 && dRight < POSE_WRIST_MATCH_MAX_DIST && dRight * 2 < dLeft) {
      return 1;
    }
    if (reportedSlot === 1 && dLeft < POSE_WRIST_MATCH_MAX_DIST && dLeft * 2 < dRight) {
      return 0;
    }
    return reportedSlot;
  }
  if (detectedHandCount === 1) {
    if (reportedSlot === 0 && hasRight && !hasLeft) {
      const rx = landmarks[POSE_RIGHT_WRIST_OUT_INDEX * 2];
      const ry = landmarks[POSE_RIGHT_WRIST_OUT_INDEX * 2 + 1];
      if (Math.hypot(wristX - rx, wristY - ry) < POSE_WRIST_SINGLE_MATCH_DIST) {
        return 1;
      }
    } else if (reportedSlot === 1 && hasLeft && !hasRight) {
      const lx = landmarks[POSE_LEFT_WRIST_OUT_INDEX * 2];
      const ly = landmarks[POSE_LEFT_WRIST_OUT_INDEX * 2 + 1];
      if (Math.hypot(wristX - lx, wristY - ly) < POSE_WRIST_SINGLE_MATCH_DIST) {
        return 0;
      }
    }
  }
  return reportedSlot;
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

  const handLandmarks = handResult?.landmarks ?? [];
  const handedness = handResult?.handedness ?? [];
  const pairCount = Math.min(handLandmarks.length, handedness.length);
  const validHands: Array<{
    points: ReadonlyArray<NormalizedLandmarkLike>;
    reportedSlot: 0 | 1;
    score: number;
  }> = [];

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

    validHands.push({
      points,
      reportedSlot: label === 'Left' ? 0 : 1,
      score: category.score,
    });
  }

  const bestScores: [number, number] = [-1, -1];
  for (const candidate of validHands) {
    const slot = disambiguateHandSlot(
      candidate.reportedSlot,
      candidate.points[0].x,
      candidate.points[0].y,
      landmarks,
      mask,
      validHands.length,
    );
    if (candidate.score <= bestScores[slot]) {
      continue;
    }
    bestScores[slot] = candidate.score;
    const baseIndex = slot * handLandmarkCount;
    for (let p = 0; p < handLandmarkCount; p += 1) {
      const point = candidate.points[p];
      const outIndex = baseIndex + p;
      landmarks[outIndex * 2] = point.x;
      landmarks[outIndex * 2 + 1] = point.y;
      mask[outIndex] = 1;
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
