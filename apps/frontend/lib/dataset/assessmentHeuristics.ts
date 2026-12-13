import {
  ASSESSMENT_ANALYZER_VERSION,
  ASSESSMENT_SCHEMA_VERSION,
  MAX_ASSESSMENT_BYTES,
  type AssessmentDelegate,
  type BackgroundBucket,
  type ClientAssessmentPayload,
  type ClientFallbackReason,
  type ClipDeviceContext,
  type DistanceBucket,
  type LightingBucket,
  type OrientationBucket,
  type QualityTier,
} from "./assessmentTypes";

export interface PoseLandmarkPoint {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface HandLandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

export interface FramePixelStats {
  p95Luma: number;
  isBlankDark: boolean;
  subjectLuma: number | null;
  bgLuma: number | null;
  bgSubjectDiff: number | null;
  lrAsymmetry: number | null;
  clippedDarkPct: number | null;
  clippedBrightPct: number | null;
  edgeDensity: number | null;
  fgBgContrast: number | null;
}

export interface FrameObservation {
  hasHand: boolean;
  hasShoulders: boolean;
  hasFace: boolean;
  handNearEdge: boolean;
  shoulderWidthRatio: number | null;
  yawDeg: number | null;
  rollDeg: number | null;
  pixels: FramePixelStats;
}

const POSE_NOSE = 0;
const POSE_LEFT_EYE = 2;
const POSE_RIGHT_EYE = 5;
const POSE_LEFT_SHOULDER = 11;
const POSE_RIGHT_SHOULDER = 12;
const POSE_VISIBILITY_THRESHOLD = 0.5;
const MIN_HAND_LANDMARKS = 10;
const EDGE_MARGIN = 0.03;
const FACE_MARGIN = 0.04;
const BLANK_DARK_P95_THRESHOLD = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function median(values: ReadonlyArray<number>): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isPosePointVisible(point: PoseLandmarkPoint | undefined): point is PoseLandmarkPoint {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  if (typeof point.visibility === "number" && point.visibility < POSE_VISIBILITY_THRESHOLD) return false;
  return true;
}

/**
 * Compute body yaw in degrees using L - R vector convention.
 * Verified on unmirrored front-facing video (MediaPipe Pose):
 * - Anatomical Left shoulder (11) sits on viewer's right (L.x > R.x)
 * - World -z points toward the camera, +z away from camera
 * - Front-facing -> ~0 deg; signer turned to their left (L.z > R.z) -> positive deg;
 *   signer turned to their right (L.z < R.z) -> negative deg.
 */
export function computeYawDeg(
  worldLandmarks: ReadonlyArray<PoseLandmarkPoint> | null | undefined,
  imageLandmarks: ReadonlyArray<PoseLandmarkPoint> | null | undefined,
): number | null {
  if (worldLandmarks && worldLandmarks.length > POSE_RIGHT_SHOULDER) {
    const left = worldLandmarks[POSE_LEFT_SHOULDER];
    const right = worldLandmarks[POSE_RIGHT_SHOULDER];
    if (
      left &&
      right &&
      Number.isFinite(left.x) &&
      Number.isFinite(right.x) &&
      typeof left.z === "number" &&
      typeof right.z === "number" &&
      Number.isFinite(left.z) &&
      Number.isFinite(right.z)
    ) {
      const dx = left.x - right.x;
      const dz = left.z - right.z;
      if (Math.hypot(dx, dz) > 0.05) {
        return clamp((Math.atan2(dz, dx) * 180) / Math.PI, -180, 180);
      }
    }
  }

  if (imageLandmarks && imageLandmarks.length > POSE_RIGHT_SHOULDER) {
    const nose = imageLandmarks[POSE_NOSE];
    const left = imageLandmarks[POSE_LEFT_SHOULDER];
    const right = imageLandmarks[POSE_RIGHT_SHOULDER];
    if (isPosePointVisible(nose) && isPosePointVisible(left) && isPosePointVisible(right)) {
      const dx = left.x - right.x;
      if (dx > 0.03) {
        const midX = (left.x + right.x) / 2;
        const normalizedOffset = (nose.x - midX) / dx;
        return clamp(normalizedOffset * 70, -75, 75);
      }
    }
  }
  return null;
}

/**
 * Compute relative shoulder roll in degrees using L - R vector in pixel space.
 * Level unmirrored front-facing shoulders (L.x > R.x, L.y == R.y) produce 0 deg.
 */
export function computeRollDeg(
  left: PoseLandmarkPoint,
  right: PoseLandmarkPoint,
  width: number,
  height: number,
): number | null {
  if (!(width > 0 && height > 0)) return null;
  const dxPx = (left.x - right.x) * width;
  const dyPx = (left.y - right.y) * height;
  if (Math.hypot(dxPx, dyPx) < 1) return null;
  return clamp((Math.atan2(dyPx, dxPx) * 180) / Math.PI, -180, 180);
}

/**
 * Compute yaw-compensated shoulder width ratio normalized by the frame's short side
 * min(W, H), so mobile portrait (720x1280) and desktop landscape (1280x720) scale consistently.
 */
export function computeShoulderWidthRatio(
  left: PoseLandmarkPoint,
  right: PoseLandmarkPoint,
  width: number,
  height: number,
  yawDeg: number | null,
): number | null {
  const shortSide = Math.min(width, height);
  if (!(shortSide > 0)) return null;
  const dxPx = (left.x - right.x) * width;
  const dyPx = (left.y - right.y) * height;
  const distPx = Math.hypot(dxPx, dyPx);
  if (distPx < 1) return null;
  const cosYaw = yawDeg === null ? 1 : Math.max(0.55, Math.cos((yawDeg * Math.PI) / 180));
  return clamp(distPx / (shortSide * cosYaw), 0, 5);
}

export function classifyDistance(ratio: number | null): DistanceBucket | null {
  if (ratio === null || !Number.isFinite(ratio)) return null;
  if (ratio < 0.30) return "far";
  if (ratio >= 0.65) return "close";
  return "medium";
}

export function classifyOrientation(yawDeg: number | null): OrientationBucket | null {
  if (yawDeg === null || !Number.isFinite(yawDeg)) return null;
  const absYaw = Math.abs(yawDeg);
  if (absYaw < 12) return "front";
  if (yawDeg > 0) return absYaw <= 30 ? "slight_left" : "turned_left";
  return absYaw <= 30 ? "slight_right" : "turned_right";
}

export function classifyLighting(
  subjectLuma: number | null,
  bgSubjectDiff: number | null,
  lrAsymmetry: number | null,
  clippedDarkPct: number | null,
  clippedBrightPct: number | null,
): LightingBucket | null {
  if (subjectLuma === null || !Number.isFinite(subjectLuma)) return null;
  if (bgSubjectDiff !== null && bgSubjectDiff >= 45 && subjectLuma < 115) return "backlit";
  if (subjectLuma < 65 || (clippedDarkPct !== null && clippedDarkPct >= 0.35)) return "low_light";
  if (subjectLuma > 215 || (clippedBrightPct !== null && clippedBrightPct >= 0.20)) {
    return "bright_overexposed";
  }
  if (lrAsymmetry !== null && lrAsymmetry >= 35) return "uneven_side_lit";
  return "normal";
}

export function classifyBackground(edgeDensity: number | null): BackgroundBucket | null {
  if (edgeDensity === null || !Number.isFinite(edgeDensity)) return null;
  if (edgeDensity < 0.08) return "plain";
  if (edgeDensity >= 0.18) return "cluttered";
  return "moderate";
}

export function analyzeFramePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  poseLandmarks: ReadonlyArray<PoseLandmarkPoint> | null | undefined,
  handLandmarks: ReadonlyArray<ReadonlyArray<HandLandmarkPoint>> | null | undefined,
): FramePixelStats {
  const pixelCount = width * height;
  if (pixelCount <= 0 || rgba.length < pixelCount * 4) {
    return {
      p95Luma: 0,
      isBlankDark: true,
      subjectLuma: null,
      bgLuma: null,
      bgSubjectDiff: null,
      lrAsymmetry: null,
      clippedDarkPct: null,
      clippedBrightPct: null,
      edgeDensity: null,
      fgBgContrast: null,
    };
  }

  const luma = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);
  for (let i = 0; i < pixelCount; i += 1) {
    const base = i * 4;
    const y = Math.round(0.2126 * rgba[base] + 0.7152 * rgba[base + 1] + 0.0722 * rgba[base + 2]);
    const yc = y < 0 ? 0 : y > 255 ? 255 : y;
    luma[i] = yc;
    hist[yc] += 1;
  }

  const targetP95 = Math.ceil(pixelCount * 0.95);
  let cumulative = 0;
  let p95Luma = 0;
  for (let bin = 0; bin < 256; bin += 1) {
    cumulative += hist[bin];
    if (cumulative >= targetP95) {
      p95Luma = bin;
      break;
    }
  }
  const isBlankDark = p95Luma < BLANK_DARK_P95_THRESHOLD;

  const leftSh = poseLandmarks?.[POSE_LEFT_SHOULDER];
  const rightSh = poseLandmarks?.[POSE_RIGHT_SHOULDER];
  const nose = poseLandmarks?.[POSE_NOSE];
  if (!isPosePointVisible(leftSh) || !isPosePointVisible(rightSh)) {
    return {
      p95Luma,
      isBlankDark,
      subjectLuma: null,
      bgLuma: null,
      bgSubjectDiff: null,
      lrAsymmetry: null,
      clippedDarkPct: null,
      clippedBrightPct: null,
      edgeDensity: null,
      fgBgContrast: null,
    };
  }

  const shMinX = Math.min(leftSh.x, rightSh.x);
  const shMaxX = Math.max(leftSh.x, rightSh.x);
  const shMidX = (leftSh.x + rightSh.x) / 2;
  const shMidY = (leftSh.y + rightSh.y) / 2;
  const shSpanX = Math.max(0.08, shMaxX - shMinX);
  const headTopY = isPosePointVisible(nose)
    ? Math.max(0, nose.y - Math.max(0.08, (shMidY - nose.y) * 0.9))
    : Math.max(0, shMidY - shSpanX * 0.9);
  const torsoBottomY = Math.min(1, shMidY + shSpanX * 0.85);

  const subjX0 = clamp(Math.floor((shMinX - shSpanX * 0.15) * width), 0, width - 1);
  const subjX1 = clamp(Math.ceil((shMaxX + shSpanX * 0.15) * width), subjX0 + 1, width);
  const subjY0 = clamp(Math.floor(headTopY * height), 0, height - 1);
  const subjY1 = clamp(Math.ceil(torsoBottomY * height), subjY0 + 1, height);
  const splitX = clamp(Math.round(shMidX * width), subjX0, subjX1);

  let subjSum = 0;
  let subjCount = 0;
  let leftSum = 0;
  let leftCount = 0;
  let rightSum = 0;
  let rightCount = 0;
  let darkCount = 0;
  let brightCount = 0;

  for (let y = subjY0; y < subjY1; y += 1) {
    const rowOffset = y * width;
    for (let x = subjX0; x < subjX1; x += 1) {
      const val = luma[rowOffset + x];
      subjSum += val;
      subjCount += 1;
      if (val < 15) darkCount += 1;
      if (val > 245) brightCount += 1;
      if (x < splitX) {
        leftSum += val;
        leftCount += 1;
      } else {
        rightSum += val;
        rightCount += 1;
      }
    }
  }

  // Dilated foreground bounding box (upper body + any detected hands)
  let fgMinX = Math.max(0, shMinX - shSpanX * 0.35);
  let fgMaxX = Math.min(1, shMaxX + shSpanX * 0.35);
  let fgMinY = Math.max(0, headTopY - 0.05);
  let fgMaxY = Math.min(1, torsoBottomY + 0.2);

  if (handLandmarks) {
    for (const hand of handLandmarks) {
      for (const pt of hand) {
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        fgMinX = Math.min(fgMinX, Math.max(0, pt.x - 0.05));
        fgMaxX = Math.max(fgMaxX, Math.min(1, pt.x + 0.05));
        fgMinY = Math.min(fgMinY, Math.max(0, pt.y - 0.05));
        fgMaxY = Math.max(fgMaxY, Math.min(1, pt.y + 0.05));
      }
    }
  }

  const fgX0 = Math.floor(fgMinX * width);
  const fgX1 = Math.ceil(fgMaxX * width);
  const fgY0 = Math.floor(fgMinY * height);
  const fgY1 = Math.ceil(fgMaxY * height);

  let bgSum = 0;
  let bgCount = 0;
  let edgeStrong = 0;
  let edgeTotal = 0;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      const insideFg = x >= fgX0 && x < fgX1 && y >= fgY0 && y < fgY1;
      if (insideFg) continue;
      bgSum += luma[rowOffset + x];
      bgCount += 1;
      if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        const up = rowOffset - width;
        const dn = rowOffset + width;
        const gx =
          -luma[up + x - 1] +
          luma[up + x + 1] -
          2 * luma[rowOffset + x - 1] +
          2 * luma[rowOffset + x + 1] -
          luma[dn + x - 1] +
          luma[dn + x + 1];
        const gy =
          -luma[up + x - 1] -
          2 * luma[up + x] -
          luma[up + x + 1] +
          luma[dn + x - 1] +
          2 * luma[dn + x] +
          luma[dn + x + 1];
        if (Math.abs(gx) + Math.abs(gy) >= 70) {
          edgeStrong += 1;
        }
        edgeTotal += 1;
      }
    }
  }

  const subjectLuma = subjCount > 0 ? subjSum / subjCount : null;
  const bgLuma = bgCount >= 32 ? bgSum / bgCount : null;
  const lrAsymmetry =
    leftCount >= 16 && rightCount >= 16
      ? Math.abs(leftSum / leftCount - rightSum / rightCount)
      : null;

  return {
    p95Luma,
    isBlankDark,
    subjectLuma,
    bgLuma,
    bgSubjectDiff: subjectLuma !== null && bgLuma !== null ? bgLuma - subjectLuma : null,
    lrAsymmetry,
    clippedDarkPct: subjCount > 0 ? darkCount / subjCount : null,
    clippedBrightPct: subjCount > 0 ? brightCount / subjCount : null,
    edgeDensity: edgeTotal >= 32 ? edgeStrong / edgeTotal : null,
    fgBgContrast:
      subjectLuma !== null && bgLuma !== null ? Math.abs(subjectLuma - bgLuma) / 255 : null,
  };
}

