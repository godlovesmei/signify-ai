import {
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
  type ImageSource,
} from '@mediapipe/tasks-vision';

import {
  EXTRACTOR_DEFAULTS_BY_DELEGATE,
  MEDIAPIPE_ASSET_CACHE_NAME,
  MEDIAPIPE_ASSETS,
  MEDIAPIPE_WASM_PATH,
  WORD_FEATURE_CONTRACT,
  buildBrowserExtractorMetadata,
  probeWebGL2Support,
  type ExtractorDelegate,
  type ExtractorDelegatePreference,
} from './extractorConfig';
import {
  mapMediaPipeResultsToXy49,
  type MappedXy49Frame,
  type PoseLandmarkerResultLike,
} from './landmarkMapping';

type AssetKey = keyof typeof MEDIAPIPE_ASSETS;

export interface WordLandmarkFrameResult extends MappedXy49Frame {
  timestampMs: number;
  detectMs: number;
  bitmapIpcMs?: number;
  poseStride?: number;
  inputResolution?: string;
}

export interface WordLandmarkExtractorOptions {
  delegate?: ExtractorDelegatePreference;
  wasmPath?: string;
  assetBaseUrl?: string;
  useCacheStorage?: boolean;
  poseStride?: number;
  maxInputWidth?: number;
  maxInputHeight?: number;
}

