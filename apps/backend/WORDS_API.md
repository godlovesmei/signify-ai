# Temporal BISINDO Words Module (`temporal-v2` + Optional Local Parity API)

Modul pengenalan 40 kata BISINDO (`feature/temporal-words`) terpisah dari `main.py` alfabet dan `dataset_main.py` kontribusi.
Model menerima sekuens landmark 49 titik (`bisindo.xy49.v1` 147 fitur atau `bisindo.xy49.v2` 337 fitur kinematik).
Training hanya CUDA; untuk produksi web, model `temporal-v2` (687 KB ONNX) dijalankan langsung di browser menggunakan `onnxruntime-web` + RPC Supabase `public.word_record_client_event` (tanpa server ML terpisah). `word_main.py` tetap tersedia sebagai server paritas/pengembangan lokal saat `NEXT_PUBLIC_WORDS_INFERENCE_MODE=api`.

## Pipeline v2 dari root repository

```bash
# Recompute fitur kinematik v2 (337-dim, max_gap_ms=350) dari cache landmark temporal_v1
python apps/backend/scripts/words.py recompute-features \
  --source-work data/bisindo_kata/temporal_v1 \
  --target-work data/bisindo_kata/temporal_v2 \
  --feature-version bisindo.xy49.v2

# Training CUDA + augmentasi skeleton + label smoothing + kalibrasi OOD Temperature/Energy
python apps/backend/scripts/words.py train \
  --work data/bisindo_kata/temporal_v2 \
  --output models/words/temporal-v2 \
  --architectures lstm gru mstcn_attn conformer_lite \
  --hidden-size 96 --epochs 120 --batch-size 16 \
  --augment --label-smoothing 0.1 --calibrate-ood --device cuda:0

# Ekspor ONNX browser (< 1 MB) + verifikasi paritas PyTorch vs ORT + fixture TS
python apps/backend/scripts/words.py export-onnx \
  --work data/bisindo_kata/temporal_v2 \
  --artifact models/words/temporal-v2 \
  --output-onnx apps/frontend/public/models/bisindo-words/v2/model.onnx \
  --parity-samples-out apps/frontend/tests/fixtures/word_v2_parity.json

# Evaluasi held-out test sekali pada artefak beku
python apps/backend/scripts/words.py evaluate \
  --work data/bisindo_kata/temporal_v2 \
  --artifact models/words/temporal-v2 --device cuda:0

# Evaluasi OOD nyata terhadap direktori klip .npz non-target (opsional)
python apps/backend/scripts/words.py eval-ood \
  --ood-dir data/bisindo_kata/ood_webcam \
  --artifact models/words/temporal-v2
```

### Ringkasan `temporal-v2` vs `baseline-v1` (dataset 2.000 video, single-signer provisional split)
- **Usable clips**: `1.995 / 2.000` (naik dari `1.918 / 2.000`; `invalid_input` test turun `13 -> 1`).
- **Validation accuracy / macro-F1**: `100.0% / 100.0%` (`280 / 280`).
- **Held-out test accuracy / macro-F1 (usable)**: `99.37% / 99.37%` (`317 / 319`; `Berapa`, `Mandi`, `Pendek`, `Tinggi` seluruhnya `F1 = 1.00`).
- **Final success (semua 320 percobaan test)**: `98.13%` (naik dari `90.63%`), accepted precision `99.68%`.
- **Synthetic OOD false acceptance (743 sampel negatif)**: `5.65%` (turun dari `49.2%`).
- **Artefak browser ONNX**: `687.579` bytes (`apps/frontend/public/models/bisindo-words/v2/model.onnx`), `max_abs_diff = 2.38e-6` terhadap PyTorch, `100%` decision agreement.
- **Migrasi Supabase**: terapkan `20261117090000_temporal_words.sql` diikuti `20261126090000_word_client_event_rpc.sql`.

---

Hasil run GPU awal baseline:
[implementasi 17 November](../../docs/Implementasi_Backend_Temporal_Meiske_2026-11-17.md).
Pipeline offline berada di `training/words`; layanan di `app/words`.

## Environment

Gunakan Python 3.11 dan dependensi `requirements-words.txt` untuk API/training.
Environment lokal yang diperiksa adalah
`/home/meiske/miniconda3/envs/signify-backend/bin/python`, dengan Torch
2.11.0+cu130 dan NVIDIA RTX 4050 Laptop GPU. Itu keadaan mesin saat implementasi,
bukan requirement path untuk mesin lain. Jalankan `check-gpu` di mesin masing-masing.

Ekstraksi dipisahkan karena environment legacy berisi konflik NumPy/TensorFlow:

```bash
python -m venv apps/backend/.venv-word-extraction
apps/backend/.venv-word-extraction/bin/python -m pip install -r apps/backend/requirements-word-extraction.txt
```

