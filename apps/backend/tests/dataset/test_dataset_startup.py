"""Production startup, Vercel serverless compatibility, and secret-redaction tests."""
from pathlib import Path
import subprocess
import sys
from fastapi.testclient import TestClient
import pytest

from app.config.dataset_settings import DatasetSettings
from dataset_main import create_app


BACKEND_DIR = Path(__file__).resolve().parents[2]
START_SCRIPT = BACKEND_DIR / "scripts" / "start_dataset.py"
ROOT_FOLDER_ID = "1SignifyRootFolderID12345"

SYNTHETIC_SECRETS = (
    "sb_publishable_secret_value_123",
    "sb_secret_service_role_value_456",
    "idempotency-secret-at-least-32-characters-long",
    "worker-secret-at-least-32-characters-long-999",
    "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et-value",
    "1//04-synthetic-google-refresh-token-value",
)


def _make_fake_media_bin(tmp_path: Path) -> Path:
    bindir = tmp_path / "bin"
    bindir.mkdir(parents=True, exist_ok=True)
    for tool in ("ffmpeg", "ffprobe"):
        executable = bindir / tool
        executable.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        executable.chmod(0o755)
    return bindir


def _vercel_prod_env(tmp_path: Path, **overrides: str) -> dict[str, str]:
    bindir = _make_fake_media_bin(tmp_path)
    env = {
        "PATH": f"{bindir}:/usr/bin:/bin",
        "DATASET_ENVIRONMENT": "production",
        "DATASET_EXECUTION_MODE": "serverless",
        "DATASET_WORKER_ENABLED": "false",
        "DATASET_WORK_DIR": str(tmp_path / "signify-dataset"),
        "PORT": "80",
        "DATASET_SUPABASE_URL": "https://project.supabase.co",
        "DATASET_ANON_KEY": SYNTHETIC_SECRETS[0],
        "DATASET_SERVICE_ROLE_KEY": SYNTHETIC_SECRETS[1],
        "DATASET_IDEMPOTENCY_SECRET": SYNTHETIC_SECRETS[2],
        "DATASET_WORKER_SECRET": SYNTHETIC_SECRETS[3],
        "DATASET_ALLOWED_ORIGINS": '["https://signifygesture.me"]',
        "GOOGLE_CLIENT_ID": "123456789012-abc.apps.googleusercontent.com",
        "GOOGLE_CLIENT_SECRET": SYNTHETIC_SECRETS[4],
        "GOOGLE_REFRESH_TOKEN": SYNTHETIC_SECRETS[5],
        "GOOGLE_DRIVE_FOLDER_ID": ROOT_FOLDER_ID,
    }
    env.update(overrides)
    return env


def _run_check(env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(
        [sys.executable, str(START_SCRIPT), "--check"],
        env=env,
        capture_output=True,
        text=True,
        timeout=15,
    )
    combined = result.stdout + "\n" + result.stderr
    for secret in SYNTHETIC_SECRETS:
        assert secret not in combined, "Startup diagnostics leaked a secret value!"
    return result


@pytest.mark.parametrize(
    "folder_input",
    [
        ROOT_FOLDER_ID,
        f'"{ROOT_FOLDER_ID}"',
        f"GOOGLE_DRIVE_FOLDER_ID={ROOT_FOLDER_ID}",
        f"https://drive.google.com/drive/folders/{ROOT_FOLDER_ID}",
        f"https://drive.google.com/drive/u/0/folders/{ROOT_FOLDER_ID}?usp=sharing",
    ],
)
def test_startup_check_succeeds_for_vercel_production_and_normalized_drive_folder(tmp_path, folder_input):
    env = _vercel_prod_env(tmp_path, GOOGLE_DRIVE_FOLDER_ID=folder_input)
    result = _run_check(env)
    assert result.returncode == 0
    assert "drive_archive=enabled" in result.stdout
    assert "execution_mode=serverless" in result.stdout


def test_startup_check_port_handling(tmp_path):
    ok_empty = _run_check(_vercel_prod_env(tmp_path, PORT=""))
    assert ok_empty.returncode == 0
    assert "port=8001" in ok_empty.stdout

    for bad_port in ("abc", "99999", "0"):
        failed = _run_check(_vercel_prod_env(tmp_path, PORT=bad_port))
        assert failed.returncode == 1
        assert "[stage=port]" in failed.stderr


def test_startup_check_diagnoses_settings_failures_without_leaking_secrets(tmp_path):
    bad_folder = _run_check(_vercel_prod_env(tmp_path, GOOGLE_DRIVE_FOLDER_ID="../evil"))
    assert bad_folder.returncode == 1
    assert "[stage=settings]" in bad_folder.stderr
    assert "GOOGLE_DRIVE_FOLDER_ID" in bad_folder.stderr

    bad_origins = _run_check(_vercel_prod_env(tmp_path, DATASET_ALLOWED_ORIGINS="https://signifygesture.me"))
    assert bad_origins.returncode == 1
    assert "[stage=settings]" in bad_origins.stderr
    assert "field=allowed_origins" in bad_origins.stderr

    bad_worker = _run_check(_vercel_prod_env(tmp_path, DATASET_WORKER_ENABLED="true"))
    assert bad_worker.returncode == 1
    assert "[stage=settings]" in bad_worker.stderr

    bad_work_dir_setting = _run_check(_vercel_prod_env(tmp_path, DATASET_WORK_DIR="/var/data/dataset"))
    assert bad_work_dir_setting.returncode == 1
    assert "[stage=settings]" in bad_work_dir_setting.stderr

    short_worker_secret = _run_check(_vercel_prod_env(tmp_path, DATASET_WORKER_SECRET="too-short"))
    assert short_worker_secret.returncode == 1
    assert "[stage=settings]" in short_worker_secret.stderr
    assert "worker secret" in short_worker_secret.stderr
    assert "too-short" not in short_worker_secret.stderr


def test_startup_check_diagnoses_media_tools_and_unwritable_work_dir(tmp_path):
    no_tools = _run_check(_vercel_prod_env(tmp_path, PATH=str(tmp_path / "empty-bin")))
    assert no_tools.returncode == 1
    assert "[stage=media_tools]" in no_tools.stderr
    assert "ffmpeg" in no_tools.stderr

    blocking_file = tmp_path / "not-a-directory"
    blocking_file.write_text("occupied", encoding="utf-8")
    bad_workdir = _run_check(_vercel_prod_env(tmp_path, DATASET_WORK_DIR=str(blocking_file)))
    assert bad_workdir.returncode == 1
    assert "[stage=work_dir]" in bad_workdir.stderr


def test_vercel_production_app_boots_and_reports_drive_enabled(tmp_path, monkeypatch):
    env = _vercel_prod_env(
        tmp_path,
        GOOGLE_DRIVE_FOLDER_ID=f"https://drive.google.com/drive/folders/{ROOT_FOLDER_ID}?usp=sharing",
    )
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    settings = DatasetSettings(_env_file=None)
    assert settings.environment == "production"
    assert settings.execution_mode == "serverless"
    assert settings.google_drive_folder_id == ROOT_FOLDER_ID
    assert settings.google_drive_ready is True

    with TestClient(create_app(settings, start_worker=False)) as client:
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {
            "status": "ok",
            "service": "dataset",
            "local_only": False,
            "drive_archive": "enabled",
        }
