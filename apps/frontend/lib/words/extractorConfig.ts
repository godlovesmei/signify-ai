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