MediaPipe Tasks melakukan ekstraksi fitur di CPU pada environment ini. Ini bukan
training classifier. Forward, loss, backward, optimizer, validasi model dan refit
training dijalankan pada CUDA; tidak ada fallback training CPU. Perangkat dan
optimizer steps/peak GPU memory dicatat pada artefak run.

## Pipeline dari root repository

```bash
python apps/backend/scripts/words.py check-gpu
apps/backend/.venv-word-extraction/bin/python apps/backend/scripts/words.py assets
python apps/backend/scripts/words.py prepare --allow-unverified-source-groups
apps/backend/.venv-word-extraction/bin/python apps/backend/scripts/words.py extract --pilot-per-class 2 --workers 4
apps/backend/.venv-word-extraction/bin/python apps/backend/scripts/words.py extract --workers 4
python apps/backend/scripts/words.py train --device cuda:0
python apps/backend/scripts/words.py evaluate --device cuda:0
```

`python` untuk training di atas harus menunjuk environment CUDA yang sudah lolos
`check-gpu`. CLI menolak `--device cpu`, CUDA tidak tersedia, atau kernel CUDA gagal.
Sandbox yang tidak memiliki akses GPU juga ditolak, bukan dialihkan ke CPU.

Default input `data/bisindo_kata/raw_video`; cache dan manifest
`data/bisindo_kata/temporal_v1`; aset resmi MediaPipe
`models/mediapipe-v1`; artefak `models/words/baseline-v1`. Video/weights/cache
tidak masuk Git. Aset memiliki versi URL dan checksum; tracker direset per video.

Sumber dataset Kaggle dan MIT mengikuti keterangan Meiske. Satu pemeraga dan
hubungan take/rekaman induk yang belum diketahui berarti default split harus
ditandai `provisional_same_signer_file_split`, bukan signer-independent.
Flag `--allow-unverified-source-groups` menyatakan keterbatasan ini. Jika induk
diketahui, berikan `--groups groups.json`, mapping path relatif ke group ID.
Semua anggota grup tetap pada subset sama. Manifest bersifat berversi/checksum;
split dilakukan sebelum pembentukan fitur/window/augmentasi.

Dengan 50 video unik per kelas, sasaran bilangan bulat ialah 35 train, 7 validation,
8 test. Pemilihan model/early stop memakai holdout grup **di dalam train**.
Setelah pemilihan, model temporal pemenang di-refit pada seluruh training dengan
jumlah epoch yang dipilih sebelumnya. Mean pooling hanya kontrol, tidak dipilih
sebagai model temporal rilis. Validation luar untuk kebijakan skor; test hanya
dibaca oleh perintah `evaluate` setelah artefak dibekukan. Mengulang test atau
menimpa artefak beku tidak dilakukan otomatis; gunakan versi data/model baru.

Input yang gagal ekstraksi/kualitas disimpan dalam laporan pengecualian dan tidak
disembunyikan dari denominator keberhasilan seluruh percobaan test. Training
gagal bila data layak pada salah satu dari 40 kelas hilang dari subset yang
diperlukan. Checkpoint, manifest, label map, config, seed, GPU, prediksi,
confusion matrix dan metrik tiap kelas tersimpan bersama artefak.

## Kontrak fitur

`bisindo.xy49.v1`: 21 titik tangan Left, 21 Right menurut handedness MediaPipe,
kemudian pose indices `[0,11,12,13,14,15,16]`. Input ialah koordinat xy citra
asli **unmirrored**, mask observasi 0/1 dan timestamp millisecond naik ketat.
Preview mirror tidak mengubah input. Slot/handedness, versi runtime dan hash aset
harus sama dengan config; parity browser/Python masih perlu dibuktikan pada fase frontend.

Backend mengalikan xy dengan ukuran frame asli, memusatkan pada median tengah
bahu dan membagi median jarak bahu satu klip. Sampling 15 Hz mengikuti durasi
asli, maksimal tujuh detik/112 langkah. Padding dipisahkan melalui `lengths`;
mask landmark tidak diperlakukan sebagai mask padding. Celah pendek hanya
diinterpolasi dengan endpoint valid, mask imputasi tetap nol, dan gap panjang
ditolak. Satu tangan sah. Nilai gate dan segmenter merupakan konfigurasi awal
yang belum tervalidasi pada semua kondisi kamera.

## Menjalankan API

Salin `.env.words.local.example` menjadi `.env.words.local`; isi Supabase public
key dan konfigurasi signing JWT yang sesuai project. Autentikasi memakai issuer,
signature/expiry/audience/role, serta validasi sesi melalui Supabase. Tidak ada
bypass auth untuk endpoint word. Default SQLite untuk development tidak membuat
event tersedia di modul dataset Supabase.

```bash
cd apps/backend
python -m uvicorn word_main:app --host 127.0.0.1 --port 8001
```

