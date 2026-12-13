#!/usr/bin/env python3
"""Start one production dataset process; no local-Supabase discovery."""
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

SECRET_FIELD_NAMES = frozenset({
    "anon_key",
    "service_role_key",
    "jwt_hs256_secret",
    "idempotency_secret",
    "worker_secret",
    "google_client_secret",
    "google_refresh_token",
})
SETTINGS_FIELD_RE = re.compile(r'for field "([A-Za-z0-9_]+)"')


class StartupError(RuntimeError):
    """Structured, secret-free startup diagnostic failure."""

    def __init__(self, stage: str, detail: str):
        self.stage = stage
        self.detail = detail
        super().__init__(detail)


def _format_validation_error(exc) -> str:
    parts = []
    for err in exc.errors(include_url=False, include_input=False):
        loc_items = [str(item) for item in err.get("loc", ()) if str(item)]
        field_name = ".".join(loc_items) or "settings"
        err_type = str(err.get("type") or "validation_error")
        if any(item in SECRET_FIELD_NAMES for item in loc_items):
            msg = "missing or invalid secret configuration"
        else:
            msg = str(err.get("msg") or "invalid value").replace("\n", " ").strip()
            if msg.startswith("Value error, "):
                msg = msg[len("Value error, "):]
        parts.append(f"field={field_name} ({err_type}: {msg})")
    return "; ".join(parts) if parts else "settings validation failed"


def _format_settings_error(exc: Exception) -> str:
    match = SETTINGS_FIELD_RE.search(str(exc))
    if match:
        field_name = match.group(1)
        if field_name == "allowed_origins":
            return 'field=allowed_origins (invalid env format; expected JSON array such as ["https://signifygesture.me"])'
        return f"field={field_name} (invalid env format)"
    return f"env parse error ({type(exc).__name__})"


def run_startup_checks():
    """Validate production settings, media tools, writable work_dir, and PORT."""
    os.environ.setdefault("DATASET_ENVIRONMENT", "production")
    from pydantic import ValidationError
    from pydantic_settings import SettingsError
    from app.config.dataset_settings import DatasetSettings

    try:
        settings = DatasetSettings()
    except ValidationError as exc:
        raise StartupError("settings", _format_validation_error(exc)) from None
    except SettingsError as exc:
        raise StartupError("settings", _format_settings_error(exc)) from None
    except ValueError as exc:
        raise StartupError("settings", str(exc).splitlines()[0]) from None

    if settings.environment != "production":
        raise StartupError(
            "environment",
            "DATASET_ENVIRONMENT must be 'production' (use run_dataset_local.py for local development).",
        )

    if os.name != "posix":
        raise StartupError("media_tools", f"POSIX Linux runtime required (detected os.name={os.name}).")
    missing_tools = [tool for tool in (settings.ffmpeg, settings.ffprobe, "prlimit") if not shutil.which(tool)]
    if missing_tools:
        raise StartupError("media_tools", f"missing required executables: {', '.join(missing_tools)}.")

    try:
        settings.work_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        with tempfile.TemporaryFile(dir=settings.work_dir):
            pass
    except OSError as exc:
        raise StartupError(
            "work_dir",
            f"work_dir={settings.work_dir} is not writable ({type(exc).__name__} errno={exc.errno}).",
        ) from None

    raw_port = (os.environ.get("PORT") or "8001").strip()
    try:
        port = int(raw_port)
    except ValueError:
        raise StartupError("port", "PORT must be an integer between 1 and 65535.") from None
    if not 1 <= port <= 65535:
        raise StartupError("port", "PORT must be between 1 and 65535.")

    return settings, port


def format_startup_failure(exc: Exception) -> str:
    if isinstance(exc, StartupError):
        return (
            f"Dataset startup failed [stage={exc.stage}]: {exc.detail} "
            "Check production environment, media tools, and storage. Secret values are suppressed."
        )
    return (
        f"Dataset startup failed [stage=runtime]: {type(exc).__name__}. "
        "Check production environment, media tools, and storage. Secret values are suppressed."
    )


def main():
    settings, port = run_startup_checks()
    drive_status = (
        "enabled" if settings.google_drive_ready
        else "incomplete" if settings.google_drive_any_configured
        else "disabled"
    )
    if "--check" in sys.argv:
        print(
            "Production settings and runtime dependencies are valid; no remote connection made. "
            f"(execution_mode={settings.execution_mode}, work_dir={settings.work_dir}, "
            f"port={port}, drive_archive={drive_status})"
        )
        return
    try:
        import uvicorn
        from dataset_main import app
    except (ValueError, RuntimeError, OSError, ImportError) as exc:
        raise StartupError("app_init", f"failed to initialize FastAPI app ({type(exc).__name__}).") from None

    print(
        f"Dataset startup ready: environment={settings.environment} execution_mode={settings.execution_mode} "
        f"worker_enabled={settings.worker_enabled} work_dir={settings.work_dir} port={port} "
        f"drive_archive={drive_status}",
        flush=True,
    )
    # One process/instance preserves filesystem locks and resource budgets.
    try:
        uvicorn.run(app, host="0.0.0.0", port=port, workers=1, access_log=False)
    except OSError as exc:
        raise StartupError(
            "server",
            f"failed to bind HTTP server on port {port} ({type(exc).__name__} errno={exc.errno}).",
        ) from None


if __name__ == "__main__":
    try:
        main()
    except (StartupError, ValueError, RuntimeError, OSError) as exc:
        print(format_startup_failure(exc), file=sys.stderr)
        sys.exit(1)
