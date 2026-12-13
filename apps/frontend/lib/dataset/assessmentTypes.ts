export const ASSESSMENT_SCHEMA_VERSION = "dataset.assessment.v1" as const;
export const ASSESSMENT_ANALYZER_VERSION = "browser-mp-0.10.21-v1" as const;
export const MAX_ASSESSMENT_BYTES = 2048;

export type ClientAssessmentStatus = "measured" | "partial" | "unavailable";
export type ClientFallbackReason =
  | "model_loading"
  | "low_end_device"
  | "worker_error"
  | "unsupported"
  | "no_pose_detected"
  | "preview_timeout";

export type DistanceBucket = "close" | "medium" | "far";
export type LightingBucket =
  | "normal"
  | "low_light"
  | "bright_overexposed"
  | "backlit"
  | "uneven_side_lit";
export type OrientationBucket =
  | "front"
  | "slight_left"
  | "slight_right"
  | "turned_left"
  | "turned_right";
export type BackgroundBucket = "plain" | "moderate" | "cluttered";
export type DeviceCategory = "mobile" | "tablet" | "desktop";
export type FacingMode = "user" | "environment" | "unknown";
export type FrameOrientation = "landscape" | "portrait" | "square";
export type QualityTier = "high" | "acceptable" | "challenging_usable" | "needs_review";
export type AssessmentDelegate = "GPU" | "CPU" | "none";

export interface ClientAssessmentPayload {
  schema_version: typeof ASSESSMENT_SCHEMA_VERSION;
  analyzer_version: string;
  status: ClientAssessmentStatus;
  fallback_reason: ClientFallbackReason | null;
  frames_analyzed: number;
  delegate: AssessmentDelegate | null;
  distance: {
    bucket: DistanceBucket | null;
    shoulder_width_ratio: number | null;
  } | null;
  lighting: {
    bucket: LightingBucket | null;
    subject_luma: number | null;
    bg_subject_diff: number | null;
    lr_asymmetry: number | null;
    clipped_dark_pct: number | null;
    clipped_bright_pct: number | null;
  } | null;
  orientation: {
    bucket: OrientationBucket | null;
    yaw_deg_est: number | null;
    relative_roll_deg: number | null;
  } | null;
  background: {
    bucket: BackgroundBucket | null;
    edge_density: number | null;
    fg_bg_contrast: number | null;
  } | null;
  visibility: {
    hand_ratio: number | null;
    shoulder_ratio: number | null;
    face_ratio: number | null;
    edge_clipping_ratio: number | null;
  } | null;
  device: {
    category: DeviceCategory | null;
    facing_mode: FacingMode | null;
  } | null;
  quality: {
    tier: QualityTier | null;
    flags: string[];
  } | null;
}

export interface ServerMediaMetrics {
  analyzer_version?: string;
  frame_drop_ratio?: number;
  pts_jitter_ms?: number;
  bitrate_kbps?: number;
  aspect_ratio?: number;
  unique_crc_ratio?: number;
}

export interface ClientAssessmentMetrics {
  analyzer_version?: string;
  fallback_reason?: ClientFallbackReason | null;
  frames_analyzed?: number;
  delegate?: AssessmentDelegate | null;
  shoulder_width_ratio?: number;
  lighting?: {
    subject_luma?: number;
    bg_subject_diff?: number;
    lr_asymmetry?: number;
    clipped_dark_pct?: number;
    clipped_bright_pct?: number;
  };
  orientation?: {
    yaw_deg_est?: number;
    relative_roll_deg?: number;
  };
  background?: {
    edge_density?: number;
    fg_bg_contrast?: number;
  };
  face_visibility_ratio?: number;
  edge_clipping_ratio?: number;
  facing_mode?: FacingMode;
  flags?: string[];
}

export type LiveReadinessCue = "centerFrame" | "tooDark" | "ready" | null;

export interface LiveReadinessSnapshot {
  shouldersVisible: boolean;
  faceVisible: boolean;
  isBlankDark: boolean;
  detectMs: number;
}

export interface ClipDeviceContext {
  category: DeviceCategory;
  facingMode: FacingMode;
}

export type AssessmentWorkerRequest =
  | {
      type: "init";
      id: number;
      wasmPath?: string;
      assetBaseUrl?: string;
      useCacheStorage?: boolean;
    }
  | {
      type: "analyze-live";
      id: number;
      bitmap: ImageBitmap;
    }
  | {
      type: "analyze-clip";
      id: number;
      bitmaps: ImageBitmap[];
      device: ClipDeviceContext;
    }
  | {
      type: "close";
    };

export type AssessmentWorkerResponse =
  | {
      type: "ready";
      id: number;
      delegate: "GPU" | "CPU";
    }
  | {
      type: "live-result";
      id: number;
      snapshot: LiveReadinessSnapshot;
    }
  | {
      type: "clip-result";
      id: number;
      assessment: ClientAssessmentPayload;
      isBlankDark: boolean;
    }
  | {
      type: "error";
      id: number;
      error: string;
    };