Production: gunakan `.env.words.production.example`, `WORD_EVENT_STORE=supabase`,
origin HTTPS eksplisit, server/public keys dan path model yang tersedia. Terapkan
migrasi `20261117090000_temporal_words.sql` melalui workflow deployment database
yang dipilih; implementasi ini tidak otomatis memigrasi database remote.

| Endpoint | Auth | Kegunaan |
|---|---|---|
| `GET /health` | Tidak | Liveness serta model/store ready terpisah |
| `GET /ready` | Tidak | 503 sampai model/store/auth configuration siap |
| `GET /api/v1/words/config` | Bearer JWT | Label map, versi/hash fitur/ekstraktor, policy, batas payload dan segmenter |
| `POST /api/v1/words/predict` | Bearer JWT | Satu segmen final → keputusan dan satu event |
| `GET /api/v1/words/events?limit=20&offset=0` | Bearer JWT | Riwayat pemilik dengan pagination |

Payload predict:

```json
{
  "attempt_id": "UUID yang tetap sama pada retry",
  "model_version": "dari config",
  "feature_version": "bisindo.xy49.v1",
  "extractor_id": "SHA-256 identitas ekstraktor dari config",
  "final": true,
  "orientation": "unmirrored",
  "width": 640,
  "height": 480,
  "timestamps_ms": [0, 67],
  "landmarks": "array numerik [N,49,2], bukan string ini",
  "mask": "array 0/1 [N,49], bukan string ini"
}
```

Contoh di atas menjelaskan field/dimensi, bukan sekuens gerak lengkap yang sah.
Batas N=150, body 512 KiB. Shape, NaN/Infinity, timestamp, durasi, versi, orientasi
dan extractor ID diperiksa sebelum model. `user_id` tidak diterima dari body.

Keputusan: `RECOGNIZED` dengan label, `UNRECOGNIZED` dengan label null, atau
`INVALID_INPUT` dengan alasan. Error schema 422, body 413, versi/attempt conflict
409, kapasitas 429, readiness/layanan 503, timeout 504. Error layanan tidak
menghasilkan event kata sukses. Response mencakup confidence, margin, top-k,
quality, waktu model/pemrosesan, event ID dan status policy. Waktu ini **belum**
latensi kamera/endpointing–render browser.

Uniqueness `(user_id,attempt_id)` dan hash payload mencegah duplikasi retry.
Payload berbeda dengan attempt sama ditolak. Request timeout tidak membebaskan
slot model sebelum thread inferensi benar-benar selesai. Konteks kontribusi
`recognition_event_id` diperiksa terhadap owner sebelum penyalinan/validasi video;
FK komposit mengikat event dan owner pada Supabase. NULL tetap sah untuk
kontribusi mandiri. Browser tidak dapat menulis registry/prediksi langsung.

## Status penolakan dan otomatisasi

Artefak awal adalah `experimental`, policy `development_only`. Pencarian memakai
validation known dan prefiks sintetis sebagai diagnostik. Prefiks sintetis bukan
ground truth gerakan tidak lengkap yang sudah disahkan; FAR isyarat asing tetap
null sampai data negatif nyata diuji. Jika kendala validation tidak terpenuhi,
threshold provisional ditandai eksplisit. Tidak ada klaim deteksi universal OOD.

`app/words/segmentation.py` adalah referensi segmenter Python untuk replay dan
port browser tahap berikutnya: prebuffer, motion/hand presence, endpoint pause,
tracking loss, WAIT_REARM, dan attempt baru. Menahan pose diuji tidak berulang;
kata sama dapat diperagakan lagi. Config tersedia melalui API. Integrasi kamera
browser dan validasi stream nyata belum tersedia pada tahap backend ini.

## Pengujian

```bash
python -m pytest apps/backend/tests/words --confcutdir=apps/backend/tests/words -q
node supabase/tests/support/run-dataset-isolated.cjs /tmp/signify-word-db-tests
```

Tes API memakai ASGI dan HTTP upstream mock; tidak menghubungi Supabase nyata.
Unit model di CPU hanya menguji forward/padding, tidak melakukan training.
Suite SQL mereplay migrasi dalam PGlite dengan fixture Auth/Storage; itu bukan
verifikasi deployment remote atau stack Supabase/PostgreSQL 15 lengkap.

Smoke model asli (opsional, dari root repo; menggunakan cache validation dan
SQLite sementara, tanpa jaringan/Supabase nyata):

```bash
WORD_SMOKE_ARTIFACT_DIR="$PWD/models/words/baseline-v1" \
WORD_SMOKE_WORK_DIR="$PWD/data/bisindo_kata/temporal_v1" \
WORD_SMOKE_REPORT=/tmp/signify-word-smoke.json \
python -m pytest apps/backend/tests/words/test_trained_smoke.py --confcutdir=apps/backend/tests/words -q
```
