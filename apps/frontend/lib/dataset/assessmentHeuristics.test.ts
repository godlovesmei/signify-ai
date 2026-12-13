import { describe, expect, it } from "vitest";
import {
  aggregateClipAssessment,
  analyzeFramePixels,
  buildUnavailableAssessment,
  classifyBackground,
  classifyDistance,
  classifyLighting,
  classifyOrientation,
  computeRollDeg,
  computeShoulderWidthRatio,
  computeYawDeg,
  evaluateFrameObservation,
  type HandLandmarkPoint,
  type PoseLandmarkPoint,
} from "./assessmentHeuristics";
import { MAX_ASSESSMENT_BYTES } from "./assessmentTypes";

function makeUnmirroredPose(overrides?: {
  leftSh?: Partial<PoseLandmarkPoint>;
  rightSh?: Partial<PoseLandmarkPoint>;
  nose?: Partial<PoseLandmarkPoint>;
  leftEye?: Partial<PoseLandmarkPoint>;
  rightEye?: Partial<PoseLandmarkPoint>;
}): PoseLandmarkPoint[] {
  const pts: PoseLandmarkPoint[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.99,
  }));
  // Unmirrored front-facing: anatomical Left (11) is on viewer's right (x > 0.5), Right (12) on viewer's left (x < 0.5)
  pts[0] = { x: 0.5, y: 0.26, z: -0.3, visibility: 0.99, ...overrides?.nose };
  pts[2] = { x: 0.54, y: 0.22, z: -0.25, visibility: 0.99, ...overrides?.leftEye };
  pts[5] = { x: 0.46, y: 0.22, z: -0.25, visibility: 0.99, ...overrides?.rightEye };
  pts[11] = { x: 0.64, y: 0.48, z: -0.14, visibility: 0.99, ...overrides?.leftSh };
  pts[12] = { x: 0.36, y: 0.48, z: -0.14, visibility: 0.99, ...overrides?.rightSh };
  return pts;
}

function makeWorldPose(dx: number, dz: number): PoseLandmarkPoint[] {
  const pts: PoseLandmarkPoint[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
  // Verified MediaPipe Pose worldLandmarks: L.x > 0, R.x < 0, -z toward camera
  pts[11] = { x: dx / 2, y: -0.45, z: -0.14 + dz / 2 };
  pts[12] = { x: -dx / 2, y: -0.45, z: -0.14 - dz / 2 };
  return pts;
}

function makeHand(cx = 0.55, cy = 0.6): HandLandmarkPoint[] {
  return Array.from({ length: 21 }, (_, idx) => ({
    x: cx + (idx % 5) * 0.008,
    y: cy + Math.floor(idx / 5) * 0.008,
    z: 0,
  }));
}

function makeRgbaImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number],
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

