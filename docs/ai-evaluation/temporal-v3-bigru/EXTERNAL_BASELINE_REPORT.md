# Laporan Audit Baseline Eksternal — `temporal-v3-bigru` (Data "Before" Bab IV TA)

- **Dibuat pada:** `2026-12-16T15:24:06.086123+00:00`
- **Artefak Model (Frozen / Tidak Diubah):** `temporal-v3-bigru` (`BIGRU_ATTN`, `bisindo.xy49.v2`, `artifact_hash=b3172ebec2eb...`, `signer_independent=True`)
- **Kebijakan Penolakan Aktif (Frozen):** `threshold=0.5`, `margin=0.0`, `temperature=0.675`, `energy_threshold=-5.7943` (`ood_validated=True`)
- **Isolasi Anti-Leakage:** `ood_unknown_sign/reserve` (`425` klip), 4 kelas karantina beda dialek (`200` klip), dan `ood_val` (`251` klip) **tidak disentuh** pada audit ini.

---

## 1. Ringkasan Eksekutif (Baseline "Before")

| Kelompok Uji Eksternal | Klip Layak (L2) / Total | Metrik Utama | Wilson 95% CI / Catatan |
|---|---:|---|---|
| **Unseen-Signer Positif (5 kelas WL-BISINDO)** | 245 / 250 | Top-1 Raw Acc: **94.3%** · Final Success: **73.9%** · False-Reject: **26.1%** | Final Success CI 68.0%–79.0% |
| **Unseen-Signer Locked Test (`wl_signer_04`)** | 50 / 50 | Top-1 Raw Acc: **100.0%** · Final Success: **72.0%** | Pembanding langsung "Before vs After" Tahap 3B |
| **`ood_test` Hard OOD (12 kelas WL-BISINDO)** | 391 / 400 | FAR: **0.5%** · Semantic Rej: **99.5%** | FAR CI 0.1%–1.8% |
| **`ood_test` Natural OOD (IPN Hand, 13 subjek)** | 220 / 234 | FAR: **16.4%** · Semantic Rej: **83.6%** | FAR CI 12.1%–21.8% |
| **Gabungan `ood_test` (Hard + Natural)** | 611 / 634 | FAR: **6.2%** · Semantic Rej: **93.8%** | Total Safe Rej (all 634): 94.0% |
| **`ood_ambiguous_partial` (`Pagi/Siang/Sore/Malam`)** | 192 / 200 | Recognized: **0.0%** · Unrecognized: **100.0%** | Analisis kasus batas terpisah (lihat §4) |
| **`ood_no_hand` U-03 (RAVDESS Actor 01)** | 0 / 48 | False `RECOGNIZED`: **0.0% (0/48)** | 100.0% ditolak di gerbang `INVALID_INPUT` |

---

## 2. Evaluasi 5 Kelas *Unseen-Signer* Positif WL-BISINDO

Evaluasi terhadap 5 kelas yang terverifikasi identik secara dialek (`Belajar`, `Kapan`, `Makan`, `Saya`, `Siapa`; 250 percobaan, **245 klip L2 usable**):

- **Top-1 Classifier Accuracy (raw argmax, usable):** 94.3% (231/245, 95% CI 90.6%–96.6%)
- **Top-3 Classifier Accuracy (usable):** 96.7% (237/245, 95% CI 93.7%–98.3%)
- **Final Success (`RECOGNIZED` & benar, usable):** 73.9% (181/245, 95% CI 68.0%–79.0%)
- **False-Reject (`UNRECOGNIZED`, usable):** 26.1% (64/245, 95% CI 21.0%–32.0%) (Top-1 sebenarnya benar: `50`, Top-1 salah: `14`)
- **False-Accept Salah Kelas (`RECOGNIZED` & salah, usable):** 0.0% (0/245, 95% CI 0.0%–1.5%)
- **Penyebab Penolakan (`score_logits` runtime):** `high_ood_energy` = **51**, `insufficient_score_or_margin` (low confidence) = **13**
- **Dekomposisi Gerbang Penolakan Granular:** `energy_only` = **51**, `low_confidence_or_margin_only` = **0**, `both_energy_and_low_confidence` = **13**

### Rincian per Kelas (5 Kelas Lolos Review)

| Kelas | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) | Salah Kelas (`RECOGNIZED`) | Rej: `high_ood_energy` vs `low_conf` | Gate: `E-only` / `C-only` / `Both` | Top-2 Prediksi Model |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Belajar** | 46/50 | 100.0% | 87.0% | 13.0% (6) | 0.0% (0) | 6 vs 0 | 6 / 0 / 0 | Belajar (46) |
| **Kapan** | 50/50 | 98.0% | 74.0% | 26.0% (13) | 0.0% (0) | 11 vs 2 | 11 / 0 / 2 | Kapan (49), Sedih (1) |
| **Makan** | 49/50 | 83.7% | 67.3% | 32.7% (16) | 0.0% (0) | 11 vs 5 | 11 / 0 / 5 | Makan (41), Berapa (3) |
| **Saya** | 50/50 | 100.0% | 66.0% | 34.0% (17) | 0.0% (0) | 13 vs 4 | 13 / 0 / 4 | Saya (50) |
| **Siapa** | 50/50 | 90.0% | 76.0% | 24.0% (12) | 0.0% (0) | 10 vs 2 | 10 / 0 / 2 | Siapa (45), Duduk (5) |

