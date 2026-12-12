# Signify AI Deployment Guide

## Recommended Production Shape

- App hosting: Vercel, root directory `apps/frontend`.
- Inference: YOLO11n exported to ONNX and executed in the browser with ONNX Runtime Web.
- Model assets: public, versioned static files under `apps/frontend/public/models/bisindo-yolo11n/v1/`.
- Runtime assets: ONNX Runtime WebAssembly files under `apps/frontend/public/ort/`.
- Auth and database: hosted Supabase project.
- Inference backend: not required for browser-based recognition.
- Dataset backend: separate Linux service for video validation and ingestion; see [Dataset production](#dataset-production).

There is no production FastAPI inference service in this browser-only shape. The
browser downloads `best.onnx`, captures webcam frames locally, runs inference on
device, and persists user data through Supabase.

## Public Model Artifact

The ONNX model is public by design. Anyone with browser access can download:

```text
/models/bisindo-yolo11n/v1/best.onnx
```

Current artifact:

```text
source: models/exports/bisindo_yolo/best.pt
export: apps/frontend/public/models/bisindo-yolo11n/v1/best.onnx
sha256: 259b08a8ba30ebd7e94ac48e533ccb97ac831501723c8edd4041b1e7cb213929
input: images [1, 3, 640, 640]
output: output0 [1, 30, 8400]
```

Re-export command:

```bash
conda run -n signify-yolo yolo export \
  model=models/exports/bisindo_yolo/best.pt \
  format=onnx \
  imgsz=640 \
  batch=1 \
  dynamic=False \
  nms=False \
  simplify=True
```

After export, copy the artifact into the frontend public model version:

```bash
cp models/exports/bisindo_yolo/best.onnx \
  apps/frontend/public/models/bisindo-yolo11n/v1/best.onnx
```

Model replacement flow:

```text
best.pt -> best.onnx -> apps/frontend/public/models/.../best.onnx
```

After copying the ONNX artifact, validate the browser inference path. Run the
legacy backend only when you want a local `.pt` comparison or contract test.

## Required Vercel Environment Variables

Set these in Vercel Project Settings for Preview and Production:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
```

Do not set `NEXT_PUBLIC_API_URL` for production browser inference. Do not place
`SUPABASE_JWT_SECRET` in Vercel frontend env variables.

If you create a local experiment that talks to `apps/backend`, keep it outside
the production translate/practice path and use a clearly named variable such as
`NEXT_PUBLIC_LEGACY_API_URL`. That variable is not required for Vercel.

## Frontend-only Vercel deployment

For the app with dataset contributions, follow the [dataset production deployment](#dataset-production). Its Next.js service also builds from `apps/frontend`.

1. Import the Git repository into Vercel.
2. Set Root Directory to `apps/frontend`.
3. Keep the framework preset as Next.js.
4. Let Vercel use the committed `pnpm-lock.yaml`; build command remains `pnpm build`.
5. Deploy a Preview first.
6. Validate camera permission and model loading on HTTPS.
7. Promote the validated Preview to Production.

The app serves the versioned ONNX and ORT WASM assets with immutable cache
headers. The model manifest is served with short cache headers so future model
versions can be discovered without forcing users to clear browser cache.

## Local Verification

Frontend only:

```bash
cd apps/frontend
pnpm install --frozen-lockfile
pnpm --filter frontend dev
```

Quality gates:

```bash
cd apps/frontend
pnpm --filter frontend lint
pnpm --filter frontend typecheck
pnpm --filter frontend test
pnpm --filter frontend build
pnpm --filter frontend test:e2e
```

Manual browser checks on a Vercel Preview:

- `/translate` requests camera access and starts detection.
- DevTools Network shows no calls to `/api/v1/translate/predict`.
- The browser downloads `/models/bisindo-yolo11n/v1/best.onnx` and `/ort/*.wasm`.
- Detections update the translate and practice UI.
- Translation history and practice stats still persist through Supabase.
- Reloading the page reuses cached model/runtime assets.

## Legacy Backend

The legacy inference backend remains useful for parity checks and experiments.
The separate dataset_main.py entrypoint is required for dataset contributions.

If a future requirement says the model must remain private, this architecture is
not sufficient; inference must move back to a server-side runtime.

Run it locally only when needed:

```bash
conda activate signify-backend
uvicorn apps.backend.main:app --host 0.0.0.0 --port 8000 --reload
```

## Dataset production

Signify AI runs on Vercel and the existing hosted Supabase project, without Render.
Root vercel.json deploys Next.js (apps/frontend) and the Dataset API container
(apps/backend/Dockerfile.vercel) in one project. Browser recognition stays on device.
Vercel Services and Container Runtime are currently Beta.

### Terminal deployment

Run the multi-service deployment script from the repository root so Vercel can read both service definitions. Keep the project Root Directory at the repository level and the Next.js service root at `apps/frontend`. Run `pnpm build` in `apps/frontend` for local verification. On a Preview deployment, check the generated CSS under `/_next/static/`, the light and dark logos, and the dataset API before promoting to production.

~~~bash
npx vercel@latest link
npx supabase@latest link --project-ref bnhgeaydieqttntxsjvs
npx supabase@latest migration list --remote
npx supabase@latest db push --dry-run
npx supabase@latest db push
~~~

Migrations end at 20261208095000_dataset_curator_pipeline.sql. Never reset production.
Git push does not apply hosted migrations.

Set these **server-only** Vercel variables for Preview and Production:

- DATASET_ENVIRONMENT=production
- DATASET_EXECUTION_MODE=serverless
- DATASET_SUPABASE_URL for the same project used by frontend Auth
- DATASET_ANON_KEY and DATASET_SERVICE_ROLE_KEY
- stable random DATASET_IDEMPOTENCY_SECRET and DATASET_WORKER_SECRET (at least 32 characters)
- DATASET_WORKER_ENABLED=false
- DATASET_WORK_DIR=/tmp/signify-dataset
- DATASET_ALLOWED_ORIGINS=["https://signifygesture.me"]

Keep existing NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.
Leave NEXT_PUBLIC_DATASET_API_URL unset: routing uses the same origin.
Set NEXT_PUBLIC_DATASET_LOCAL=false and NEXT_PUBLIC_ALLOW_LOCAL_API_IN_DEV=false.
ES256/RS256 uses the project's JWKS; legacy HS256 needs DATASET_JWT_HS256_SECRET.

Use interactive secret entry; never paste keys into source, public env, logs, or chat:

~~~bash
npx vercel@latest env add DATASET_SERVICE_ROLE_KEY production
npx vercel@latest env add DATASET_WORKER_SECRET production
bash scripts/deploy-vercel.sh staging
CONFIRM_PROD_DEPLOY=1 bash scripts/deploy-vercel.sh production
~~~

The manual GitHub workflow needs VERCEL_TOKEN, VERCEL_ORG_ID, and VERCEL_PROJECT_ID
repository secrets. Existing Vercel Git integration can also deploy root config.

### Shared policy and roles

The dataset_video_policies table supplies frontend/backend capture targets, acceptance
limits, consent, and the seven **calendar-day** review target. Capture targets 1280×720
at 30 FPS; acceptance requires short side ≥360 px and long side ≤1920 px.
Duration is 3–7 seconds (5 recommended), countdown 3 seconds, size 0.5–20 MiB,
formats WebM/MP4. Backend validation is authoritative. Consent starts unchecked and
records user, contribution, version, and server timestamp.

Only user and curator roles exist. Curators keep ordinary user features and receive
/curator and /curator/dataset in the same sidebar/layout. Role management happens
through the database; see [the role guide](Akses_Kurator_Supabase.md).

On a fresh database, assign a real curator then activate the approved policy as
an operator:

~~~sql
select private.dataset_activate_approved_policy('CURATOR_USER_UUID'::uuid);
~~~

### Durable processing

Video bytes upload directly to private Supabase Storage using a signed URL.
Completion verifies checksum and actual media in temporary /tmp storage.
Signed receipts, deterministic IDs, and database state support cold-start retries;
production does not depend on filesystem journals.

Approval atomically queues preprocessing. Supabase pg_net calls one authenticated
Vercel worker request; pg_cron recovers queued/expired work every minute, sending
no HTTP request for an empty queue. A database lease prevents parallel workers.

After the API is healthy, call service-role-only dataset_configure_serverless_worker
from a trusted terminal tool: p_url=https://signifygesture.me/api/internal/dataset-worker,
p_secret equals Vercel DATASET_WORKER_SECRET, p_enabled=true.
Never expose the secret in browser code, logs, or saved SQL files.
The private runtime table is disabled until configured.

### Verification and immediate demonstration

~~~bash
curl -fsS https://signifygesture.me/health
# Must return 401 without authentication:
curl -s -o /dev/null -w '%{http_code}\n' https://signifygesture.me/api/v1/dataset/labels
~~~

Upload a five-second contribution with explicit consent. As curator, open
**Panel kurasi video**, assign the final label, and approve immediately.
Open **Preprocessing & ekspor dataset**, wait for READY, select active APPROVED +
READY candidates, and start manual export. A verified ZIP permits raw purge.
Preprocessing/export failure retains raw video for retry.
Seven days is a review target, never a waiting period or fixed review schedule.

Development uses the same migrations and central policy. For a real local smoke test:

~~~bash
docker build -f apps/backend/Dockerfile.vercel -t signify-dataset-vercel:test apps/backend
apps/backend/.venv-dataset/bin/python apps/backend/scripts/check_dataset_serverless_local.py
~~~

The script creates synthetic local accounts/video only on loopback Supabase,
checks upload → approval → preprocessing → verified export → raw purge,
and refuses to consume unrelated queued work.
