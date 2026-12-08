# Dataset API

API FastAPI terpisah dari inferensi model; tidak mengimpor YOLO/Torch.
Frontend production tetap di Vercel dan database/Auth/Storage di Supabase hosted.
Panduan deployment: [deployment.md](../../docs/deployment.md#dataset-production).

## Production

Next.js dan Dataset API berjalan pada Vercel Services dalam satu project, dengan
Supabase hosted untuk database/Auth/Storage. Dockerfile.vercel menyediakan FFmpeg
dan prlimit. Gunakan DATASET_EXECUTION_MODE=serverless, DATASET_WORKER_ENABLED=false,
dan DATASET_WORK_DIR=/tmp/signify-dataset. Tidak membutuhkan disk persisten.

Production memakai prepare → signed upload privat Supabase → complete.
Signed receipt dan ID database menjaga retry lintas cold start. Backend memverifikasi
hash, ukuran, media, policy, dan consent. Worker satu request dipicu database dan
dipulihkan pg_cron saat antrean berisi pekerjaan; lease mencegah pemrosesan paralel.

Service-role dan worker secret hanya ada di server. JWT pengguna tetap digunakan
pada RLS/RPC. ES256/RS256 memakai JWKS; legacy HS256 memerlukan
DATASET_JWT_HS256_SECRET. Lihat [deployment](../../docs/deployment.md#dataset-production).

## Endpoint

Semua endpoint /api/v1/ memerlukan JWT pengguna, selain preflight OPTIONS.
GET /health melaporkan proses API; tidak membuktikan kesiapan database.

| Endpoint | Kegunaan |
| --- | --- |
| GET /api/v1/dataset/access | Izin akun dan ketersediaan kurator |
| GET /api/v1/dataset/video-policy | Policy video aktif |
| GET /api/v1/dataset/labels | Katalog label aktif |
| POST /api/v1/contribution-uploads | Siapkan signed upload privat dengan metadata/hash/ukuran/MIME dan Idempotency-Key |
| POST /api/v1/contribution-uploads/complete | Finalisasi receipt, verifikasi media dan consent |
| POST /api/v1/contributions | Multipart untuk server development lokal |
| GET /api/v1/contributions | Koleksi pemilik dengan pencarian/pagination |
| GET /api/v1/contributions/summary | Ringkasan koleksi pemilik |
| GET /api/v1/contributions/{id} | Detail yang diizinkan RLS |
| GET /api/v1/contributions/{id}/video | Video privat/pratinjau browser |
| POST /api/v1/contributions/{id}/video-access | Signed URL kompatibilitas |
| GET /api/v1/dataset/review-info | Kesiapan dan target peninjauan (7 hari sejak unggah) |
| GET /api/v1/dataset/review-queue | Antrean kurator beserta penanda keterlambatan 7 hari |
| GET /api/v1/dataset/review-summary | Ringkasan kurasi |
| GET /api/v1/dataset/review-sla-summary | Ringkasan antrean PENDING yang melewati target 7 hari |
| POST /api/v1/dataset/reviews/{id} | Keputusan dengan expected revision (otomatis antre preprocessing saat APPROVED) |
| GET /api/v1/dataset/preprocessing/summary | Ringkasan status preprocessing, ukuran, dan retensi raw (Kurator) |
| GET /api/v1/dataset/preprocessing | Monitoring antrean/hasil preprocessing terpisah dari kurasi (Kurator) |
| POST /api/v1/dataset/preprocessing/{id}/retry | Retry preprocessing gagal oleh Kurator |
| POST /api/v1/dataset-exports | Buat ekspor manual kapan saja untuk item APPROVED + READY (Kurator) |
| GET /api/v1/dataset-exports | Riwayat ekspor dataset dan status verifikasi/retensi (Kurator) |
| GET /api/v1/dataset-exports/{id} | Detail ekspor dan daftar snapshot item (Kurator) |
| GET /api/v1/dataset-exports/{id}/download | Streaming unduh arsip ZIP terverifikasi (Kurator) |

## Preprocessing, retensi raw video, dan Docker lokal 512 MiB

- Setelah kurator menetapkan `APPROVED`, preprocessing berjalan otomatis di worker berurutan (`1` video per waktu) menggunakan `ffmpeg`/`ffprobe` dalam `prlimit` dan Python stdlib (tanpa MediaPipe/OpenCV/Torch).
- Hasil per video dikemas sebagai `preprocessed.tar.gz` (`frames/*.jpg` 15 fps, sisi pendek maks 360 px + `frames.json`) di bucket privat `dataset-preprocessed-artifacts`.
- Raw video tetap disimpan selama kurasi, preprocessing, dan verifikasi ekspor; raw video baru dihapus (`raw_retention_state = 'PURGED'`) setelah preprocessing `READY` dan arsip ekspor `READY` terverifikasi SHA-256.
- Untuk pengujian & demonstrasi lokal dengan batas RAM 512 MiB:

~~~bash
docker compose -f docker-compose.dataset.yml up --build
~~~

Penugasan kurator memakai profiles.role = 'curator'; lihat
[panduan kurator](../../docs/Akses_Kurator_Supabase.md).
RPC pengelolaan grant lama dinonaktifkan oleh migrasi role kurator.

## Pengujian dan development

~~~bash
python -m pytest --confcutdir=tests/dataset tests/dataset -q
~~~

Tes unit menggunakan HTTP mock dan video sintetis. Tes integrasi nyata bersifat
opt-in. Pengujian lokal boleh memakai .env.dataset.local.example atau
scripts/run_dataset_local.py; launcher itu tidak dipakai production.
Development dan production memakai policy terpusat dari migrasi yang sama.

Referensi: [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)
dan [JWT signing keys](https://supabase.com/docs/guides/auth/signing-keys).
