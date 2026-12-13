"""Explicit environments; production never reads the local dotenv file."""
import ipaddress
import os
from pathlib import Path
import re
from typing import Literal
from urllib.parse import urlsplit
from pydantic import AliasChoices, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND = Path(__file__).resolve().parents[2]
DEVELOPMENT_ENV = BACKEND / ".env.dataset.local"
GOOGLE_DRIVE_FOLDER_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,128}$")
GOOGLE_DRIVE_FOLDER_URL_PATH_RE = re.compile(r"^/drive(?:/u/\d+)?/folders/([A-Za-z0-9_-]{10,128})/?$")


def strip_matching_quotes(value: str) -> str:
    cleaned = str(value or "").strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
        return cleaned[1:-1].strip()
    return cleaned


def normalize_google_drive_folder_id(value: str) -> str:
    """Normalize a raw Google Drive folder ID or canonical drive.google.com folder URL."""
    cleaned = strip_matching_quotes(value)
    if not cleaned:
        return ""
    if cleaned.startswith("GOOGLE_DRIVE_FOLDER_ID="):
        cleaned = strip_matching_quotes(cleaned.split("=", 1)[1])
    if not cleaned:
        return ""
    if "://" in cleaned:
        parsed = urlsplit(cleaned)
        if (
            parsed.scheme != "https"
            or (parsed.hostname or "").lower() != "drive.google.com"
            or parsed.port not in (None, 443)
            or parsed.username is not None
            or parsed.password is not None
        ):
            raise ValueError(
                "GOOGLE_DRIVE_FOLDER_ID must be a valid Google Drive folder ID or https://drive.google.com/drive/folders/<id> URL."
            )
        match = GOOGLE_DRIVE_FOLDER_URL_PATH_RE.fullmatch(parsed.path)
        if not match:
            raise ValueError(
                "GOOGLE_DRIVE_FOLDER_ID must be a valid Google Drive folder ID or https://drive.google.com/drive/folders/<id> URL."
            )
        cleaned = match.group(1)
    if not GOOGLE_DRIVE_FOLDER_ID_RE.fullmatch(cleaned):
        raise ValueError(
            "GOOGLE_DRIVE_FOLDER_ID must be a valid Google Drive folder ID or https://drive.google.com/drive/folders/<id> URL."
        )
    return cleaned


def validated_origin(value: str, local: bool) -> str:
    try:
        u = urlsplit(value)
        if (value != value.strip() or u.username or u.password or
                u.path not in ("", "/") or u.query or u.fragment):
            raise ValueError()
        if local:
            if u.scheme != "http" or u.hostname != "127.0.0.1" or not u.port:
                raise ValueError()
        else:
            host = u.hostname or ""
            if (u.scheme != "https" or u.port not in (None, 443) or
                    not re.fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+", host) or
                    host.endswith((".localhost", ".local", ".internal"))):
                raise ValueError()
            try:
                ipaddress.ip_address(host)
            except ValueError:
                pass
            else:
                raise ValueError()
    except ValueError:
        raise ValueError("Use loopback HTTP in local mode or a public HTTPS origin in production.") from None
    return u.scheme + "://" + u.hostname + ((":" + str(u.port)) if local else "")


class DatasetSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="DATASET_", env_file=DEVELOPMENT_ENV, extra="ignore", hide_input_in_errors=True)
    environment: Literal["local", "production"] = "local"
    execution_mode: Literal["server", "serverless"] = "server"
    supabase_url: str = "http://127.0.0.1:55431"
    allowed_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])
    anon_key: SecretStr = SecretStr("")
    service_role_key: SecretStr = SecretStr("")
    jwt_hs256_secret: SecretStr = SecretStr("")
    idempotency_secret: SecretStr = SecretStr("")
    worker_secret: SecretStr = SecretStr("")
    work_dir: Path = BACKEND / ".dataset-runtime"
    ffprobe: str = "ffprobe"
    ffmpeg: str = "ffmpeg"
    process_timeout_seconds: int = Field(default=15, ge=1, le=120)
    process_memory_mib: int = Field(default=1024, ge=128, le=2048)
    max_parallel_uploads: int = Field(default=2, ge=1, le=8)
    upstream_timeout_seconds: float = Field(default=10, gt=0, le=60)
    signed_url_seconds: int = Field(default=60, ge=1, le=300)
    playback_max_bytes: int = Field(default=52428800, ge=1048576, le=104857600)
    review_workflow_ready: bool = True
    review_target_business_days: int = Field(default=7, ge=1, le=60)
    review_target_days: int = Field(default=7, ge=1, le=60)
    allow_hosted_supabase_in_local: bool = False
    preprocess_version: str = "bisindo.frames.v1"
    export_manifest_version: str = "bisindo.frames.v2"
    preprocess_target_fps: int = Field(default=15, ge=5, le=30)
    preprocess_short_side_px: int = Field(default=360, ge=240, le=720)
    preprocess_jpeg_qscale: int = Field(default=6, ge=2, le=15)
    preprocess_min_frames: int = Field(default=15, ge=1, le=60)
    preprocess_max_frames: int = Field(default=150, ge=30, le=300)
    preprocess_max_artifact_bytes: int = Field(default=25 * 1024 * 1024, ge=1048576, le=104857600)
    preprocess_timeout_seconds: int = Field(default=45, ge=5, le=300)
    preprocess_max_attempts: int = Field(default=3, ge=1, le=10)
    export_max_items: int = Field(default=50, ge=1, le=200)
    export_max_archive_bytes: int = Field(default=200 * 1024 * 1024, ge=1048576, le=524288000)
    worker_enabled: bool = True
    worker_poll_interval_seconds: float = Field(default=5.0, gt=0.2, le=60.0)
    worker_lease_seconds: int = Field(default=180, ge=30, le=900)
    export_lease_seconds: int = Field(default=300, ge=60, le=1800)
    google_client_id: str = Field(
        default="",
        validation_alias=AliasChoices("google_client_id", "GOOGLE_CLIENT_ID", "DATASET_GOOGLE_CLIENT_ID"),
    )
    google_client_secret: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("google_client_secret", "GOOGLE_CLIENT_SECRET", "DATASET_GOOGLE_CLIENT_SECRET"),
    )
    google_refresh_token: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("google_refresh_token", "GOOGLE_REFRESH_TOKEN", "DATASET_GOOGLE_REFRESH_TOKEN"),
    )
    google_drive_folder_id: str = Field(
        default="",
        validation_alias=AliasChoices("google_drive_folder_id", "GOOGLE_DRIVE_FOLDER_ID", "DATASET_GOOGLE_DRIVE_FOLDER_ID"),
    )
    google_drive_timeout_seconds: float = Field(default=60.0, gt=0, le=300.0)
    google_drive_upload_chunk_bytes: int = Field(default=4 * 1024 * 1024, ge=256 * 1024, le=16 * 1024 * 1024)

    @classmethod
    def settings_customise_sources(cls, settings_cls, init_settings, env_settings, dotenv_settings, file_secret_settings):
        mode = init_settings.init_kwargs.get("environment", os.environ.get("DATASET_ENVIRONMENT", "local"))
        if mode == "production":
            return init_settings, env_settings, file_secret_settings
        return init_settings, env_settings, dotenv_settings, file_secret_settings

    @model_validator(mode="after")
    def validate_environment(self):
        production = self.environment == "production"
        hosted_supabase = production or self.allow_hosted_supabase_in_local
        self.supabase_url = validated_origin(self.supabase_url, local=not hosted_supabase)
        if not self.allowed_origins:
            raise ValueError("At least one frontend origin is required.")
        if production:
            self.allowed_origins = [validated_origin(origin, local=False) for origin in self.allowed_origins]
            if not self.anon_key.get_secret_value() or not self.service_role_key.get_secret_value():
                raise ValueError("Production Supabase public and server keys are required.")
            if len(self.idempotency_secret.get_secret_value()) < 32:
                raise ValueError("A stable idempotency secret of at least 32 characters is required.")
            if not self.work_dir.is_absolute() or self.work_dir == BACKEND / ".dataset-runtime":
                raise ValueError("Set DATASET_WORK_DIR to an absolute path on persistent storage.")
            if self.execution_mode == "serverless":
                if not self.work_dir.is_relative_to(Path("/tmp")):
                    raise ValueError("Serverless work files must use /tmp; durable state stays in Supabase.")
                if self.worker_enabled or len(self.worker_secret.get_secret_value()) < 32:
                    raise ValueError("Serverless mode requires request-driven jobs and a worker secret.")
        else:
            if any(origin not in ("http://localhost:3000", "http://127.0.0.1:3000") for origin in self.allowed_origins):
                raise ValueError("Local CORS origins must use localhost or loopback port 3000.")
            if self.allow_hosted_supabase_in_local:
                if not self.anon_key.get_secret_value() or not self.service_role_key.get_secret_value():
                    raise ValueError("Hosted Supabase in local mode requires public and server keys.")
                if len(self.idempotency_secret.get_secret_value()) < 32:
                    raise ValueError("A stable idempotency secret of at least 32 characters is required.")
        self.google_client_id = strip_matching_quotes(self.google_client_id)
        self.google_drive_folder_id = normalize_google_drive_folder_id(self.google_drive_folder_id)
        if self.google_drive_upload_chunk_bytes % (256 * 1024) != 0:
            raise ValueError("google_drive_upload_chunk_bytes must be a multiple of 262144 bytes (256 KiB).")
        return self

    @property
    def google_drive_oauth_ready(self) -> bool:
        return bool(
            self.google_client_id
            and strip_matching_quotes(self.google_client_secret.get_secret_value())
            and strip_matching_quotes(self.google_refresh_token.get_secret_value())
        )

    @property
    def google_drive_any_configured(self) -> bool:
        return bool(
            self.google_client_id
            or strip_matching_quotes(self.google_client_secret.get_secret_value())
            or strip_matching_quotes(self.google_refresh_token.get_secret_value())
            or self.google_drive_folder_id
        )

    @property
    def google_drive_ready(self) -> bool:
        return self.google_drive_oauth_ready and bool(self.google_drive_folder_id)

    @property
    def issuer(self) -> str:
        return self.supabase_url + "/auth/v1"