describe("assessmentHeuristics", () => {
  it("computes ~0 deg yaw and roll on unmirrored front-facing coordinates (L.x > R.x)", () => {
    const pose = makeUnmirroredPose();
    const world = makeWorldPose(0.32, 0.0);
    const yaw = computeYawDeg(world, pose);
    const roll = computeRollDeg(pose[11], pose[12], 1280, 720);

    expect(yaw).toBeCloseTo(0, 1);
    expect(roll).toBeCloseTo(0, 1);
    expect(classifyOrientation(yaw)).toBe("front");
  });

  it("distinguishes left and right yaw turns in worldLandmarks and 2D fallback", () => {
    const pose = makeUnmirroredPose();
    // Signer turns to their left -> L shoulder moves away (+z) -> L.z - R.z > 0 -> positive yaw
    const slightLeftWorld = makeWorldPose(0.30, 0.11); // atan2(0.11, 0.30) ≈ +20.1 deg
    const turnedRightWorld = makeWorldPose(0.24, -0.20); // atan2(-0.20, 0.24) ≈ -39.8 deg

    expect(computeYawDeg(slightLeftWorld, pose)).toBeGreaterThan(15);
    expect(classifyOrientation(computeYawDeg(slightLeftWorld, pose))).toBe("slight_left");
    expect(computeYawDeg(turnedRightWorld, pose)).toBeLessThan(-30);
    expect(classifyOrientation(computeYawDeg(turnedRightWorld, pose))).toBe("turned_right");

    // 2D fallback when worldLandmarks absent (nose shifted toward L shoulder on viewer's right)
    const poseLeft2d = makeUnmirroredPose({ nose: { x: 0.58 } });
    expect(computeYawDeg(null, poseLeft2d)).toBeGreaterThan(12);
    expect(classifyOrientation(computeYawDeg(null, poseLeft2d))).toBe("slight_left");
  });

  it("scales shoulder_width_ratio by short side min(W, H) consistently across landscape and portrait", () => {
    // 324 px shoulders on 1280x720 landscape (shortSide = 720) -> ratio 0.45 (medium)
    const landscapePose = makeUnmirroredPose({
      leftSh: { x: 0.5 + 162 / 1280 },
      rightSh: { x: 0.5 - 162 / 1280 },
    });
    const ratioLandscape = computeShoulderWidthRatio(landscapePose[11], landscapePose[12], 1280, 720, 0);
    expect(ratioLandscape).toBeCloseTo(0.45, 2);
    expect(classifyDistance(ratioLandscape)).toBe("medium");

    // 324 px shoulders on 720x1280 portrait (shortSide = 720) -> identical ratio 0.45 (medium)
    const portraitPose = makeUnmirroredPose({
      leftSh: { x: 0.5 + 162 / 720 },
      rightSh: { x: 0.5 - 162 / 720 },
    });
    const ratioPortrait = computeShoulderWidthRatio(portraitPose[11], portraitPose[12], 720, 1280, 0);
    expect(ratioPortrait).toBeCloseTo(0.45, 2);
    expect(classifyDistance(ratioPortrait)).toBe("medium");

    // Far (< 0.30) and close (>= 0.65)
    expect(classifyDistance(0.24)).toBe("far");
    expect(classifyDistance(0.72)).toBe("close");
  });

  it("detects pose-anchored backlit, low-light, uneven, cluttered, and blank-dark frames", () => {
    const pose = makeUnmirroredPose();
    const w = 80;
    const h = 60;

    // Backlit: bright background perimeter (220), dim subject center (70)
    const backlitImg = makeRgbaImage(w, h, (x, y) => {
      const inSubject = x >= 24 && x <= 56 && y >= 6 && y <= 50;
      const v = inSubject ? 70 : 220;
      return [v, v, v];
    });
    const backlit = analyzeFramePixels(backlitImg, w, h, pose, null);
    expect(backlit.isBlankDark).toBe(false);
    expect(
      classifyLighting(
        backlit.subjectLuma,
        backlit.bgSubjectDiff,
        backlit.lrAsymmetry,
        backlit.clippedDarkPct,
        backlit.clippedBrightPct,
      ),
    ).toBe("backlit");

    // Cluttered background: high-contrast 3x3 block pattern outside foreground box (1x1 checker cancels in 3x3 Sobel)
    const clutteredImg = makeRgbaImage(w, h, (x, y) => {
      const inFg = x >= 20 && x <= 60 && y >= 5 && y <= 55;
      if (inFg) return [130, 130, 130];
      const v = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0 ? 220 : 40;
      return [v, v, v];
    });
    const cluttered = analyzeFramePixels(clutteredImg, w, h, pose, null);
    expect(classifyBackground(cluttered.edgeDensity)).toBe("cluttered");

    // Plain background
    const plainImg = makeRgbaImage(w, h, () => [140, 140, 140]);
    const plain = analyzeFramePixels(plainImg, w, h, pose, null);
    expect(classifyBackground(plain.edgeDensity)).toBe("plain");

    // Blank / covered lens (all pixels near 0)
    const darkImg = makeRgbaImage(w, h, () => [4, 4, 4]);
    const dark = analyzeFramePixels(darkImg, w, h, null, null);
    expect(dark.isBlankDark).toBe(true);
  });

  it("classifies quality tiers with hand_ratio < 0.35 soft-warning threshold and protects challenging usable clips", () => {
    const pose = makeUnmirroredPose();
    const world = makeWorldPose(0.32, 0.0);
    const device = { category: "desktop" as const, facingMode: "user" as const };

    // 1. Clip with 40% hand visibility (e.g. normal lead-in/lead-out idle) does NOT trigger needs_review
    const idleMarginObs = Array.from({ length: 10 }, (_, idx) =>
      evaluateFrameObservation(
        pose,
        world,
        idx < 4 ? [makeHand()] : [],
        {
          p95Luma: 150,
          isBlankDark: false,
          subjectLuma: 135,
          bgLuma: 140,
          bgSubjectDiff: 5,
          lrAsymmetry: 4,
          clippedDarkPct: 0,
          clippedBrightPct: 0,
          edgeDensity: 0.03,
          fgBgContrast: 0.02,
        },
        320,
        180,
      ),
    );
    const idleResult = aggregateClipAssessment(idleMarginObs, device, "GPU");
    expect(idleResult.assessment.quality?.tier).toBe("acceptable");
    expect(idleResult.assessment.visibility?.hand_ratio).toBe(0.4);
    expect(idleResult.isBlankDark).toBe(false);

    // 2. Clip with 20% hand visibility (< 0.35) triggers needs_review
    const lowHandObs = idleMarginObs.map((obs, idx) => ({ ...obs, hasHand: idx < 2 }));
    const lowHandResult = aggregateClipAssessment(lowHandObs, device, "CPU");
    expect(lowHandResult.assessment.quality?.tier).toBe("needs_review");
    expect(lowHandResult.assessment.quality?.flags).toContain("low_hand_visibility");

    // 3. Dim lighting + cluttered room with clear hands is challenging_usable (never downgraded!)
    const challengingObs = idleMarginObs.map((obs) => ({
      ...obs,
      hasHand: true,
      pixels: { ...obs.pixels, subjectLuma: 52, edgeDensity: 0.40 },
    }));
    const challengingResult = aggregateClipAssessment(challengingObs, device, "GPU");
    expect(challengingResult.assessment.lighting?.bucket).toBe("low_light");
    expect(challengingResult.assessment.background?.bucket).toBe("cluttered");
    expect(challengingResult.assessment.quality?.tier).toBe("challenging_usable");

    // Serialized compact payload strictly <= 2048 bytes
    const bytes = new TextEncoder().encode(JSON.stringify(challengingResult.assessment)).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX_ASSESSMENT_BYTES);
  });

  it("builds valid unavailable fallback payload without fabricating quality_tier", () => {
    const fallback = buildUnavailableAssessment("model_loading", {
      category: "mobile",
      facingMode: "user",
    });
    expect(fallback.status).toBe("unavailable");
    expect(fallback.fallback_reason).toBe("model_loading");
    expect(fallback.quality).toBeNull();
    expect(fallback.distance).toBeNull();
    expect(new TextEncoder().encode(JSON.stringify(fallback)).byteLength).toBeLessThanOrEqual(
      MAX_ASSESSMENT_BYTES,
    );
  });

  it("classifies background edge density using pilot-calibrated thresholds", () => {
    expect(classifyBackground(null)).toBeNull();
    expect(classifyBackground(0.05)).toBe("plain");
    expect(classifyBackground(0.14)).toBe("plain");
    expect(classifyBackground(0.15)).toBe("moderate");
    expect(classifyBackground(0.25)).toBe("moderate");
    expect(classifyBackground(0.34)).toBe("moderate");
    expect(classifyBackground(0.35)).toBe("cluttered");
    expect(classifyBackground(0.55)).toBe("cluttered");
  });
});