export function evaluateFrameObservation(
  poseLandmarks: ReadonlyArray<PoseLandmarkPoint> | null | undefined,
  worldLandmarks: ReadonlyArray<PoseLandmarkPoint> | null | undefined,
  handLandmarks: ReadonlyArray<ReadonlyArray<HandLandmarkPoint>> | null | undefined,
  pixels: FramePixelStats,
  width: number,
  height: number,
): FrameObservation {
  const leftSh = poseLandmarks?.[POSE_LEFT_SHOULDER];
  const rightSh = poseLandmarks?.[POSE_RIGHT_SHOULDER];
  const hasShoulders = isPosePointVisible(leftSh) && isPosePointVisible(rightSh);

  const nose = poseLandmarks?.[POSE_NOSE];
  const leftEye = poseLandmarks?.[POSE_LEFT_EYE];
  const rightEye = poseLandmarks?.[POSE_RIGHT_EYE];
  const hasFace =
    isPosePointVisible(nose) &&
    isPosePointVisible(leftEye) &&
    isPosePointVisible(rightEye) &&
    nose.x >= FACE_MARGIN &&
    nose.x <= 1 - FACE_MARGIN &&
    nose.y >= FACE_MARGIN &&
    nose.y <= 1 - FACE_MARGIN;

  let hasHand = false;
  let handNearEdge = false;
  if (handLandmarks && handLandmarks.length > 0) {
    for (const hand of handLandmarks) {
      let validPts = 0;
      let edgePts = 0;
      for (const pt of hand) {
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        validPts += 1;
        if (
          pt.x <= EDGE_MARGIN ||
          pt.x >= 1 - EDGE_MARGIN ||
          pt.y <= EDGE_MARGIN ||
          pt.y >= 1 - EDGE_MARGIN
        ) {
          edgePts += 1;
        }
      }
      if (validPts >= MIN_HAND_LANDMARKS) {
        hasHand = true;
        if (edgePts >= 3) handNearEdge = true;
      }
    }
  }

  const yawDeg = hasShoulders ? computeYawDeg(worldLandmarks, poseLandmarks) : null;
  const rollDeg = hasShoulders ? computeRollDeg(leftSh!, rightSh!, width, height) : null;
  const shoulderWidthRatio = hasShoulders
    ? computeShoulderWidthRatio(leftSh!, rightSh!, width, height, yawDeg)
    : null;

  return {
    hasHand,
    hasShoulders,
    hasFace,
    handNearEdge,
    shoulderWidthRatio,
    yawDeg,
    rollDeg,
    pixels,
  };
}

