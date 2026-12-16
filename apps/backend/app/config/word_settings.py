"""Independent word-service configuration; training never uses these device defaults."""
import os
from pathlib import Path
from typing import Literal
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from .dataset_settings import validated_origin

BACKEND = Path(__file__).resolve().parents[2]
ROOT = BACKEND.parents[1]


class WordSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="WORD_", env_file=BACKEND / ".env.words.local",
                                      extra="ignore", hide_input_in_errors=True)
    environment: Literal["local", "production"] = "local"
    supabase_url: str = "http://127.0.0.1:55431"
    anon_key: SecretStr = SecretStr("")
    service_role_key: SecretStr = SecretStr("")
    jwt_hs256_secret: SecretStr = SecretStr("")
    upstream_timeout_seconds: float = Field(default=10, gt=0, le=60)
    allowed_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"])
    artifact_dir: Path = ROOT / "models/words/temporal-v3-bigru"
    inference_device: str = "cpu"
    event_store: Literal["sqlite", "supabase"] = "sqlite"
    sqlite_path: Path = BACKEND / ".word-runtime/events.sqlite3"
    max_body_bytes: int = Field(default=524288, ge=1024, le=1048576)
    inference_timeout_seconds: float = Field(default=5, gt=0, le=30)
    max_parallel_inference: int = Field(default=1, ge=1, le=4)
    allow_hosted_supabase_in_local: bool = False

    @classmethod
    def settings_customise_sources(cls, settings_cls, init_settings, env_settings, dotenv_settings, file_secret_settings):
        mode = init_settings.init_kwargs.get("environment", os.getenv("WORD_ENVIRONMENT", "local"))
        return ((init_settings, env_settings, file_secret_settings) if mode == "production"
                else (init_settings, env_settings, dotenv_settings, file_secret_settings))

    @model_validator(mode="after")
    def validate_environment(self):
        production = self.environment == "production"
        hosted_supabase = production or self.allow_hosted_supabase_in_local
        self.supabase_url = validated_origin(self.supabase_url, local=not hosted_supabase)
        if not self.allowed_origins:
            raise ValueError("Explicit frontend origins are required.")
        if production:
            self.allowed_origins = [validated_origin(origin, local=False) for origin in self.allowed_origins]
            if self.event_store != "supabase" or not self.service_role_key.get_secret_value() or not self.anon_key.get_secret_value():
                raise ValueError("Production requires Supabase event storage and explicit server/public keys.")
        else:
            if any(o not in ("http://localhost:3000", "http://127.0.0.1:3000") for o in self.allowed_origins):
                raise ValueError("Use loopback frontend origins in local mode.")
            if (self.allow_hosted_supabase_in_local or self.event_store == "supabase") and (
                not self.service_role_key.get_secret_value() or not self.anon_key.get_secret_value()
            ):
                raise ValueError("Supabase event storage in local mode requires explicit server and public keys.")
        if self.inference_device != "cpu" and not self.inference_device.startswith("cuda:"):
            raise ValueError("Use cpu or an explicit CUDA device for inference.")
        return self

    @property
    def issuer(self):
        return self.supabase_url + "/auth/v1"