export interface WordLandmarkExtractor {
  readonly delegate: ExtractorDelegate;
  readonly poseStride: number;
  readonly webglRenderer: string | null;
  readonly fallbackReason: string | null;
  readonly metadata: ReturnType<typeof buildBrowserExtractorMetadata>;
  detectFrame(source: ImageSource, timestampMs: number): WordLandmarkFrameResult;
  reset(): Promise<void>;
  close(): void;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('WebCrypto SHA-256 verification requires a secure context.');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

async function verifyAssetBuffer(
  key: AssetKey,
  buffer: ArrayBuffer,
): Promise<Uint8Array | null> {
  const expected = MEDIAPIPE_ASSETS[key];
  if (buffer.byteLength !== expected.bytes) {
    return null;
  }
  const actualHash = await sha256Hex(buffer);
  if (actualHash !== expected.sha256) {
    return null;
  }
  return new Uint8Array(buffer);
}

function resolveAssetUrl(path: string, assetBaseUrl?: string): string {
  if (!assetBaseUrl) {
    return path;
  }
  return `${assetBaseUrl.replace(/\/$/, '')}${path}`;
}

async function fetchVerifiedAsset(
  key: AssetKey,
  assetBaseUrl: string | undefined,
  useCacheStorage: boolean,
): Promise<Uint8Array> {
  const expected = MEDIAPIPE_ASSETS[key];
  const url = resolveAssetUrl(expected.path, assetBaseUrl);

  if (useCacheStorage && 'caches' in globalThis) {
    const cache = await caches.open(MEDIAPIPE_ASSET_CACHE_NAME);
    const request = new Request(url, { cache: 'force-cache' });
    const cached = await cache.match(request);
    if (cached) {
      const verified = await verifyAssetBuffer(key, await cached.arrayBuffer());
      if (verified) {
        return verified;
      }
      await cache.delete(request);
    }

    const response = await fetch(url, { cache: 'reload' });
    if (!response.ok) {
      throw new Error(`Failed to load MediaPipe model ${key}: ${response.status}`);
    }
    const bytes = await response.clone().arrayBuffer();
    const verified = await verifyAssetBuffer(key, bytes);
    if (!verified) {
      throw new Error(`MediaPipe asset checksum mismatch for ${key}`);
    }
    await cache.put(request, response);
    return verified;
  }

  const response = await fetch(url, { cache: 'force-cache' });
  if (!response.ok) {
    throw new Error(`Failed to load MediaPipe model ${key}: ${response.status}`);
  }
  const verified = await verifyAssetBuffer(key, await response.arrayBuffer());
  if (!verified) {
    throw new Error(`MediaPipe asset checksum mismatch for ${key}`);
  }
  return verified;
}

function createHandOptions(
  buffer: Uint8Array,
  delegate: ExtractorDelegate,
) {
  return {
    baseOptions: {
      modelAssetBuffer: buffer.slice(),
      delegate,
    },
    runningMode: WORD_FEATURE_CONTRACT.runningMode,
    numHands: WORD_FEATURE_CONTRACT.numHands,
    minHandDetectionConfidence: WORD_FEATURE_CONTRACT.minDetectionConfidence,
    minHandPresenceConfidence: WORD_FEATURE_CONTRACT.minPresenceConfidence,
    minTrackingConfidence: WORD_FEATURE_CONTRACT.minTrackingConfidence,
  };
}

function createPoseOptions(
  buffer: Uint8Array,
  delegate: ExtractorDelegate,
) {
  return {
    baseOptions: {
      modelAssetBuffer: buffer.slice(),
      delegate,
    },
    runningMode: WORD_FEATURE_CONTRACT.runningMode,
    numPoses: WORD_FEATURE_CONTRACT.numPoses,
    minPoseDetectionConfidence: WORD_FEATURE_CONTRACT.minDetectionConfidence,
    minPosePresenceConfidence: WORD_FEATURE_CONTRACT.minPresenceConfidence,
    minTrackingConfidence: WORD_FEATURE_CONTRACT.minTrackingConfidence,
    outputSegmentationMasks: false,
  };
}

function resolvePoseStride(
  delegate: ExtractorDelegate,
  requested?: number,
): number {
  if (typeof requested === 'number' && Number.isFinite(requested)) {
    return Math.max(1, Math.min(6, Math.trunc(requested)));
  }
  return EXTRACTOR_DEFAULTS_BY_DELEGATE[delegate].poseStride;
}

const ADAPTIVE_STRIDE_WINDOW = 12;
const ADAPTIVE_STRIDE_1_TO_2_MS = 38;
const ADAPTIVE_STRIDE_2_TO_1_MS = 22;
const POSE_STRIDE_EMA_ALPHA = 0.5;

function medianOf(values: ReadonlyArray<number>): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function smoothPoseLandmarks(
  raw: PoseLandmarkerResultLike,
  previous: PoseLandmarkerResultLike | null,
  alpha: number,
): PoseLandmarkerResultLike {
  const curPose = raw.landmarks?.[0];
  if (!curPose || curPose.length === 0) {
    return raw;
  }
  const prevPose = previous?.landmarks?.[0];
  if (!prevPose || prevPose.length === 0 || alpha >= 1) {
    return {
      landmarks: [curPose.map((pt) => ({ ...pt }))],
    };
  }
  const threshold = WORD_FEATURE_CONTRACT.poseVisibilityThreshold;
  const blended = curPose.map((pt, idx) => {
    const prevPt = prevPose[idx];
    const curVisible = typeof pt.visibility !== 'number' || pt.visibility >= threshold;
    const prevVisible = prevPt && (typeof prevPt.visibility !== 'number' || prevPt.visibility >= threshold);
    if (!prevPt || !curVisible || !prevVisible) {
      return { ...pt };
    }
    return {
      ...pt,
      x: alpha * pt.x + (1 - alpha) * prevPt.x,
      y: alpha * pt.y + (1 - alpha) * prevPt.y,
    };
  });
  return { landmarks: [blended] };
}

export async function createWordLandmarkExtractor(
  options: WordLandmarkExtractorOptions = {},
): Promise<WordLandmarkExtractor> {
  const requestedDelegate: ExtractorDelegatePreference = options.delegate ?? 'auto';
  const wasmPath = options.wasmPath ?? MEDIAPIPE_WASM_PATH;
  const useCacheStorage = options.useCacheStorage ?? true;
  const pinnedPoseStride =
    typeof options.poseStride === 'number' && Number.isFinite(options.poseStride);

  const [wasmFileset, handBuffer, poseBuffer] = await Promise.all([
    FilesetResolver.forVisionTasks(wasmPath),
    fetchVerifiedAsset('hand_landmarker.task', options.assetBaseUrl, useCacheStorage),
    fetchVerifiedAsset('pose_landmarker_lite.task', options.assetBaseUrl, useCacheStorage),
  ]);

  const webglProbe = requestedDelegate !== 'CPU' ? probeWebGL2Support() : null;
  let webglRenderer: string | null = webglProbe?.renderer ?? null;
  let fallbackReason: string | null =
    requestedDelegate === 'auto' && webglProbe && !webglProbe.supported ? webglProbe.reason : null;
  let activeDelegate: ExtractorDelegate =
    requestedDelegate === 'auto' ? (webglProbe?.supported ? 'GPU' : 'CPU') : requestedDelegate;
  let handLandmarker: HandLandmarker | null = null;
  let poseLandmarker: PoseLandmarker | null = null;
  let lastTimestampMs: number | null = null;
  let frameIndex = 0;
  let lastPoseResult: PoseLandmarkerResultLike | null = null;
  let adaptiveDetectWindow: number[] = [];
  let closed = false;

  const instantiateLandmarkers = async (targetDelegate: ExtractorDelegate) => {
    const nextHand = await HandLandmarker.createFromOptions(
      wasmFileset,
      createHandOptions(handBuffer, targetDelegate),
    );
    try {
      const nextPose = await PoseLandmarker.createFromOptions(
        wasmFileset,
        createPoseOptions(poseBuffer, targetDelegate),
      );
      handLandmarker = nextHand;
      poseLandmarker = nextPose;
      activeDelegate = targetDelegate;
    } catch (error) {
      nextHand.close();
      throw error;
    }
  };

  try {
    await instantiateLandmarkers(activeDelegate);
  } catch (error) {
    if (requestedDelegate === 'auto' && activeDelegate === 'GPU') {
      fallbackReason = 'gpu_init_failed';
      await instantiateLandmarkers('CPU');
    } else {
      throw error;
    }
  }

  let effectivePoseStride = resolvePoseStride(activeDelegate, options.poseStride);
  let metadata = buildBrowserExtractorMetadata(activeDelegate);

  return {
    get delegate() {
      return activeDelegate;
    },
    get poseStride() {
      return effectivePoseStride;
    },
    get webglRenderer() {
      return webglRenderer;
    },
    get fallbackReason() {
      return fallbackReason;
    },
    get metadata() {
      return metadata;
    },
    detectFrame(source: ImageSource, timestampMs: number): WordLandmarkFrameResult {
      if (closed || !handLandmarker || !poseLandmarker) {
        throw new Error('WordLandmarkExtractor has been closed.');
      }
      if (!Number.isFinite(timestampMs) || timestampMs < 0) {
        throw new Error(`Invalid non-negative frame timestamp: ${timestampMs}`);
      }
      if (lastTimestampMs !== null && timestampMs <= lastTimestampMs) {
        throw new Error(
          `Timestamps must strictly increase (got ${timestampMs} after ${lastTimestampMs}).`,
        );
      }

      lastTimestampMs = timestampMs;
      const started = performance.now();
      const handResult = handLandmarker.detectForVideo(source, timestampMs);
      let poseResult: PoseLandmarkerResultLike;
      if (lastPoseResult === null || frameIndex % effectivePoseStride === 0) {
        const rawPose = poseLandmarker.detectForVideo(source, timestampMs);
        poseResult =
          effectivePoseStride > 1
            ? smoothPoseLandmarks(rawPose, lastPoseResult, POSE_STRIDE_EMA_ALPHA)
            : rawPose;
        lastPoseResult = poseResult;
      } else {
        poseResult = lastPoseResult;
      }
      frameIndex += 1;
      const detectMs = performance.now() - started;

      if (!pinnedPoseStride && Number.isFinite(detectMs)) {
        adaptiveDetectWindow.push(detectMs);
        if (adaptiveDetectWindow.length >= ADAPTIVE_STRIDE_WINDOW) {
          const med = medianOf(adaptiveDetectWindow);
          const minStride = EXTRACTOR_DEFAULTS_BY_DELEGATE[activeDelegate].poseStride;
          if (effectivePoseStride === 1 && med > ADAPTIVE_STRIDE_1_TO_2_MS) {
            effectivePoseStride = 2;
          } else if (
            effectivePoseStride === 2 &&
            minStride <= 1 &&
            med < ADAPTIVE_STRIDE_2_TO_1_MS
          ) {
            effectivePoseStride = 1;
          }
          adaptiveDetectWindow = [];
        }
      }

      const mapped = mapMediaPipeResultsToXy49(handResult, poseResult);
      return {
        ...mapped,
        timestampMs,
        detectMs,
        poseStride: effectivePoseStride,
      };
    },
    async reset(): Promise<void> {
      if (closed || !handLandmarker || !poseLandmarker) {
        throw new Error('WordLandmarkExtractor has been closed.');
      }
      lastTimestampMs = null;
      frameIndex = 0;
      lastPoseResult = null;
      adaptiveDetectWindow = [];
      // tasks-vision 0.10.21 keeps an internal max timestamp (this.B) on Pose/HandLandmarker
      // that setOptions() does not reset, so resetting VIDEO tracking requires recreation.
      handLandmarker.close();
      poseLandmarker.close();
      handLandmarker = null;
      poseLandmarker = null;
      try {
        await instantiateLandmarkers(activeDelegate);
      } catch (error) {
        if (requestedDelegate === 'auto' && activeDelegate === 'GPU') {
          fallbackReason = 'gpu_reset_failed';
          await instantiateLandmarkers('CPU');
          effectivePoseStride = resolvePoseStride(activeDelegate, options.poseStride);
          metadata = buildBrowserExtractorMetadata(activeDelegate);
        } else {
          throw error;
        }
      }
    },
    close(): void {
      if (closed) return;
      closed = true;
      lastPoseResult = null;
      frameIndex = 0;
      adaptiveDetectWindow = [];
      webglRenderer = null;
      handLandmarker?.close();
      poseLandmarker?.close();
      handLandmarker = null;
      poseLandmarker = null;
    },
  };
}
