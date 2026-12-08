from datetime import datetime
from uuid import UUID
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator


class ContributionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    proposed_label_id: UUID | None = None
    proposed_label_text: str | None = Field(default=None, min_length=1, max_length=160)
    consent: bool
    consent_version: str = Field(min_length=1, max_length=100)
    recognition_event_id: UUID | None = None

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