### Rincian per `positive_split` (Kunci Pembanding Tahap 3B)

| Split Pemeraga | Pemeraga | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) |
|---|---|---:|---:|---:|---:|
| `retrain_candidate` | `wl_signer_00..02` | 150/150 | 100.0% (150/150, 95% CI 97.5%–100.0%) | 96.7% (145/150, 95% CI 92.4%–98.6%) | 3.3% (5/150, 95% CI 1.4%–7.6%) |
| `unseen_val` | `wl_signer_03` | 45/50 | 68.9% (31/45, 95% CI 54.3%–80.5%) | 0.0% (0/45, 95% CI 0.0%–7.9%) | 100.0% (45/45, 95% CI 92.1%–100.0%) |
| `locked_unseen_test` | `wl_signer_04` | 50/50 | 100.0% (50/50, 95% CI 92.9%–100.0%) | 72.0% (36/50, 95% CI 58.3%–82.5%) | 28.0% (14/50, 95% CI 17.5%–41.7%) |

---

## 3. Evaluasi Penolakan Isyarat Tidak Teridentifikasi (`ood_test`)

### A. `ood_test` Hard OOD — Isyarat Valid di Luar 40 Kelas (WL-BISINDO, 12 Kelas, 3 Pemeraga)
- **FAR (usable, `n=391`):** 0.5% (2/391, 95% CI 0.1%–1.8%)
- **Semantic Rejection Rate (usable):** 99.5% (389/391, 95% CI 98.2%–99.9%)
- **Total Safe Rejection Rate (all attempts, `n=400`):** 99.5% (398/400, 95% CI 98.2%–99.9%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `294`, `insufficient_score_or_margin` = `95`
- **Dekomposisi Gerbang:** `energy_only` = `294`, `low_confidence_or_margin_only` = `0`, `both` = `95`

| Kelas Hard OOD | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| **Motor** | 30/30 | 3.3% (1/30) | 96.7% | Duduk (1) |
| **Mengapa** | 35/35 | 2.9% (1/35) | 97.1% | Berapa (1) |
| **Air** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Berangkat** | 34/35 | 0.0% (0/34) | 100.0% | — |
| **Datang** | 32/35 | 0.0% (0/32) | 100.0% | — |
| **Hitam** | 31/35 | 0.0% (0/31) | 100.0% | — |
| **Keluarga** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Maaf** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Merah** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Rumah** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Teman** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Tuli** | 29/30 | 0.0% (0/29) | 100.0% | — |

### B. `ood_test` Natural OOD — Gerakan Tangan Non-Isyarat (IPN Hand, 13 Subjek)
- **FAR (usable, `n=220`):** 16.4% (36/220, 95% CI 12.1%–21.8%)
- **Semantic Rejection Rate (usable):** 83.6% (184/220, 95% CI 78.2%–87.9%)
- **Total Safe Rejection Rate (all attempts, `n=234`):** 84.6% (198/234, 95% CI 79.4%–88.7%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `144`, `insufficient_score_or_margin` = `40`
- **Dekomposisi Gerbang:** `energy_only` = `144`, `low_confidence_or_margin_only` = `0`, `both` = `40`

| Gestur IPN Hand | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| `G08:double_click_one_finger` | 13/14 | 46.2% (6/13) | 53.8% | Dia (6) |
| `G09:double_click_two_fingers` | 14/14 | 42.9% (6/14) | 57.1% | Dia (6) |
| `G01:click_one_finger` | 23/23 | 34.8% (8/23) | 65.2% | Dia (8) |
| `G02:click_two_fingers` | 24/24 | 33.3% (8/24) | 66.7% | Dia (8) |
| `D0X:non_gesture` | 11/24 | 27.3% (3/11) | 72.7% | Siapa (2), Mandi (1) |
| `G10:zoom_in` | 12/12 | 16.7% (2/12) | 83.3% | Dia (2) |
| `G11:zoom_out` | 12/12 | 8.3% (1/12) | 91.7% | Dia (1) |
| `G04:throw_down` | 25/25 | 4.0% (1/25) | 96.0% | Marah (1) |
| `G03:throw_up` | 26/26 | 3.8% (1/26) | 96.2% | Marah (1) |
| `G05:throw_left` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G06:throw_right` | 19/19 | 0.0% (0/19) | 100.0% | — |
| `G07:open_twice` | 16/16 | 0.0% (0/16) | 100.0% | — |

---

## 4. Analisis Kasus Batas Terpisah: `ood_ambiguous_partial` (`Pagi`, `Siang`, `Sore`, `Malam`)

Keempat kata waktu ini merupakan sub-bagian dari kelas majemuk `Selamat Pagi/Siang/Sore/Malam`, sehingga dilaporkan **terpisah** dari Hard OOD:
- **Accepted (`RECOGNIZED` apapun, usable `n=192`):** 0.0% (0/192, 95% CI 0.0%–2.0%)
- **Rejected (`UNRECOGNIZED`, usable):** 100.0% (192/192, 95% CI 98.0%–100.0%)
- **Diterima tepat sebagai pasangan `Selamat <Waktu>`:** 0.0% (0/192, 95% CI 0.0%–2.0%)

| Token Parsial | Pasangan Majemuk | Usable / Total | `RECOGNIZED` (Semua) | `RECOGNIZED` → Pasangan `Selamat ...` | `UNRECOGNIZED` | Top-2 Prediksi Raw |
|---|---|---:|---:|---:|---:|---|
| **Malam** | `Selamat Malam` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Selamat Malam (45), Kami (3) |
| **Pagi** | `Selamat Pagi` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Selamat Pagi (41), Pendek (4) |
| **Siang** | `Selamat Siang` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Tinggi (15), Halo (13) |
| **Sore** | `Selamat Sore` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Selamat Sore (22), Halo (17) |

---

## 5. Verifikasi Skenario U-03: `ood_no_hand` (RAVDESS Actor 01)

- **False `RECOGNIZED`:** 0.0% (0/48, 95% CI 0.0%–7.4%)
- **Ditolak di Gerbang Prapemrosesan (`INVALID_INPUT`):** 100.0% (48/48, 95% CI 92.6%–100.0%)
- **Rincian Kode Penolakan:** `insufficient_observation`=2, `missing_frames`=1, `no_hands`=43, `sequence_too_short`=2

---

## 6. Temuan Diagnostik Kunci (Justifikasi Retraining Multi-Signer & Kalibrasi OOD Tahap 3B)

### Rincian per Pemeraga WL-BISINDO (Efek Framing & Tangan Non-Dominan)

| Pemeraga | Split | Usable | Top-1 Raw Acc | Top-3 Raw Acc | Final Success | Mean Left-Hand Visible | Mean Right-Hand Visible |
|---|---|---:|---:|---:|---:|---:|---:|
| `wl_signer_00` | `retrain_candidate` | 30/30 | 100.0% | 100.0% | 100.0% | 0.020 | 0.553 |
| `wl_signer_01` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 96.7% | 0.057 | 0.597 |
| `wl_signer_02` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 95.0% | 0.058 | 0.616 |
| `wl_signer_03` | `unseen_val` | 45/50 | 68.9% | 82.2% | 0.0% | 0.723 | 0.739 |
| `wl_signer_04` | `locked_unseen_test` | 50/50 | 100.0% | 100.0% | 72.0% | 0.050 | 0.440 |

1. **Dominasi Penolakan `high_ood_energy` pada *Unseen Signer*:** Dari total `64` penolakan salah (`UNRECOGNIZED`) pada 5 kelas positif WL-BISINDO, **`51` (`79.7%`)** ditolak **semata oleh `energy_threshold=-5.7943`** padahal `confidence >= 0.5` (termasuk **`50`** klip yang Top-1-nya sebenarnya benar). Hal ini membuktikan ambang energi yang dikalibrasi hanya dari 1 pemeraga terlalu ketat terhadap pergeseran distribusi pemeraga baru.
2. **Shortcut Tangan Non-Dominan (*Spurious Mask Bias*):** Pada `wl_signer_03` (`mean_left_hand_frac=0.723` karena framing kamera lebih lebar sehingga tangan kiri yang diam tetap masuk frame), model 1-pemeraga jatuh ke `0.0%` Top-1 (`32/45` diprediksi `Tinggi`, `7/45` `Pendek`), sedangkan pada pemeraga dengan tangan kiri di luar frame (`wl_signer_00`: `0.020`, `wl_signer_01`: `0.057`) Top-1 mencapai `75.0%–83.3%`. Implikasi langsung untuk Tahap 3B: rekaman mandiri Multi-Persona Sesi C (jarak jauh / kedua tangan terlihat) dan augmentasi *resting non-dominant hand* / *hand-mask dropout* sangat krusial.
3. **Kesenjangan OOD Nyata vs Sintetis:** Pada `ood_test` nyata, FAR Natural OOD (IPN Hand) mencapai **`16.4%`** (`36/220`, mayoritas gestur klik/tunjuk jari memicu kelas `Dia` dan `Dimana`) dan FAR Hard OOD (WL-BISINDO) sebesar **`0.5%`** (`2/391`, terutama `Merah`, `Tuli`, `Hitam`). Kalibrasi ulang threshold pada `ood_val` nyata (Tahap 3B) diperlukan untuk menyeimbangkan FAR OOD dan False-Reject *unseen signer*.