export function buildUnavailableAssessment(
  reason: ClientFallbackReason,
  device: ClipDeviceContext,
  delegate: AssessmentDelegate = "none",
): ClientAssessmentPayload {
  return {
    schema_version: ASSESSMENT_SCHEMA_VERSION,
    analyzer_version: ASSESSMENT_ANALYZER_VERSION,
    status: "unavailable",
    fallback_reason: reason,
    frames_analyzed: 0,
    delegate,
    distance: null,
    lighting: null,
    orientation: null,
    background: null,
    visibility: null,
    device: {
      category: device.category,
      facing_mode: device.facingMode,
    },
    quality: null,
  };
}

export function enforceAssessmentByteBudget(
  payload: ClientAssessmentPayload,
): ClientAssessmentPayload {
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  if (encoded.byteLength <= MAX_ASSESSMENT_BYTES) {
    return payload;
  }
  const trimmedFlags = payload.quality
    ? { ...payload.quality, flags: payload.quality.flags.slice(0, 4) }
    : null;
  const trimmed: ClientAssessmentPayload = {
    ...payload,
    quality: trimmedFlags,
  };
  if (new TextEncoder().encode(JSON.stringify(trimmed)).byteLength <= MAX_ASSESSMENT_BYTES) {
    return trimmed;
  }
  return buildUnavailableAssessment(
    payload.fallback_reason ?? "worker_error",
    {
      category: payload.device?.category ?? "desktop",
      facingMode: payload.device?.facing_mode ?? "unknown",
    },
    payload.delegate ?? "none",
  );
}

