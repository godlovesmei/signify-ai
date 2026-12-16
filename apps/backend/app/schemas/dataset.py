from datetime import datetime
import json
from typing import Annotated, Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, model_validator

ASSESSMENT_SCHEMA_VERSION = "dataset.assessment.v1"
MAX_CLIENT_ASSESSMENT_BYTES = 2048
AssessmentFlag = Annotated[str, Field(pattern=r"^[a-z0-9_]{1,40}$")]


class DistanceAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bucket: Literal["close", "medium", "far"] | None = None
    shoulder_width_ratio: float | None = Field(default=None, ge=0.0, le=5.0, allow_inf_nan=False)


class LightingAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bucket: Literal["normal", "low_light", "bright_overexposed", "backlit", "uneven_side_lit"] | None = None
    subject_luma: float | None = Field(default=None, ge=0.0, le=255.0, allow_inf_nan=False)
    bg_subject_diff: float | None = Field(default=None, ge=-255.0, le=255.0, allow_inf_nan=False)
    lr_asymmetry: float | None = Field(default=None, ge=0.0, le=255.0, allow_inf_nan=False)
    clipped_dark_pct: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    clipped_bright_pct: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)


class OrientationAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bucket: Literal["front", "slight_left", "slight_right", "turned_left", "turned_right"] | None = None
    yaw_deg_est: float | None = Field(default=None, ge=-180.0, le=180.0, allow_inf_nan=False)
    relative_roll_deg: float | None = Field(default=None, ge=-180.0, le=180.0, allow_inf_nan=False)


class BackgroundAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bucket: Literal["plain", "moderate", "cluttered"] | None = None
    edge_density: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    fg_bg_contrast: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)


class VisibilityAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hand_ratio: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    shoulder_ratio: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    face_ratio: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    edge_clipping_ratio: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)


class DeviceAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Literal["mobile", "tablet", "desktop"] | None = None
    facing_mode: Literal["user", "environment", "unknown"] | None = None


class QualityAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tier: Literal["high", "acceptable", "challenging_usable", "needs_review"] | None = None
    flags: list[AssessmentFlag] = Field(default_factory=list, max_length=12)


class ClientAssessmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal["dataset.assessment.v1"] = ASSESSMENT_SCHEMA_VERSION
    analyzer_version: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    status: Literal["measured", "partial", "unavailable"]
    fallback_reason: Literal[
        "model_loading",
        "low_end_device",
        "worker_error",
        "unsupported",
        "no_pose_detected",
        "preview_timeout",
    ] | None = None
    frames_analyzed: int = Field(default=0, ge=0, le=60)
    delegate: Literal["GPU", "CPU", "none"] | None = None
    distance: DistanceAssessment | None = None
    lighting: LightingAssessment | None = None
    orientation: OrientationAssessment | None = None
    background: BackgroundAssessment | None = None
    visibility: VisibilityAssessment | None = None
    device: DeviceAssessment | None = None
    quality: QualityAssessment | None = None

    @model_validator(mode="after")
    def validate_consistency_and_size(self):
        # Single source of truth: client computes advisory quality_tier; server validates enum
        # and enforces that unavailable assessments never claim a quality_tier.
        if self.status == "unavailable" and self.quality is not None and self.quality.tier is not None:
            raise ValueError("Unavailable client assessment cannot declare a quality tier.")
        encoded = json.dumps(
            self.model_dump(mode="json", exclude_none=True),
            separators=(",", ":"),
        ).encode("utf-8")
        if len(encoded) > MAX_CLIENT_ASSESSMENT_BYTES:
            raise ValueError("Client assessment exceeds 2048 bytes.")
        return self


def flatten_assessment_for_row(assessment: ClientAssessmentInput | None) -> dict:
    """Map validated advisory client assessment onto lean DB columns (always bounded)."""
    if assessment is None:
        return {"assessment_schema_version": ASSESSMENT_SCHEMA_VERSION}

    def _round3(val: float | None) -> float | None:
        return None if val is None else round(val, 3)

    quality_tier = None if assessment.status == "unavailable" else (
        assessment.quality.tier if assessment.quality else None
    )
    metrics: dict = {
        "analyzer_version": assessment.analyzer_version,
        "frames_analyzed": assessment.frames_analyzed,
    }
    if assessment.fallback_reason is not None:
        metrics["fallback_reason"] = assessment.fallback_reason
    if assessment.delegate is not None:
        metrics["delegate"] = assessment.delegate
    if assessment.distance and assessment.distance.shoulder_width_ratio is not None:
        metrics["shoulder_width_ratio"] = round(assessment.distance.shoulder_width_ratio, 4)
    if assessment.lighting:
        light_raw = assessment.lighting.model_dump(mode="json", exclude={"bucket"}, exclude_none=True)
        if light_raw:
            metrics["lighting"] = light_raw
    if assessment.orientation:
        orient_raw = assessment.orientation.model_dump(mode="json", exclude={"bucket"}, exclude_none=True)
        if orient_raw:
            metrics["orientation"] = orient_raw
    if assessment.background:
        bg_raw = assessment.background.model_dump(mode="json", exclude={"bucket"}, exclude_none=True)
        if bg_raw:
            metrics["background"] = bg_raw
    if assessment.visibility:
        if assessment.visibility.face_ratio is not None:
            metrics["face_visibility_ratio"] = _round3(assessment.visibility.face_ratio)
        if assessment.visibility.edge_clipping_ratio is not None:
            metrics["edge_clipping_ratio"] = _round3(assessment.visibility.edge_clipping_ratio)
    if assessment.device and assessment.device.facing_mode is not None:
        metrics["facing_mode"] = assessment.device.facing_mode
    if assessment.quality and assessment.quality.flags:
        metrics["flags"] = list(assessment.quality.flags)

    return {
        "assessment_schema_version": assessment.schema_version,
        "client_assessment_status": assessment.status,
        "distance_bucket": assessment.distance.bucket if assessment.distance else None,
        "lighting_bucket": assessment.lighting.bucket if assessment.lighting else None,
        "orientation_bucket": assessment.orientation.bucket if assessment.orientation else None,
        "background_bucket": assessment.background.bucket if assessment.background else None,
        "device_category": assessment.device.category if assessment.device else None,
        "quality_tier": quality_tier,
        "hand_visibility_ratio": _round3(assessment.visibility.hand_ratio) if assessment.visibility else None,
        "shoulder_visibility_ratio": _round3(assessment.visibility.shoulder_ratio) if assessment.visibility else None,
        "client_assessment_metrics": metrics,
    }


class ContributionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    proposed_label_id: UUID | None = None
    proposed_label_text: str | None = Field(default=None, min_length=1, max_length=160)
    consent: bool
    consent_version: str = Field(min_length=1, max_length=100)
    recognition_event_id: UUID | None = None
    recording_session_id: UUID | None = None
    client_assessment: ClientAssessmentInput | None = None

    @model_validator(mode="after")
    def complete(self):
        if not self.consent or not self.consent_version.strip():
            raise ValueError("Persetujuan penggunaan data wajib diberikan.")
        if self.proposed_label_text is not None:
            self.proposed_label_text = self.proposed_label_text.strip()
        if not self.proposed_label_id and not self.proposed_label_text:
            raise ValueError("Pilih label atau isi usulan label.")
        return self


class VideoPolicy(BaseModel):
    id: UUID
    version: str
    min_duration_ms: int = Field(gt=0)
    max_duration_ms: int = Field(gt=0)
    min_short_side_px: int = Field(gt=0)
    max_long_side_px: int = Field(gt=0)
    max_size_bytes: int = Field(gt=0)
    allowed_mime_types: list[str] = Field(min_length=1)
    min_size_bytes: int = Field(default=0, ge=0)
    recommended_duration_ms: int | None = Field(default=None, gt=0)
    countdown_seconds: int | None = Field(default=None, ge=0, le=10)
    recording_width: int | None = Field(default=None, gt=0)
    recording_height: int | None = Field(default=None, gt=0)
    recording_fps: int | None = Field(default=None, ge=1, le=60)
    recording_video_bits_per_second: int | None = Field(default=None, gt=0)
    review_target_days: int = Field(default=7, ge=1, le=60)
    consent_version: str | None = None
    consent_text: str | None = None

    @model_validator(mode="after")
    def ordered(self):
        if (self.min_duration_ms > self.max_duration_ms or self.min_short_side_px > self.max_long_side_px
                or self.min_size_bytes > self.max_size_bytes
                or (self.recommended_duration_ms is not None and not self.min_duration_ms <= self.recommended_duration_ms <= self.max_duration_ms)):
            raise ValueError("Policy inconsistent")
        return self


class ContributionReviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(gt=0)
    decision: Literal["APPROVED", "REJECTED"]
    final_label_id: UUID | None = None
    reason: str | None = Field(default=None, max_length=2000)
    final_label_text: str | None = Field(default=None, min_length=1, max_length=160)

    @model_validator(mode="after")
    def complete(self):
        self.reason = self.reason.strip() if self.reason else None
        self.final_label_text = self.final_label_text.strip() if self.final_label_text else None
        if self.decision == "REJECTED" and (not self.reason or self.final_label_id is not None or self.final_label_text):
            raise ValueError("Alasan penolakan wajib diisi; label final tidak boleh diberikan.")
        if self.decision == "APPROVED" and (bool(self.final_label_id) == bool(self.final_label_text)):
            raise ValueError("Persetujuan wajib memilih label final.")
        return self


class ContributionProposedLabelUpdateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(gt=0)
    proposed_label_id: UUID | None = None
    proposed_label_text: str | None = Field(default=None, min_length=1, max_length=160)

    @model_validator(mode="after")
    def one_proposal(self):
        self.proposed_label_text = self.proposed_label_text.strip() if self.proposed_label_text else None
        if bool(self.proposed_label_id) == bool(self.proposed_label_text):
            raise ValueError("Pilih satu label katalog aktif atau tulis kata usulan baru.")
        return self


class CuratorGrantInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=254)
    qualification_note: str = Field(min_length=1, max_length=2000)

    @model_validator(mode="after")
    def complete(self):
        self.email = self.email.strip().lower()
        self.qualification_note = self.qualification_note.strip()
        if "@" not in self.email or not self.qualification_note:
            raise ValueError("Email dan catatan kompetensi wajib diisi.")
        return self


class CuratorRevokeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_granted_at: datetime


class DatasetExportCreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    contribution_ids: list[UUID] = Field(min_length=1, max_length=50)
    purge_raw_on_verify: bool = True

    @model_validator(mode="after")
    def unique_ids(self):
        if len(set(self.contribution_ids)) != len(self.contribution_ids):
            raise ValueError("Daftar kontribusi untuk ekspor tidak boleh mengandung duplikat.")
        return self


class DirectUploadInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    metadata: ContributionInput
    source_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    size_bytes: int = Field(gt=0)
    mime_type: Literal["video/webm", "video/mp4", "video/avi", "video/x-msvideo"]


class DirectUploadCompleteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    receipt: str = Field(min_length=64, max_length=12000)
