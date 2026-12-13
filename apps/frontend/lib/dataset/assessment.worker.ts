import {
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
} from "@mediapipe/tasks-vision";

import {
  MEDIAPIPE_ASSET_CACHE_NAME,
  MEDIAPIPE_ASSETS,
  MEDIAPIPE_WASM_PATH,
  WORD_FEATURE_CONTRACT,
  computeAspectPreservingSize,
  detectWebGL2Support,
} from "@/lib/words/extractorConfig";
import {
  aggregateClipAssessment,
  analyzeFramePixels,
  evaluateFrameObservation,
  type FrameObservation,
} from "./assessmentHeuristics";
import type {
  AssessmentWorkerRequest,
  AssessmentWorkerResponse,
  LiveReadinessSnapshot,
} from "./assessmentTypes";

type AssetKey = keyof typeof MEDIAPIPE_ASSETS;

let handLandmarker: HandLandmarker | null = null;
let poseLandmarker: PoseLandmarker | null = null;
let activeDelegate: "GPU" | "CPU" = "CPU";
let pixelCanvas: OffscreenCanvas | null = null;
let pixelCtx: OffscreenCanvasRenderingContext2D | null = null;

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyAssetBuffer(key: AssetKey, buffer: ArrayBuffer): Promise<Uint8Array | null> {
  const expected = MEDIAPIPE_ASSETS[key];
  if (buffer.byteLength !== expected.bytes) return null;
  if (!globalThis.crypto?.subtle) return new Uint8Array(buffer);
  const hash = await sha256Hex(buffer);
  return hash === expected.sha256 ? new Uint8Array(buffer) : null;
}