export function aggregateClipAssessment(
  observations: ReadonlyArray<FrameObservation>,
  device: ClipDeviceContext,
  delegate: "GPU" | "CPU",
): { assessment: ClientAssessmentPayload; isBlankDark: boolean } {
  const n = observations.length;
  if (n === 0) {
    return {
      assessment: buildUnavailableAssessment("no_pose_detected", device, delegate),
      isBlankDark: false,
    };
  }

  const isBlankDark = observations.every((obs) => obs.pixels.isBlankDark);
  const handCount = observations.filter((obs) => obs.hasHand).length;
  const shoulderCount = observations.filter((obs) => obs.hasShoulders).length;
  const faceCount = observations.filter((obs) => obs.hasFace).length;
  const edgeClipCount = observations.filter((obs) => obs.handNearEdge).length;

  const handRatio = round(handCount / n, 3);
  const shoulderRatio = round(shoulderCount / n, 3);
  const faceRatio = round(faceCount / n, 3);
  const edgeClippingRatio = round(edgeClipCount / n, 3);

  const distanceRatios = observations
    .map((o) => o.shoulderWidthRatio)
    .filter((v): v is number => v !== null);
  const yawValues = observations
    .map((o) => o.yawDeg)
    .filter((v): v is number => v !== null);
  const rollValues = observations
    .map((o) => o.rollDeg)
    .filter((v): v is number => v !== null);

  const subjectLumas = observations
    .map((o) => o.pixels.subjectLuma)
    .filter((v): v is number => v !== null);
  const bgDiffs = observations
    .map((o) => o.pixels.bgSubjectDiff)
    .filter((v): v is number => v !== null);
  const lrAsyms = observations
    .map((o) => o.pixels.lrAsymmetry)
    .filter((v): v is number => v !== null);
  const darkPcts = observations
    .map((o) => o.pixels.clippedDarkPct)
    .filter((v): v is number => v !== null);
  const brightPcts = observations
    .map((o) => o.pixels.clippedBrightPct)
    .filter((v): v is number => v !== null);
  const edgeDensities = observations
    .map((o) => o.pixels.edgeDensity)
    .filter((v): v is number => v !== null);
  const fgBgContrasts = observations
    .map((o) => o.pixels.fgBgContrast)
    .filter((v): v is number => v !== null);

  const medRatio = median(distanceRatios);
  const medYaw = median(yawValues);
  const medRoll = median(rollValues);
  const medSubjLuma = median(subjectLumas);
  const medBgDiff = median(bgDiffs);
  const medLrAsym = median(lrAsyms);
  const medDarkPct = median(darkPcts);
  const medBrightPct = median(brightPcts);
  const medEdgeDensity = median(edgeDensities);
  const medFgBgContrast = median(fgBgContrasts);

  const distanceBucket = classifyDistance(medRatio);
  const orientationBucket = classifyOrientation(medYaw);
  const lightingBucket = classifyLighting(
    medSubjLuma,
    medBgDiff,
    medLrAsym,
    medDarkPct,
    medBrightPct,
  );
  const backgroundBucket = classifyBackground(medEdgeDensity);

  const flags: string[] = [];
  if (isBlankDark) flags.push("blank_dark_frame");
  if (handRatio < 0.35) flags.push("low_hand_visibility");
  if (shoulderRatio < 0.65) flags.push("shoulders_missing");
  if (edgeClippingRatio > 0.45) flags.push("hands_near_edge");

  const hasPose = shoulderCount > 0;
  const needsReview =
    isBlankDark || handRatio < 0.35 || shoulderRatio < 0.65 || edgeClippingRatio > 0.45;
  const isChallengingEnvironment =
    (lightingBucket !== null && lightingBucket !== "normal") ||
    backgroundBucket === "cluttered" ||
    distanceBucket === "far" ||
    (orientationBucket !== null && orientationBucket !== "front");

  let tier: QualityTier;
  if (needsReview) {
    tier = "needs_review";
  } else if (isChallengingEnvironment) {
    tier = "challenging_usable";
    if (lightingBucket && lightingBucket !== "normal") {
      flags.push(`${lightingBucket}_usable`);
    }
    if (backgroundBucket === "cluttered") {
      flags.push("cluttered_bg_usable");
    }
  } else if (handRatio >= 0.85 && shoulderRatio >= 0.90 && edgeClippingRatio <= 0.10) {
    tier = "high";
  } else {
    tier = "acceptable";
  }

  const status = hasPose ? "measured" : "partial";
  const payload: ClientAssessmentPayload = {
    schema_version: ASSESSMENT_SCHEMA_VERSION,
    analyzer_version: ASSESSMENT_ANALYZER_VERSION,
    status,
    fallback_reason: hasPose ? null : "no_pose_detected",
    frames_analyzed: n,
    delegate,
    distance:
      distanceBucket !== null || medRatio !== null
        ? {
            bucket: distanceBucket,
            shoulder_width_ratio: medRatio === null ? null : round(medRatio, 3),
          }
        : null,
    lighting:
      lightingBucket !== null || medSubjLuma !== null
        ? {
            bucket: lightingBucket,
            subject_luma: medSubjLuma === null ? null : round(medSubjLuma, 1),
            bg_subject_diff: medBgDiff === null ? null : round(medBgDiff, 1),
            lr_asymmetry: medLrAsym === null ? null : round(medLrAsym, 1),
            clipped_dark_pct: medDarkPct === null ? null : round(medDarkPct, 3),
            clipped_bright_pct: medBrightPct === null ? null : round(medBrightPct, 3),
          }
        : null,
    orientation:
      orientationBucket !== null || medYaw !== null || medRoll !== null
        ? {
            bucket: orientationBucket,
            yaw_deg_est: medYaw === null ? null : round(medYaw, 1),
            relative_roll_deg: medRoll === null ? null : round(medRoll, 1),
          }
        : null,
    background:
      backgroundBucket !== null || medEdgeDensity !== null
        ? {
            bucket: backgroundBucket,
            edge_density: medEdgeDensity === null ? null : round(medEdgeDensity, 3),
            fg_bg_contrast: medFgBgContrast === null ? null : round(medFgBgContrast, 3),
          }
        : null,
    visibility: {
      hand_ratio: handRatio,
      shoulder_ratio: shoulderRatio,
      face_ratio: faceRatio,
      edge_clipping_ratio: edgeClippingRatio,
    },
    device: {
      category: device.category,
      facing_mode: device.facingMode,
    },
    quality: {
      tier,
      flags: flags.slice(0, 12),
    },
  };

  return {
    assessment: enforceAssessmentByteBudget(payload),
    isBlankDark,
  };
}
