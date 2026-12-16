import type {
  BackgroundBucket,
  ClientAssessmentMetrics,
  ClientAssessmentPayload,
  ClientAssessmentStatus,
  DeviceCategory,
  DistanceBucket,
  FrameOrientation,
  LightingBucket,
  OrientationBucket,
  QualityTier,
  ServerMediaMetrics,
} from "./assessmentTypes";

export interface DatasetLabel {
  id: string;
  code: string;
  display_name: string;
  description: string | null;
}
export interface VideoPolicy {
  id: string;
  version: string;
  min_duration_ms: number;
  max_duration_ms: number;
  min_short_side_px: number;
  max_long_side_px: number;
  max_size_bytes: number;
  allowed_mime_types: string[];
  min_size_bytes?: number;
  recommended_duration_ms?: number | null;
  countdown_seconds?: number | null;
  recording_width?: number | null;
  recording_height?: number | null;
  recording_fps?: number | null;
  recording_video_bits_per_second?: number | null;
  review_target_days?: number;
  consent_version?: string | null;
  consent_text?: string | null;
}
export type PreprocessingStatusValue = "QUEUED" | "PROCESSING" | "READY" | "FAILED";
export type RawRetentionState = "RETAINED" | "PURGE_PENDING" | "PURGED";

export interface PreprocessingSnapshot {
  status: PreprocessingStatusValue;
  preprocess_version: string | null;
  attempt_count: number;
  frame_count: number | null;
  target_fps: number | null;
  output_width: number | null;
  output_height: number | null;
  frame_format: string | null;
  artifact_size_bytes: number | null;
  artifact_sha256: string | null;
  frames_json_sha256: string | null;
  integrity_verified_at: string | null;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  last_retry_at: string | null;
  updated_at: string | null;
}

export interface Contribution {
  id: string;
  user_id: string;
  proposed_label_id: string | null;
  proposed_label_text: string | null;
  final_label_id: string | null;
  recognition_event_id: string | null;
  recording_session_id?: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  rejection_reason: string | null;
  revision: number;
  size_bytes: number;
  duration_ms: number;
  width: number;
  height: number;
  fps: number | null;
  frame_count?: number | null;
  frame_orientation?: FrameOrientation | null;
  server_media_metrics?: ServerMediaMetrics | null;
  assessment_schema_version?: string | null;
  client_assessment_status?: ClientAssessmentStatus | null;
  distance_bucket?: DistanceBucket | null;
  lighting_bucket?: LightingBucket | null;
  orientation_bucket?: OrientationBucket | null;
  background_bucket?: BackgroundBucket | null;
  device_category?: DeviceCategory | null;
  quality_tier?: QualityTier | null;
  hand_visibility_ratio?: number | null;
  shoulder_visibility_ratio?: number | null;
  client_assessment_metrics?: ClientAssessmentMetrics | null;
  mime_type: string;
  container: string | null;
  codec: string | null;
  source_sha256: string | null;
  video_policy_id: string;
  consent_version: string;
  consented_at: string;
  created_at: string;
  updated_at: string;
  raw_retention_state?: RawRetentionState;
  raw_video_purged_at?: string | null;
  raw_video_purged_by_export_id?: string | null;
  review_due_at?: string | null;
  is_review_overdue?: boolean;
  review_overdue_days?: number;
  preprocessing?: PreprocessingSnapshot | null;
}
export const CONTRIBUTIONS_PAGE_SIZE = 10;
export interface ContributionCollectionPage extends ContributionPage { total: number }
export interface ContributionPage { items: Contribution[]; next_offset: number | null }
export type ContributionStatusValue = Contribution["status"];
export interface ContributionSummary { total: number; PENDING: number; APPROVED: number; REJECTED: number }
export interface ReviewSlaSummary { target_days: number; overdue_pending: number; cutoff_at: string }
export interface PreprocessingSummary {
  approved_total: number;
  QUEUED: number;
  PROCESSING: number;
  READY: number;
  FAILED: number;
  NOT_STARTED: number;
  ready_for_export: number;
  raw_retained: number;
  raw_purge_pending: number;
  raw_purged: number;
  total_source_bytes: number;
  ready_source_bytes: number;
  total_preprocessed_bytes: number;
  total_frames: number;
}
export interface PreprocessingRetryResult {
  contribution_id: string;
  status: PreprocessingStatusValue;
  attempt_count: number;
  last_retry_at: string | null;
}
export type ExportProcessingState = "QUEUED" | "PROCESSING" | "READY" | "FAILED";
export interface DatasetExportRecord {
  id: string;
  requested_by: string;
  processing_state: ExportProcessingState;
  manifest_version: string;
  item_count: number;
  total_source_bytes: number;
  total_preprocessed_bytes: number;
  archive_size_bytes: number | null;
  archive_sha256: string | null;
  purge_raw_on_verify: boolean;
  raw_purge_completed_count: number;
  raw_purge_failed_count: number;
  error_message: string | null;
  created_at: string;
  verified_at: string | null;
  completed_at: string | null;
}
export interface DatasetExportPage { items: DatasetExportRecord[]; total: number; next_offset: number | null }
export interface DatasetExportCreateResult {
  id: string;
  processing_state: ExportProcessingState;
  item_count: number;
  purge_raw_on_verify: boolean;
}
export type SortOrder = "desc" | "asc";
export interface CollectionFilters {
  status?: ContributionStatusValue;
  q?: string;
  sort?: SortOrder;
  dateFrom?: string;
  dateTo?: string;
}
export interface ExportListFilters {
  sort?: SortOrder;
  dateFrom?: string;
  dateTo?: string;
}
export type ProposedLabelUpdateInput = { expected_revision: number } & (
  { proposed_label_id: string; proposed_label_text?: never } |
  { proposed_label_id?: never; proposed_label_text: string }
);
export interface ProposedLabelUpdateResult {
  id: string;
  proposed_label_id: string | null;
  proposed_label_text: string | null;
  status: ContributionStatusValue;
  revision: number;
}
export type UploadMetadata = {
  consent: true;
  consent_version: string;
  recognition_event_id?: string | null;
  recording_session_id?: string | null;
  client_assessment?: ClientAssessmentPayload | null;
} & (
  { proposed_label_id: string; proposed_label_text?: never } |
  { proposed_label_id?: never; proposed_label_text: string }
);
export interface UploadResult { contribution: Contribution; replayed: boolean }
export interface VideoAccess { url: string; expires_in: number }
export interface ReviewInfo { available: boolean; target_days?: number | null; target_business_days: number | null; can_review: boolean }
export interface ReviewInput {
  expected_revision: number; decision: "APPROVED" | "REJECTED"; final_label_id?: string; final_label_text?: string; reason?: string;
}
export interface ReviewResult {
  contribution_id: string; review_id: string; status: "APPROVED" | "REJECTED"; revision: number;
  preprocessing_status?: PreprocessingStatusValue | null;
}

export interface DatasetAccess { is_curator: boolean; review_available: boolean }
export interface CuratorAccount {
  user_id: string; email: string; display_name: string | null; qualification_note: string;
  granted_at: string; revoked_at: string | null;
}