async function fetchVerifiedAsset(
  key: AssetKey,
  assetBaseUrl: string | undefined,
  useCacheStorage: boolean,
): Promise<Uint8Array> {
  const expected = MEDIAPIPE_ASSETS[key];
  const url = assetBaseUrl
    ? `${assetBaseUrl.replace(/\/$/, "")}${expected.path}`
    : expected.path;

  if (useCacheStorage && "caches" in globalThis) {
    const cache = await caches.open(MEDIAPIPE_ASSET_CACHE_NAME);
    const req = new Request(url, { cache: "force-cache" });
    const cached = await cache.match(req);
    if (cached) {
      const verified = await verifyAssetBuffer(key, await cached.arrayBuffer());
      if (verified) return verified;
      await cache.delete(req);
    }
    const response = await fetch(url, { cache: "reload" });
    if (!response.ok) {
      throw new Error(`Failed to fetch ${key}: ${response.status}`);
    }
    const bytes = await response.clone().arrayBuffer();
    const verified = await verifyAssetBuffer(key, bytes);
    if (!verified) {
      throw new Error(`Checksum mismatch for ${key}`);
    }
    await cache.put(req, response);
    return verified;
  }

  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${key}: ${response.status}`);
  }
  const verified = await verifyAssetBuffer(key, await response.arrayBuffer());
  if (!verified) {
    throw new Error(`Checksum mismatch for ${key}`);
  }
  return verified;
}

function disposeLandmarkers(): void {
  handLandmarker?.close();
  poseLandmarker?.close();
  handLandmarker = null;
  poseLandmarker = null;
}

async function initLandmarkers(
  wasmPath: string,
  assetBaseUrl: string | undefined,
  useCacheStorage: boolean,
): Promise<"GPU" | "CPU"> {
  disposeLandmarkers();
  const [fileset, handBuffer, poseBuffer] = await Promise.all([
    FilesetResolver.forVisionTasks(wasmPath),
    fetchVerifiedAsset("hand_landmarker.task", assetBaseUrl, useCacheStorage),
    fetchVerifiedAsset("pose_landmarker_lite.task", assetBaseUrl, useCacheStorage),
  ]);

  const instantiate = async (delegate: "GPU" | "CPU") => {
    const nextHand = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: handBuffer.slice(), delegate },
      runningMode: "IMAGE",
      numHands: WORD_FEATURE_CONTRACT.numHands,
      minHandDetectionConfidence: WORD_FEATURE_CONTRACT.minDetectionConfidence,
      minHandPresenceConfidence: WORD_FEATURE_CONTRACT.minPresenceConfidence,
      minTrackingConfidence: WORD_FEATURE_CONTRACT.minTrackingConfidence,
    });
    try {
      const nextPose = await PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: poseBuffer.slice(), delegate },
        runningMode: "IMAGE",
        numPoses: WORD_FEATURE_CONTRACT.numPoses,
        minPoseDetectionConfidence: WORD_FEATURE_CONTRACT.minDetectionConfidence,
        minPosePresenceConfidence: WORD_FEATURE_CONTRACT.minPresenceConfidence,
        minTrackingConfidence: WORD_FEATURE_CONTRACT.minTrackingConfidence,
        outputSegmentationMasks: false,
      });
      handLandmarker = nextHand;
      poseLandmarker = nextPose;
      activeDelegate = delegate;
    } catch (error) {
      nextHand.close();
      throw error;
    }
  };

  const preferred: "GPU" | "CPU" = detectWebGL2Support() ? "GPU" : "CPU";
  try {
    await instantiate(preferred);
  } catch (error) {
    if (preferred === "GPU") {
      await instantiate("CPU");
    } else {
      throw error;
    }
  }
  return activeDelegate;
}

function extractDownscaledPixels(
  bitmap: ImageBitmap,
): { data: Uint8ClampedArray; width: number; height: number } | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const target = computeAspectPreservingSize(bitmap.width, bitmap.height, 160, 120) ?? {
    width: bitmap.width,
    height: bitmap.height,
  };
  if (!pixelCanvas || pixelCanvas.width !== target.width || pixelCanvas.height !== target.height) {
    pixelCanvas = new OffscreenCanvas(target.width, target.height);
    pixelCtx = pixelCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!pixelCtx) return null;
  pixelCtx.drawImage(bitmap, 0, 0, target.width, target.height);
  const imageData = pixelCtx.getImageData(0, 0, target.width, target.height);
  return { data: imageData.data, width: target.width, height: target.height };
}

function inspectSingleBitmap(bitmap: ImageBitmap): { observation: FrameObservation; detectMs: number } {
  if (!handLandmarker || !poseLandmarker) {
    throw new Error("Assessment worker is not initialized.");
  }
  const started = performance.now();
  const poseResult = poseLandmarker.detect(bitmap);
  const handResult = handLandmarker.detect(bitmap);
  const detectMs = performance.now() - started;

  const poseLandmarks = poseResult.landmarks?.[0];
  const worldLandmarks = poseResult.worldLandmarks?.[0];
  const handLandmarks = handResult.landmarks;

  const pixelsSample = extractDownscaledPixels(bitmap);
  const pixels = pixelsSample
    ? analyzeFramePixels(
        pixelsSample.data,
        pixelsSample.width,
        pixelsSample.height,
        poseLandmarks,
        handLandmarks,
      )
    : {
        p95Luma: 128,
        isBlankDark: false,
        subjectLuma: null,
        bgLuma: null,
        bgSubjectDiff: null,
        lrAsymmetry: null,
        clippedDarkPct: null,
        clippedBrightPct: null,
        edgeDensity: null,
        fgBgContrast: null,
      };

  const observation = evaluateFrameObservation(
    poseLandmarks,
    worldLandmarks,
    handLandmarks,
    pixels,
    bitmap.width,
    bitmap.height,
  );
  return { observation, detectMs };
}

function postError(id: number, error: unknown): void {
  const response: AssessmentWorkerResponse = {
    type: "error",
    id,
    error: error instanceof Error ? error.message : "Assessment worker error",
  };
  self.postMessage(response);
}

self.onmessage = async (event: MessageEvent<AssessmentWorkerRequest>) => {
  const message = event.data;

  if (message.type === "close") {
    disposeLandmarkers();
    pixelCanvas = null;
    pixelCtx = null;
    return;
  }

  if (message.type === "init") {
    try {
      const delegate = await initLandmarkers(
        message.wasmPath ?? MEDIAPIPE_WASM_PATH,
        message.assetBaseUrl,
        message.useCacheStorage ?? true,
      );
      const response: AssessmentWorkerResponse = { type: "ready", id: message.id, delegate };
      self.postMessage(response);
    } catch (error) {
      disposeLandmarkers();
      postError(message.id, error);
    }
    return;
  }

  if (message.type === "analyze-live") {
    try {
      const { observation, detectMs } = inspectSingleBitmap(message.bitmap);
      const snapshot: LiveReadinessSnapshot = {
        shouldersVisible: observation.hasShoulders,
        faceVisible: observation.hasFace,
        isBlankDark: observation.pixels.isBlankDark,
        detectMs,
      };
      const response: AssessmentWorkerResponse = {
        type: "live-result",
        id: message.id,
        snapshot,
      };
      self.postMessage(response);
    } catch (error) {
      postError(message.id, error);
    } finally {
      message.bitmap.close();
    }
    return;
  }

  if (message.type === "analyze-clip") {
    const observations: FrameObservation[] = [];
    try {
      for (const bitmap of message.bitmaps) {
        try {
          const { observation } = inspectSingleBitmap(bitmap);
          observations.push(observation);
        } finally {
          bitmap.close();
        }
      }
      const { assessment, isBlankDark } = aggregateClipAssessment(
        observations,
        message.device,
        activeDelegate,
      );
      const response: AssessmentWorkerResponse = {
        type: "clip-result",
        id: message.id,
        assessment,
        isBlankDark,
      };
      self.postMessage(response);
    } catch (error) {
      for (const bitmap of message.bitmaps) {
        try {
          bitmap.close();
        } catch {
          // Already closed.
        }
      }
      postError(message.id, error);
    }
  }
};

export {};
