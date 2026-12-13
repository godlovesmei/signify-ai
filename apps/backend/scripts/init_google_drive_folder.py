#!/usr/bin/env python3
"""Initialize (or idempotently reuse) the Signify AI Google Drive archive folder.

Creates an app-owned folder under the minimal `https://www.googleapis.com/auth/drive.file`
scope so the backend can archive raw videos and prints `GOOGLE_DRIVE_FOLDER_ID` for Vercel.

Credentials are read from environment variables (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`GOOGLE_REFRESH_TOKEN`), an optional `--env-file`, or interactive hidden prompts (never CLI flags).
"""
import argparse
import getpass
import logging
import os
from pathlib import Path
import sys

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config.dataset_settings import DatasetSettings
from app.services.dataset_drive_archive import DatasetDriveArchiver
from app.services.dataset_errors import DatasetError

logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

ALLOWED_ENV_KEYS = frozenset({
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
    "GOOGLE_DRIVE_FOLDER_ID",
})


def _load_google_env_file(env_path: Path) -> dict[str, str]:
    expanded = env_path.expanduser()
    if expanded.is_symlink():
        raise DatasetError(422, "env_file_invalid", "File environment tidak boleh berupa symlink.")
    resolved = expanded.resolve()
    if not resolved.is_file():
        raise DatasetError(422, "env_file_invalid", "File environment tidak ditemukan atau bukan berkas reguler.")
    if resolved.stat().st_size > 1024 * 1024:
        raise DatasetError(422, "env_file_too_large", "Ukuran file environment melebihi batas.")
    loaded: dict[str, str] = {}
    for raw_line in resolved.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key not in ALLOWED_ENV_KEYS:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        loaded[key] = value.strip()
    return loaded


def _resolve_credentials(env_file: Path | None, *, require_folder_id: bool) -> dict[str, str]:
    file_values = _load_google_env_file(env_file) if env_file is not None else {}

    def pick(name: str, *, secret: bool = False, required: bool = True) -> str:
        value = os.environ.get(name, "").strip() or file_values.get(name, "").strip()
        if value:
            return value
        if not required:
            return ""
        if not sys.stdin.isatty():
            raise DatasetError(
                422,
                "missing_credential",
                f"Variabel environment {name} belum diisi.",
            )
        prompt = f"Masukkan {name}: "
        entered = (getpass.getpass(prompt) if secret else input(prompt)).strip()
        if not entered:
            raise DatasetError(422, "missing_credential", f"{name} tidak boleh kosong.")
        return entered

    return {
        "google_client_id": pick("GOOGLE_CLIENT_ID", secret=False, required=True),
        "google_client_secret": pick("GOOGLE_CLIENT_SECRET", secret=True, required=True),
        "google_refresh_token": pick("GOOGLE_REFRESH_TOKEN", secret=True, required=True),
        "google_drive_folder_id": pick("GOOGLE_DRIVE_FOLDER_ID", secret=False, required=require_folder_id),
    }


def run_init(argv: list[str] | None = None, *, transport=None) -> int:
    parser = argparse.ArgumentParser(
        description="Inisialisasi folder root arsip raw video Signify AI di Google Drive (scope drive.file).",
    )
    parser.add_argument(
        "--folder-name",
        default="Signify-AI-Raw-Videos",
        help="Nama folder root yang dibuat di Google Drive (default: Signify-AI-Raw-Videos).",
    )
    parser.add_argument(
        "--env-file",
        type=Path,
        default=None,
        help="Opsional: path ke file .env lokal yang memuat GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN.",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Hanya memverifikasi akses ke GOOGLE_DRIVE_FOLDER_ID yang sudah ada.",
    )
    args = parser.parse_args(argv)

    try:
        creds = _resolve_credentials(args.env_file, require_folder_id=args.verify_only)
        settings = DatasetSettings(
            _env_file=None,
            environment="local",
            supabase_url="http://127.0.0.1:55431",
            allowed_origins=["http://localhost:3000"],
            allow_hosted_supabase_in_local=False,
            **creds,
        )
        archiver = DatasetDriveArchiver(settings, transport=transport)
        try:
            if args.verify_only:
                info = archiver.verify_folder_access()
                status = "Verified existing accessible folder"
            else:
                info = archiver.ensure_root_folder(args.folder_name)
                # Confirm the newly created/found folder is immediately readable under drive.file.
                archiver.verify_folder_access(info.folder_id)
                status = "Created new app-owned folder" if info.created else "Reused existing app-owned folder"
        finally:
            archiver.close()
    except (DatasetError, ValueError) as exc:
        message = exc.message if isinstance(exc, DatasetError) else str(exc)
        print(f"ERROR: {message}", file=sys.stderr)
        return 1

    print(f"Status: {status}")
    print(f"Folder Name: {info.name}")
    print(f"Drive URL: {info.web_view_link}")
    print()
    print("Set this in Vercel Environment Variables (Type: Config):")
    print("  Key:   GOOGLE_DRIVE_FOLDER_ID")
    print(f"  Value: {info.folder_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(run_init())
