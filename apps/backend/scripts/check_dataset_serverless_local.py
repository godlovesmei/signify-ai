"""Exercise the complete serverless flow against loopback Supabase only.

Creates clearly marked synthetic local accounts/data. Never accepts a hosted URL.
Requires the local Supabase containers and image signify-dataset-vercel:test.
"""
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID, uuid4
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import tempfile
import time

import httpx

ROOT = Path(__file__).resolve().parents[3]
BASE = "http://127.0.0.1:55431"
API = "http://127.0.0.1:8002"
DB = "supabase_db_signify-supabase-local"
WORK = Path("/tmp/signify-production-deploy")
assert urlsplit(BASE).hostname == "127.0.0.1" and urlsplit(API).hostname == "127.0.0.1"


def command(args, **kwargs):
    result = subprocess.run(args, capture_output=True, text=True, **kwargs)
    if result.returncode:
        raise RuntimeError("Local command failed: " + args[0] + " " + result.stderr[-500:])
    return result.stdout


def sql(statement):
    return command(["docker", "exec", DB, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atc", statement])


def environment(name):
    info = json.loads(command(["docker", "inspect", name]))[0]
    return dict(item.split("=", 1) for item in info["Config"]["Env"] if "=" in item)


def checked(response, allowed=(200, 201)):
    if response.status_code not in allowed:
        try:
            body = response.json()
            error = body.get("error", {})
            code = error.get("code", "request_failed") if isinstance(error, dict) else body.get("code", "request_failed")
        except ValueError:
            code = "non_json_response"
        raise RuntimeError(f"Local request failed: HTTP {response.status_code}, code={code}")
    return response


def main():
    WORK.mkdir(mode=0o700, exist_ok=True)
    pending = int(sql("select (select count(*) from public.dataset_preprocessing_jobs where status in ('QUEUED','PROCESSING')) + (select count(*) from public.dataset_exports where processing_state in ('QUEUED','PROCESSING')) + (select count(*) from public.dataset_contributions where raw_retention_state='PURGE_PENDING');").strip())
    if pending:
        raise RuntimeError("Local queue contains other work; refuse to process unrelated contributions.")
    studio = environment("supabase_studio_signify-supabase-local")
    anon, service = studio["SUPABASE_ANON_KEY"], studio["SUPABASE_SERVICE_KEY"]
    auth = environment("supabase_auth_signify-supabase-local")
    worker_secret = secrets.token_hex(32)
    values = {
        "DATASET_ENVIRONMENT": "local", "DATASET_EXECUTION_MODE": "serverless",
        "DATASET_WORKER_ENABLED": "false", "DATASET_WORK_DIR": "/tmp/signify-dataset",
        "DATASET_SUPABASE_URL": BASE, "DATASET_ANON_KEY": anon, "DATASET_SERVICE_ROLE_KEY": service,
        "DATASET_IDEMPOTENCY_SECRET": secrets.token_hex(32), "DATASET_WORKER_SECRET": worker_secret,
        "DATASET_JWT_HS256_SECRET": auth.get("GOTRUE_JWT_SECRET", ""),
        "DATASET_ALLOWED_ORIGINS": '["http://localhost:3000"]',
    }
    env_path = WORK / "local-server.env"
    env_path.write_text("".join(k + "=" + v + "\n" for k, v in values.items()))
    os.chmod(env_path, 0o600)
    # Docker Desktop's host network is separate from WSL localhost. This
    # transport hook only changes the network address of the real local Kong;
    # public URLs, JWT issuer, Storage, database and all validation stay real.
    bootstrap = WORK / "local-server.py"
    bootstrap.write_text("""import httpx
import uvicorn
from dataset_main import app
def local_kong(request):
    if request.url.host != '127.0.0.1' or request.url.port != 55431:
        raise RuntimeError('Unexpected local smoke-test upstream')
    request.url = request.url.copy_with(host='supabase_kong_signify-supabase-local', port=8000)
app.state.dataset_gateway.client.event_hooks['request'].append(local_kong)
uvicorn.run(app, host='0.0.0.0', port=8002, access_log=False)
""")
    name = "signify-dataset-vercel-check-" + uuid4().hex[:8]
    container = command([
        "docker", "run", "--rm", "-d", "--name", name, "--network", "signify-local-only", "-p", "127.0.0.1:8002:8002",
        "--memory", "2g", "--cpus", "1", "--env-file", str(env_path),
        "-v", str(ROOT / "apps/backend/app") + ":/app/app:ro",
        "-v", str(bootstrap) + ":/app/local-server.py:ro",
        "signify-dataset-vercel:test", "python", "/app/local-server.py",
    ]).strip()
    try:
        with httpx.Client(timeout=120, trust_env=False) as client:
            for attempt in range(30):
                try:
                    if client.get(API + "/health", timeout=3).status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                time.sleep(1)
            else:
                raise RuntimeError("Local serverless API did not start.")
            print("Local API ready; checking real Auth and private Storage.", flush=True)
            users = {}
            for role in ["user", "curator"]:
                email = "serverless-" + role + "-" + uuid4().hex[:10] + "@example.invalid"
                password = secrets.token_urlsafe(24)
                created = checked(client.post(BASE + "/auth/v1/admin/users",
                    headers={"apikey": service, "Authorization": "Bearer " + service},
                    json={"email": email, "password": password, "email_confirm": True})).json()
                uid = str(UUID(created["id"]))
                sql("update public.profiles set role='" + role + "' where user_id='" + uid + "'::uuid;")
                login = checked(client.post(BASE + "/auth/v1/token?grant_type=password",
                    headers={"apikey": anon}, json={"email": email, "password": password})).json()
                users[role] = {"id": uid, "email": email, "password": password, "token": login["access_token"]}
            demo_path = WORK / "local-demo-accounts.json"
            demo_path.write_text(json.dumps({role: {k: v for k, v in user.items() if k != "token"} for role, user in users.items()}))
            os.chmod(demo_path, 0o600)
            print("Synthetic local roles ready.", flush=True)
            headers = {"Authorization": "Bearer " + users["user"]["token"]}
            policy = checked(client.get(API + "/api/v1/dataset/video-policy", headers=headers)).json()
            assert (policy["min_duration_ms"], policy["max_duration_ms"], policy["min_size_bytes"], policy["max_size_bytes"]) == (3000, 7000, 524288, 20971520)
            assert (policy["recording_width"], policy["recording_height"], policy["recording_fps"], policy["countdown_seconds"]) == (1280, 720, 30, 3)
            assert policy["consent_version"] == "dataset-consent-v1"
            with tempfile.TemporaryDirectory(prefix="signify-video-check-") as directory:
                source = Path(directory) / "source.webm"
                ffmpeg = shutil.which("ffmpeg")
                if not ffmpeg:
                    raise RuntimeError("Local FFmpeg is required to generate a synthetic clip.")
                command([ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30",
                         "-t", "5", "-c:v", "libvpx-vp9", "-b:v", "2500k", "-threads", "1",
                         "-deadline", "realtime", str(source)])
                content = source.read_bytes()
            assert 524288 <= len(content) <= 20971520
            print("Synthetic 720p/30 FPS clip generated.", flush=True)
            label = "Synthetic serverless verification " + uuid4().hex[:8]
            metadata = {"proposed_label_text": label, "consent": True, "consent_version": policy["consent_version"]}
            key = uuid4().hex
            data = {"metadata": metadata, "source_sha256": hashlib.sha256(content).hexdigest(),
                    "size_bytes": len(content), "mime_type": "video/webm"}
            prepare = checked(client.post(API + "/api/v1/contribution-uploads",
                              headers={**headers, "Idempotency-Key": key}, json=data)).json()
            assert prepare["upload_url"].startswith(BASE + "/storage/v1/object/upload/sign/")
            checked(client.put(prepare["upload_url"], headers={"apikey": anon, "Content-Type": "video/webm"}, content=content))
            completed = checked(client.post(API + "/api/v1/contribution-uploads/complete", headers=headers,
                                           json={"receipt": prepare["receipt"]})).json()
            cid = completed["contribution"]["id"]
            assert completed["contribution"]["status"] == "PENDING"
            assert completed["contribution"]["consented_at"]
            replay = checked(client.post(API + "/api/v1/contribution-uploads", headers={**headers, "Idempotency-Key": key}, json=data)).json()
            assert replay["replayed"] is True and replay["contribution"]["id"] == cid
            print("Private upload validated and idempotent replay verified.", flush=True)
            curation = {"Authorization": "Bearer " + users["curator"]["token"]}
            reviewed = checked(client.post(API + "/api/v1/dataset/reviews/" + cid, headers=curation,
                json={"expected_revision": 1, "decision": "APPROVED", "final_label_text": label})).json()
            assert reviewed["preprocessing_status"] == "QUEUED"
            worker_headers = {"Authorization": "Bearer " + worker_secret}
            checked(client.post(API + "/api/internal/dataset-worker", headers=worker_headers))
            detail = checked(client.get(API + "/api/v1/contributions/" + cid, headers=headers)).json()
            assert detail["preprocessing"]["status"] == "READY", detail["preprocessing"].get("error_code")
            print("Immediate curator approval and preprocessing READY verified.", flush=True)
            curator = {"Authorization": "Bearer " + users["curator"]["token"]}
            export = checked(client.post(API + "/api/v1/dataset-exports", headers=curator,
                json={"contribution_ids": [cid], "purge_raw_on_verify": True})).json()
            checked(client.post(API + "/api/internal/dataset-worker", headers=worker_headers))
            finished = checked(client.get(API + "/api/v1/dataset-exports/" + export["id"], headers=curator)).json()
            assert finished["processing_state"] == "READY", finished.get("error_message")
            downloaded = checked(client.get(API + "/api/v1/dataset-exports/" + export["id"] + "/download", headers=curator))
            assert hashlib.sha256(downloaded.content).hexdigest() == finished["archive_sha256"]
            retained = checked(client.get(API + "/api/v1/contributions/" + cid, headers=headers)).json()
            assert retained["raw_retention_state"] == "PURGED"
            assert client.get(API + "/api/v1/contributions/" + cid + "/video", headers=headers).status_code == 410
            result = {"contribution_id": cid, "export_id": export["id"], "policy": policy["version"],
                      "source_size_bytes": len(content), "preprocessing": "READY", "export": "READY",
                      "zip_sha256_verified": True, "raw_retention_state": "PURGED", "review_wait_required": False}
            (WORK / "local-flow-result.json").write_text(json.dumps(result, indent=2))
            print(json.dumps(result), flush=True)
    finally:
        subprocess.run(["docker", "stop", container], capture_output=True)
        env_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
