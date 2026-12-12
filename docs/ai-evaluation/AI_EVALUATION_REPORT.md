# Laporan Pengujian AI End-to-End — Modul 40 Kata BISINDO (`temporal-v2`)

**Tanggal Evaluasi:** 7 Desember 2026  
**Model Aktif:** `temporal-v2` (LSTM 96 hidden, 170.920 parameter, fitur kinematik `bisindo.xy49.v2` 337 dimensi)  
**Artifact Hash:** `54264117d37e33b5eaa2b478e5fc278898bb8abbe5a2cdcac6eaf674bc3d07a1`  
**Runtime Produksi:** 100% Client-Side Browser AI (`@mediapipe/tasks-vision@0.10.21` Web Worker + `AutomaticWordSegmenter` + `onnxruntime-web` WASM, `model.onnx` 687.579 byte)  
**Status Split Dataset:** `provisional_same_signer_file_split` (2.000 video Kaggle, 40 kelas × 50 video, **satu pemeraga**; `signer_independent: false`)

---

## Ringkasan Eksekutif (4 Lapisan Pengujian AI)

| Lapisan Pengujian | Status | Hasil Utama Terverifikasi | Bukti Artefak |
|---|---|---|---|
| **1. Evaluasi Model Offline & Segmenter** | **Selesai (Terverifikasi)** | • Akurasi test (input layak): **99,37%** (`317/319`, CI 95%: 97,74–99,83%)<br>• Macro-F1 (40 kelas): **0,9937**<br>• Final Success (semua 320 percobaan): **98,13%** (`314/320`, CI 95%: 95,97–99,14%)<br>• Accepted Precision: **99,68%** (`314/315`)<br>• Paritas PyTorch ↔ Browser MediaPipe CPU: **100%** (`280/280`)<br>• Paritas PyTorch ↔ Browser ONNX WASM: **100%** (`max_abs_logit_diff = 2,86e-5`)<br>• Stream Sintetis Otomatis (20 stream, 40/40 kelas): Event F1 **0,9694**, Recall **95%**, Precision **98,96%**, Duplicate **1%**, Idle False Commit **0** | [offline_report.json](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/offline_report.json)<br>[stress_report.json](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/stress_report.json)<br>[synthetic_stream_report.json](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/synthetic_stream_report.json)<br>[parity_report_v2_cpu.json](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/parity_report_v2_cpu.json) |
| **2. Ketahanan & Kasus Tepi (Robustness)** | **Stress-Test Sintetis Selesai; Kamera Nyata Siap Dijalankan via `/words/eval`** | • Stress-test tempo `0,60×–1,50×`: Final Success **96,56–98,44%**<br>• Jeda awal/akhir sampai +800 ms: Final Success **98,13%**<br>• Oklusi tangan 10%: **97,81%**; oklusi ≥20–30%: ditolak aman ke `INVALID_INPUT` (75,9%–100%) tanpa *false accept*<br>• Negatif sintetis validasi (743 sampel): penolakan **94,35%** (FAR 5,65%)<br>• **Kamera Nyata (U-01/U-02/U-03/Unseen Signer/Lingkungan):** fitur panduan `/words/eval` & CLI agregator sudah siap dipakai | [stress_test_chart.png](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/stress_test_chart.png)<br>[PROTOKOL_UJI_KAMERA_NYATA.md](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/PROTOKOL_UJI_KAMERA_NYATA.md) |
| **3. Performa Sistem & Real-Time (Browser)** | **Benchmark Chromium Selesai; Mobile Fisik Siap Direkam** | • Cold Start total: **2.106,7 ms** (MediaPipe 1.157,8 ms + ONNX 948,9 ms)<br>• Warm `preprocess + ONNX`: P50 **0,83 ms**, P95 **2,03 ms**<br>• **E2E Latency (termasuk `end_pause` 400 ms):** P50 **400,83 ms**, P95 **402,03 ms** (**Lulus target ≤ 1.000 ms**)<br>• **Temuan Bottleneck MediaPipe CPU:** `detectMs` P50 **99,37 ms** (~10,1 FPS), P95 **169,49 ms** (~5,9 FPS)<br>• JS Heap sesudah 100 *warm runs*: **12,43 MB** (stabil) | [browser_benchmark_chromium.json](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/browser_benchmark_chromium.json) |
| **4. Fungsional (U-04, M-01–M-08) & UAT** | **Automated Fault Injection & A11y Selesai; UAT Manusia Siap Dilaksanakan** | • Backend `pytest tests/words`: **72 passed, 1 skipped**<br>• Frontend Vitest (termasuk telemetri E2E & protokol `/words/eval`): **63/63 file lulus**<br>• Playwright U-04 (manifest 503, corrupt JSON, camera denied/missing, benchmark export bebas PII, a11y `/words/eval`): **Lulus**<br>• **UAT Manusia (5–8 peserta + SUS):** menunggu sesi pengujian langsung bersama pengguna | [words-fault-injection.spec.ts](file:///home/meiske/pbl-project/signify-ai/apps/frontend/tests/e2e/words-fault-injection.spec.ts) |

---

## 1. Lapisan 1 — Evaluasi Performa Model Offline & Paritas

### 1.1 Perbandingan Kandidat Arsitektur (Internal Selection, Seed 17, CUDA RTX 4050)

| Arsitektur | Parameter | Best Epoch / Run | Selection Accuracy | Selection Macro-F1 | Waktu Latih |
|---|---:|---:|---:|---:|---:|
| **LSTM (Terpilih)** | **170.920** | **29 / 47** | **100,00%** | **1,0000** | 263,95 dtk |
| GRU | 129.160 | 12 / 30 | 100,00% | 1,0000 | 168,12 dtk |
| MS-TCN + Attn | 71.081 | 9 / 27 | 100,00% | 1,0000 | 157,27 dtk |
| Conformer-Lite | 305.609 | 9 / 27 | 100,00% | 1,0000 | 177,40 dtk |

> **Catatan Metodologis:** Seluruh kandidat mencapai 100% pada *selection split* internal satu pemeraga. LSTM dipilih mengikuti aturan urutan pemenang deterministik dan di-*refit* 29 epoch pada seluruh 1.396 sampel latih yang layak. Perbandingan satu seed pada satu pemeraga tidak diklaim sebagai bukti keunggulan statistik lintas pemeraga.

### 1.2 Metrik Held-Out Test Set Terkunci (320 Klip, 40 Kelas) — Tabel 3.8

| Metrik Tabel 3.8 | Pembilang / Penyebut | Nilai Titik | Wilson 95% CI | Target Awal | Status |
|---|---|---:|---|---|---|
| Top-1 Accuracy (input layak) | 317 / 319 | **99,37%** | 97,74% – 99,83% | ≥ 80% | **LULUS** |
| Macro-F1 (40 kelas) | 40 kelas | **0,9937** | — | ≥ 0,75 | **LULUS** |
| Final Success (seluruh percobaan) | 314 / 320 | **98,13%** | 95,97% – 99,14% | ≥ 75% | **LULUS** |
| Coverage (seluruh percobaan) | 315 / 320 | **98,44%** | 96,40% – 99,33% | ≥ 85% | **LULUS** |
| Coverage (input layak) | 315 / 319 | **98,75%** | 96,82% – 99,51% | ≥ 85% | **LULUS** |
| FRR (UNRECOGNIZED pada input layak) | 4 / 319 | **1,25%** | 0,49% – 3,18% | ≤ 15% | **LULUS** |
| False `INVALID_INPUT` | 1 / 320 | **0,31%** | 0,06% – 1,75% | Dilaporkan terpisah | Tercatat (`Mandi`: `insufficient_observation`) |
| Accepted Precision | 314 / 315 | **99,68%** | 98,22% – 99,94% | ≥ 90% | **LULUS** |

### 1.3 Analisis Kasus Kesalahan & Penolakan pada Test Set (6 dari 320 Klip)

Dari 320 klip uji, hanya terdapat **2 kesalahan klasifikasi top-1**, **3 penolakan benar-top-1** (FRR), dan **1 kegagalan kualitas input**:

| ID Klip (ringkas) | Ground Truth | Prediksi Top-1 | Confidence | Energy | Keputusan Aplikasi | Analisis |
|---|---|---|---:|---:|---|---|
| `dde67a8b...` | `Mandi` | — | — | — | `INVALID_INPUT` | Gagal gate `insufficient_observation` |
| `0d1c943b...` | `Apa` | `Baik` | 95,65% | -3,6491 | `UNRECOGNIZED` | **Kesalahan top-1 berhasil dicegah oleh Energy OOD Gate** (`> -4,7915`) |
| `3e296991...` | `Dia` | `Dimana` | 93,82% | -4,8791 | `RECOGNIZED` ❌ | Satu-satunya kesalahan yang lolos ke output aplikasi |
| `4f89c0a1...` | `Apa` | `Apa` | 82,87% | -3,3679 | `UNRECOGNIZED` | False Reject (energy tinggi) |
| `a1ed928e...` | `Bagaimana` | `Bagaimana` | 99,94% | -4,6766 | `UNRECOGNIZED` | False Reject tipis di atas cutoff `-4,7915` |
| `8b38dbb4...` | `Kemana` | `Kemana` | 99,90% | -4,5879 | `UNRECOGNIZED` | False Reject tipis di atas cutoff `-4,7915` |

Visualisasi grafik tersimpan di:
- Confusion Matrix 40×40: [confusion_matrix_40x40.png](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/confusion_matrix_40x40.png)
- Distribusi Confidence & Energy OOD: [confidence_energy_distributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/confidence_energy_distributions.png)

### 1.4 Kalibrasi OOD Sintetis (Validation, 743 Sampel Negatif)

Kebijakan aktif: `threshold = 0,5`, `margin = 0,0`, `temperature = 0,4`, `energy_threshold = -4,7915` (`status: development_only`, `ood_validated: false`).

| Jenis Negatif Sintetis (Validation) | Ditolak (UNRECOGNIZED) | False Accept (FAR Sintetis) | Wilson 95% CI FAR |
|---|---:|---:|---|
| Prefiks 25% awal gerakan (`prefix0.25`) | 276 / 280 (**98,57%**) | 4 / 280 (**1,43%**) | 0,56% – 3,61% |
| Prefiks 45% awal gerakan (`prefix0.45`) | 246 / 280 (**87,86%**) | 34 / 280 (**12,14%**) | 8,82% – 16,49% |
| Sambungan antar kelas (`splice`) | 111 / 113 (**98,23%**) | 2 / 113 (**1,77%**) | 0,49% – 6,22% |
| Pose diam ditahan (`static_hold`) | 68 / 70 (**97,14%**) | 2 / 70 (**2,86%**) | 0,79% – 9,83% |
| **Total Negatif Sintetis** | **701 / 743 (94,35%)** | **42 / 743 (5,65%)** | — |

> **Insight Penting:** Pada negatif sintetis, probabilitas softmax saja masih memiliki median **86,39%** (sangat *overconfident*), sedangkan skor **Free Energy** memisahkan secara tajam antara kelas dikenal (median `-6,04`, P95 `-5,63`) dan negatif sintetis (median `-2,99`, P5 `-4,89`).

### 1.5 Verifikasi Paritas Cross-Runtime (`temporal-v2`)

| Uji Paritas | Sampel | Decision Agreement | Label Agreement | Max Abs Diff | Status |
|---|---:|---:|---:|---:|---|
| Python PyTorch ↔ Python ONNX Runtime | 280 validation | **100,0%** | **100,0%** | `2,38e-6` | **PASS** |
| Python MediaPipe ↔ Browser MediaPipe Web (CPU) pada `temporal-v2` | 280 validation (`usable_both=280`) | **100,0%** | **100,0%** | prob P95 sangat kecil | **PASS** |
| Python PyTorch ↔ Browser `onnxruntime-web` WASM (Chromium) | 16 fixture v2 | **100,0%** | **100,0%** | `2,86e-5` (logits) | **PASS** |

---

## 2. Lapisan 1b & 2 — Stress-Test Terkontrol & Evaluasi Segmenter Stream Sintetis

### 2.1 Perturbation Stress-Test pada 320 Klip Test (`evaluation_mode: synthetic_controlled_perturbation`)

Grafik lengkap: [stress_test_chart.png](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/temporal-v2/stress_test_chart.png)

| Skenario Perturbasi | Usable | `INVALID_INPUT` | Akurasi Usable | Macro-F1 | Final Success (All 320) |
|---|---:|---:|---:|---:|---:|
| Baseline (tanpa perturbasi) | 319 | 0,31% | 99,37% | 0,9937 | **98,13%** |
| Tempo lambat `0,60×` | 313 | 2,19% | 99,68% | 0,9968 | **96,56%** |
| Tempo lambat `0,75×` | 319 | 0,31% | 99,69% | 0,9969 | **98,44%** |
| Tempo cepat `1,25×` | 319 | 0,31% | 99,37% | 0,9937 | **96,56%** |
| Tempo cepat `1,50×` | 320 | 0,00% | 99,38% | 0,9937 | **97,81%** |
| Jeda awal/akhir `+4` / `+8` / `+12` frame (~267–800 ms) | 319 | 0,31% | 99,37% | 0,9937 | **98,13%** |
| Oklusi parsial tangan `10%` tengah (< 350 ms) | 318 | 0,63% | 99,37% | 0,9937 | **97,81%** |
| Oklusi parsial tangan `20%` tengah (≈ 350–400 ms) | 77 | **75,94%** | **100,00%** | — | 23,13% *(gate aman)* |
| Oklusi parsial tangan `30%` & `40%` (> 350 ms) | 0 | **100,00%** | N/A | N/A | 0,00% *(0% false accept)* |
| Noise tracking Gaussian `σ=0,008` / `0,015` | 319 | 0,31% | 99,37% | 0,9937 | **98,44% / 98,75%** |
| Skala tubuh/jarak `0,85×` & `1,15×` | 319 | 0,31% | 99,37% | 0,9937 | **98,13%** |
| Kemiringan kamera `+12°` / `-12°` | 319 | 0,31% | 99,06% / 99,37% | 0,9906 / 0,9937 | **96,25% / 95,00%** |

> **Analisis:** Normalisasi berbasis jarak bahu membuat model 100% *scale-invariant*, augmentasi *speed warp* menjaga akurasi tinggi pada tempo `0,60×–1,50×`, dan *quality gate* `max_gap_ms = 350 ms` bekerja sesuai rancangan keselamatan: oklusi singkat (`10%`) diinterpolasi mulus (`97,81%`), sedangkan oklusi berat (`≥ 30%`) dialihkan 100% ke `INVALID_INPUT` tanpa memaksa menebak salah.

### 2.2 Evaluasi Segmenter Otomatis pada 20 Stream Kontinu Sintetis (`evaluation_mode: synthetic_continuous_stream`)

Konfigurasi segmenter: identik `apps/frontend/public/models/bisindo-words/manifest.json` (`tracking_gap_ms=350`, `end_pause_ms=400`, `rearm_ms=200`). Mencakup **40/40 kelas** (100 kata ground-truth, 6 pasangan pengulangan kata sama `A→A`, dan interval *idle* murni).

| Metrik Stream (IoU Temporal ≥ 0,5) | Hasil | Wilson 95% CI | Target Awal | Status |
|---|---:|---|---|---|
| Event Precision | **98,96%** (`95/96`) | 94,33% – 99,82% | ≥ 80% | **LULUS (Sintetis)** |
| Event Recall | **95,00%** (`95/100`) | 88,83% – 97,85% | ≥ 80% | **LULUS (Sintetis)** |
| Event F1 | **0,9694** | — | ≥ 0,80 | **LULUS (Sintetis)** |
| Segmentation Recall (IoU ≥ 0,5, bebas label) | **100,00%** (`100/100`) | 96,30% – 100,00% | — | **Sempurna** |
| Missed-Word Rate | **5,00%** (`5/100`) | 2,15% – 11,18% | — | Tercatat |
| Duplicate Commit Rate | **1,00%** (`1/100`) | 0,18% – 5,45% | ≤ 5% | **LULUS (Sintetis)** |
| Idle False Commits | **0** | — | 0 | **LULUS (Sintetis)** |
| Sukses Pengulangan Kata Sama (`A → A`) | **83,33%** (`5/6`) | 43,65% – 96,99% | — | Terverifikasi |
| Endpoint Delay (`emitted - motion_end`) | Median **466,7 ms**, P95 **466,7 ms** | — | — | Sesuai `end_pause_ms=400` + 1 frame |

---

## 3. Lapisan 3 — Benchmark Performa Sistem & Real-Time Browser (Chromium)

Diukur lokal pada `HeadlessChrome/148.0.7778.96` (Linux x86_64, 12 logical cores, `crossOriginIsolated: true`, ORT WASM 4 threads, MediaPipe Tasks Vision Web `0.10.21` delegate `CPU`, `model.onnx` 687.579 byte).

| Komponen Pengukuran | P50 (Median) | Mean | P95 | Max | Catatan / Target |
|---|---:|---:|---:|---:|---|
| **Cold Start — MediaPipe Web** (`.task` + SHA-256 + init) | — | 1.157,79 ms | — | — | Sekali per sesi (ter-cache) |
| **Cold Start — ONNX WASM** (687 KB + SHA-256 + session) | — | 948,91 ms | — | — | Sekali per sesi (ter-cache) |
| **Cold Start — Total** | — | **2.106,71 ms** | — | — | ~2,11 detik |
| **Ekstraksi MediaPipe Web CPU** (221 frame 400×300) | **99,37 ms** | 106,59 ms | **169,49 ms** | 262,80 ms | **~10,1 FPS (P50) / ~5,9 FPS (P95)** — bottleneck utama |
| **Warm Preprocessing (`bisindo.xy49.v2`, 337-dim)** (100 run) | 0,26 ms | 0,33 ms | 0,66 ms | 2,74 ms | Sangat ringan |
| **Warm Inferensi `onnxruntime-web` WASM** (100 run) | 0,54 ms | 0,63 ms | 1,24 ms | 1,67 ms | Sangat cepat (< 2 ms!) |
| **Warm Pipeline Total (`preprocess + ONNX + OOD`)** (100 run) | **0,83 ms** | 0,97 ms | **2,03 ms** | 3,52 ms | < 4 ms |
| **E2E Latency (termasuk `end_pause_ms` 400 ms)** (100 run) | **400,83 ms** | 400,97 ms | **402,03 ms** | 403,52 ms | **LULUS target P95 ≤ 1.000 ms** (+1 frame ~67–100 ms di live tetap ≈ 500–570 ms) |
| **Memori JS Heap (CDP `Performance.getMetrics`)** | — | — | — | **12,43 MB** | Naik dari 1,76 MB → 12,43 MB (stabil, tanpa indikasi kebocoran) |

---

## 4. Lapisan 4 & Status Uji Dunia Nyata yang Tersisa

### 4.1 Pengujian Otomatis Fungsional & Fault Injection (Selesai)
- **Backend (`pytest apps/backend/tests/words`)**: 72 passed, 1 skipped (kontrak API, preprocessing v1/v2, segmenter replay, event store idempotensi, context kontribusi, evaluasi Wilson CI & stream IoU).
- **Frontend (`vitest` & `playwright`)**: 63 test file lulus, termasuk telemetri E2E, protokol `/words/eval`, sanitasi CSV formula injection, dan E2E Fault Injection **U-04 / M-01–M-08** (`manifest 503`, JSON rusak, izin kamera ditolak, kamera tidak ditemukan, ekspor benchmark JSON bebas PII, aksesibilitas 0 pelanggaran *serious/critical*).

### 4.2 Item Dunia Nyata yang Siap Diisi Setelah Sesi Kamera & UAT
1. **U-01 (OOD Nyata), U-02 (Gerakan Terpotong Nyata), U-03 (Kamera Kosong/Oklusi Nyata), Unseen Signer, Variasi Lingkungan, & Live Stream:** jalankan langsung di `/words/eval` sesuai [PROTOKOL_UJI_KAMERA_NYATA.md](file:///home/meiske/pbl-project/signify-ai/docs/ai-evaluation/PROTOKOL_UJI_KAMERA_NYATA.md), lalu gabungkan semua file JSON dengan `words.py eval-live-sessions`.
2. **Benchmark Perangkat Fisik (1 Desktop + 1 Mobile nyata):** ekspor JSON dari *Diagnostics Drawer* pada Chrome Desktop & Mobile nyata.
3. **UAT & Usability (SUS) dengan 5–8 Peserta:** jalankan 6 tugas inti Lampiran C dengan model `temporal-v2` asli dan catat skor SUS.

---

## 5. Keterbatasan Ilmiah yang Wajib Dinyatakan Jujur

1. **Batas Satu Pemeraga pada Data Latih & Test Offline:** Dataset Kaggle 2.000 video hanya berisi satu pemeraga dengan split berbasis file (`provisional_same_signer_file_split`). Skor offline 99,37% **bukan** bukti generalisasi antar-pemeraga sebelum hasil *unseen signer* dari `/words/eval` ditambahkan.
2. **Validitas Linguistik:** Label Kaggle diperlakukan sebagai label rujukan eksperimen awal, bukan hasil audit linguistik komunitas Tuli/penilai BISINDO.
3. **Status Kebijakan OOD:** `energy_threshold = -4,7915` masih berstatus `development_only` (`ood_validated: false`) sampai dievaluasi pada sampel OOD nyata U-01.
4. **Bottleneck Ekstraksi CPU:** Ekstraksi MediaPipe CPU WASM berjalan ~10 FPS (P50) di HeadlessChrome desktop; kinerja pada perangkat mobile kelas bawah perlu dilaporkan secara terpisah dari hasil benchmark perangkat nyata.
