export const MEDIAPIPE_TASKS_VERSION = '0.10.21' as const;
export const MEDIAPIPE_WASM_PATH = '/mediapipe/v0.10.21/wasm' as const;
export const MEDIAPIPE_ASSET_CACHE_NAME = 'signify:mediapipe:v1' as const;

export const MEDIAPIPE_ASSETS = {
  'hand_landmarker.task': {
    path: '/mediapipe/models/v1/hand_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1',
    bytes: 7819105,
  },
  'pose_landmarker_lite.task': {
    path: '/mediapipe/models/v1/pose_landmarker_lite.task',
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
    bytes: 5777746,
  },
} as const;

export const WORD_FEATURE_CONTRACT = {
  featureVersion: 'bisindo.xy49.v1',
  poseIndices: [0, 11, 12, 13, 14, 15, 16] as const,
  pointCount: 49,
  handLandmarkCount: 21,
  poseOffset: 42,
  orientation: 'unmirrored',
  runningMode: 'VIDEO',
  numHands: 2,
  numPoses: 1,
  minDetectionConfidence: 0.5,
  minPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
  poseVisibilityThreshold: 0.5,
} as const;

export type ExtractorDelegate = 'CPU' | 'GPU';
export type ExtractorDelegatePreference = 'auto' | ExtractorDelegate;

export function parseDelegatePreference(
  raw: string | null | undefined,
): ExtractorDelegatePreference {
  if (typeof raw !== 'string') return 'auto';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'cpu') return 'CPU';
  if (normalized === 'gpu') return 'GPU';
  return 'auto';
}

export const EXTRACTOR_DEFAULTS_BY_DELEGATE = {
  GPU: {
    maxInputWidth: 400,
    maxInputHeight: 300,
    poseStride: 1,
  },
  CPU: {
    maxInputWidth: 320,
    maxInputHeight: 240,
    poseStride: 2,
  },
} as const;

export const EXTRACTOR_RESOLUTION_LADDER = [
  { maxWidth: 400, maxHeight: 300 },
  { maxWidth: 320, maxHeight: 240 },
] as const;

export function computeAspectPreservingSize(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } | null {
  if (
    !Number.isFinite(srcWidth) ||
    !Number.isFinite(srcHeight) ||
    !Number.isFinite(maxWidth) ||
    !Number.isFinite(maxHeight) ||
    srcWidth <= 0 ||
    srcHeight <= 0 ||
    maxWidth < 16 ||
    maxHeight < 16
  ) {
    return null;
  }
  if (srcWidth <= maxWidth && srcHeight <= maxHeight) {
    return null;
  }
  const scale = Math.min(maxWidth / srcWidth, maxHeight / srcHeight);
  const width = Math.max(16, Math.round((srcWidth * scale) / 2) * 2);
  const height = Math.max(16, Math.round((srcHeight * scale) / 2) * 2);
  return { width, height };
}

const SOFTWARE_WEBGL_RENDERER_RE =
  /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render driver|mesa offscreen/i;
const SLOW_IGPU_WEBGL_RENDERER_RE = /\bintel(?:\(r\)|®)?\s+u?hd\s+graphics\b/i;

export interface WebGL2ProbeResult {
  supported: boolean;
  renderer: string | null;
  reason: string | null;
}

function inspectWebGL2Context(gl: WebGL2RenderingContext | null): WebGL2ProbeResult {
  if (!gl) {
    return { supported: false, renderer: null, reason: 'no_webgl2_context' };
  }
  try {
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererRaw =
      (debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : null) ??
      gl.getParameter(gl.RENDERER) ??
      '';
    const renderer = String(rendererRaw).trim() || null;
    if (renderer && SOFTWARE_WEBGL_RENDERER_RE.test(renderer)) {
      return { supported: false, renderer, reason: 'software_renderer' };
    }
    if (renderer && SLOW_IGPU_WEBGL_RENDERER_RE.test(renderer)) {
      return { supported: false, renderer, reason: 'igpu_prefer_cpu' };
    }
    return { supported: true, renderer, reason: null };
  } catch {
    return { supported: false, renderer: null, reason: 'webgl_probe_error' };
  } finally {
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore cleanup errors.
    }
  }
}

export function probeWebGL2Support(): WebGL2ProbeResult {
  const attrs: WebGLContextAttributes = {
    failIfMajorPerformanceCaveat: true,
    powerPreference: 'high-performance',
  };
  let lastProbe: WebGL2ProbeResult = {
    supported: false,
    renderer: null,
    reason: 'webgl2_unavailable',
  };
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(2, 2);
      const gl = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
      const probe = inspectWebGL2Context(gl);
      if (
        probe.supported ||
        probe.reason === 'software_renderer' ||
        probe.reason === 'igpu_prefer_cpu'
      ) {
        return probe;
      }
      lastProbe = probe;
    }
  } catch {
    lastProbe = { supported: false, renderer: null, reason: 'offscreen_webgl_error' };
  }
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 2;
      const gl = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
      const probe = inspectWebGL2Context(gl);
      if (probe.supported) {
        return probe;
      }
      if (probe.renderer || lastProbe.reason === 'webgl2_unavailable') {
        lastProbe = probe;
      }
    }
  } catch {
    // WebGL2 unavailable on document canvas.
  }
  return lastProbe;
}

export function detectWebGL2Support(): boolean {
  return probeWebGL2Support().supported;
}

export function buildBrowserExtractorMetadata(delegate: ExtractorDelegate) {
  return {
    runtime: 'mediapipe-tasks-vision-web',
    version: MEDIAPIPE_TASKS_VERSION,
    delegate,
    assets: {
      'hand_landmarker.task': {
        url: MEDIAPIPE_ASSETS['hand_landmarker.task'].url,
        sha256: MEDIAPIPE_ASSETS['hand_landmarker.task'].sha256,
        bytes: MEDIAPIPE_ASSETS['hand_landmarker.task'].bytes,
      },
      'pose_landmarker_lite.task': {
        url: MEDIAPIPE_ASSETS['pose_landmarker_lite.task'].url,
        sha256: MEDIAPIPE_ASSETS['pose_landmarker_lite.task'].sha256,
        bytes: MEDIAPIPE_ASSETS['pose_landmarker_lite.task'].bytes,
      },
    },
    running_mode: WORD_FEATURE_CONTRACT.runningMode,
    num_hands: WORD_FEATURE_CONTRACT.numHands,
    num_poses: WORD_FEATURE_CONTRACT.numPoses,
    min_detection_confidence: WORD_FEATURE_CONTRACT.minDetectionConfidence,
    min_presence_confidence: WORD_FEATURE_CONTRACT.minPresenceConfidence,
    min_tracking_confidence: WORD_FEATURE_CONTRACT.minTrackingConfidence,
    pose_visibility: WORD_FEATURE_CONTRACT.poseVisibilityThreshold,
    pose_presence_available: false,
    orientation: WORD_FEATURE_CONTRACT.orientation,
    hand_slots: 'MediaPipe handedness Left then Right',
  };
}
