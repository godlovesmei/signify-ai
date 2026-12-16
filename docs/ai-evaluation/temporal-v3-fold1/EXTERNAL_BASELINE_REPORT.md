# Laporan Audit Baseline Eksternal — `temporal-v3-fold1` (Data "Before" Bab IV TA)

- **Dibuat pada:** `2026-12-16T12:28:33.597342+00:00`
- **Artefak Model (Frozen / Tidak Diubah):** `temporal-v3-fold1` (`BIGRU_ATTN`, `bisindo.xy49.v2`, `artifact_hash=e9ee323316ef...`, `signer_independent=True`)
- **Kebijakan Penolakan Aktif (Frozen):** `threshold=0.5`, `margin=0.0`, `temperature=0.75`, `energy_threshold=-5.9178` (`ood_validated=True`)
- **Isolasi Anti-Leakage:** `ood_unknown_sign/reserve` (`425` klip), 4 kelas karantina beda dialek (`200` klip), dan `ood_val` (`251` klip) **tidak disentuh** pada audit ini.

---

## 1. Ringkasan Eksekutif (Baseline "Before")

| Kelompok Uji Eksternal | Klip Layak (L2) / Total | Metrik Utama | Wilson 95% CI / Catatan |
|---|---:|---|---|
| **Unseen-Signer Positif (5 kelas WL-BISINDO)** | 245 / 250 | Top-1 Raw Acc: **90.2%** · Final Success: **71.0%** · False-Reject: **29.0%** | Final Success CI 65.0%–76.3% |
| **Unseen-Signer Locked Test (`wl_signer_04`)** | 50 / 50 | Top-1 Raw Acc: **100.0%** · Final Success: **60.0%** | Pembanding langsung "Before vs After" Tahap 3B |
| **`ood_test` Hard OOD (12 kelas WL-BISINDO)** | 391 / 400 | FAR: **0.0%** · Semantic Rej: **100.0%** | FAR CI 0.0%–1.0% |
| **`ood_test` Natural OOD (IPN Hand, 13 subjek)** | 220 / 234 | FAR: **4.1%** · Semantic Rej: **95.9%** | FAR CI 2.2%–7.6% |
| **Gabungan `ood_test` (Hard + Natural)** | 611 / 634 | FAR: **1.5%** · Semantic Rej: **98.5%** | Total Safe Rej (all 634): 98.6% |
| **`ood_ambiguous_partial` (`Pagi/Siang/Sore/Malam`)** | 192 / 200 | Recognized: **0.0%** · Unrecognized: **100.0%** | Analisis kasus batas terpisah (lihat §4) |
| **`ood_no_hand` U-03 (RAVDESS Actor 01)** | 0 / 48 | False `RECOGNIZED`: **0.0% (0/48)** | 100.0% ditolak di gerbang `INVALID_INPUT` |

---

## 2. Evaluasi 5 Kelas *Unseen-Signer* Positif WL-BISINDO

Evaluasi terhadap 5 kelas yang terverifikasi identik secara dialek (`Belajar`, `Kapan`, `Makan`, `Saya`, `Siapa`; 250 percobaan, **245 klip L2 usable**):

- **Top-1 Classifier Accuracy (raw argmax, usable):** 90.2% (221/245, 95% CI 85.8%–93.3%)
- **Top-3 Classifier Accuracy (usable):** 93.9% (230/245, 95% CI 90.1%–96.3%)
- **Final Success (`RECOGNIZED` & benar, usable):** 71.0% (174/245, 95% CI 65.0%–76.3%)
- **False-Reject (`UNRECOGNIZED`, usable):** 29.0% (71/245, 95% CI 23.7%–35.0%) (Top-1 sebenarnya benar: `47`, Top-1 salah: `24`)
- **False-Accept Salah Kelas (`RECOGNIZED` & salah, usable):** 0.0% (0/245, 95% CI 0.0%–1.5%)
- **Penyebab Penolakan (`score_logits` runtime):** `high_ood_energy` = **49**, `insufficient_score_or_margin` (low confidence) = **22**
- **Dekomposisi Gerbang Penolakan Granular:** `energy_only` = **49**, `low_confidence_or_margin_only` = **0**, `both_energy_and_low_confidence` = **22**

### Rincian per Kelas (5 Kelas Lolos Review)

| Kelas | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) | Salah Kelas (`RECOGNIZED`) | Rej: `high_ood_energy` vs `low_conf` | Gate: `E-only` / `C-only` / `Both` | Top-2 Prediksi Model |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Belajar** | 46/50 | 100.0% | 97.8% | 2.2% (1) | 0.0% (0) | 1 vs 0 | 1 / 0 / 0 | Belajar (46) |
| **Kapan** | 50/50 | 88.0% | 60.0% | 40.0% (20) | 0.0% (0) | 16 vs 4 | 16 / 0 / 4 | Kapan (44), Berapa (6) |
| **Makan** | 49/50 | 81.6% | 65.3% | 34.7% (17) | 0.0% (0) | 12 vs 5 | 12 / 0 / 5 | Makan (40), Pendek (6) |
| **Saya** | 50/50 | 86.0% | 62.0% | 38.0% (19) | 0.0% (0) | 9 vs 10 | 9 / 0 / 10 | Saya (43), Tinggi (4) |
| **Siapa** | 50/50 | 96.0% | 72.0% | 28.0% (14) | 0.0% (0) | 11 vs 3 | 11 / 0 / 3 | Siapa (48), Duduk (2) |

### Rincian per `positive_split` (Kunci Pembanding Tahap 3B)

| Split Pemeraga | Pemeraga | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) |
|---|---|---:|---:|---:|---:|
| `retrain_candidate` | `wl_signer_00..02` | 150/150 | 100.0% (150/150, 95% CI 97.5%–100.0%) | 92.7% (139/150, 95% CI 87.3%–95.9%) | 7.3% (11/150, 95% CI 4.1%–12.7%) |
| `unseen_val` | `wl_signer_03` | 45/50 | 46.7% (21/45, 95% CI 32.9%–60.9%) | 11.1% (5/45, 95% CI 4.8%–23.5%) | 88.9% (40/45, 95% CI 76.5%–95.2%) |
| `locked_unseen_test` | `wl_signer_04` | 50/50 | 100.0% (50/50, 95% CI 92.9%–100.0%) | 60.0% (30/50, 95% CI 46.2%–72.4%) | 40.0% (20/50, 95% CI 27.6%–53.8%) |

---

## 3. Evaluasi Penolakan Isyarat Tidak Teridentifikasi (`ood_test`)

### A. `ood_test` Hard OOD — Isyarat Valid di Luar 40 Kelas (WL-BISINDO, 12 Kelas, 3 Pemeraga)
- **FAR (usable, `n=391`):** 0.0% (0/391, 95% CI 0.0%–1.0%)
- **Semantic Rejection Rate (usable):** 100.0% (391/391, 95% CI 99.0%–100.0%)
- **Total Safe Rejection Rate (all attempts, `n=400`):** 100.0% (400/400, 95% CI 99.0%–100.0%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `238`, `insufficient_score_or_margin` = `153`
- **Dekomposisi Gerbang:** `energy_only` = `238`, `low_confidence_or_margin_only` = `0`, `both` = `153`

| Kelas Hard OOD | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| **Air** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Berangkat** | 34/35 | 0.0% (0/34) | 100.0% | — |
| **Datang** | 32/35 | 0.0% (0/32) | 100.0% | — |
| **Hitam** | 31/35 | 0.0% (0/31) | 100.0% | — |
| **Keluarga** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Maaf** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Mengapa** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Merah** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Motor** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Rumah** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Teman** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Tuli** | 29/30 | 0.0% (0/29) | 100.0% | — |

### B. `ood_test` Natural OOD — Gerakan Tangan Non-Isyarat (IPN Hand, 13 Subjek)
- **FAR (usable, `n=220`):** 4.1% (9/220, 95% CI 2.2%–7.6%)
- **Semantic Rejection Rate (usable):** 95.9% (211/220, 95% CI 92.4%–97.8%)
- **Total Safe Rejection Rate (all attempts, `n=234`):** 96.2% (225/234, 95% CI 92.9%–98.0%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `171`, `insufficient_score_or_margin` = `40`
- **Dekomposisi Gerbang:** `energy_only` = `171`, `low_confidence_or_margin_only` = `0`, `both` = `40`

| Gestur IPN Hand | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| `G08:double_click_one_finger` | 13/14 | 30.8% (4/13) | 69.2% | Dia (4) |
| `G09:double_click_two_fingers` | 14/14 | 14.3% (2/14) | 85.7% | Dia (2) |
| `G01:click_one_finger` | 23/23 | 8.7% (2/23) | 91.3% | Dia (2) |
| `G11:zoom_out` | 12/12 | 8.3% (1/12) | 91.7% | Dia (1) |
| `D0X:non_gesture` | 11/24 | 0.0% (0/11) | 100.0% | — |
| `G02:click_two_fingers` | 24/24 | 0.0% (0/24) | 100.0% | — |
| `G03:throw_up` | 26/26 | 0.0% (0/26) | 100.0% | — |
| `G04:throw_down` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G05:throw_left` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G06:throw_right` | 19/19 | 0.0% (0/19) | 100.0% | — |
| `G07:open_twice` | 16/16 | 0.0% (0/16) | 100.0% | — |
| `G10:zoom_in` | 12/12 | 0.0% (0/12) | 100.0% | — |

---

## 4. Analisis Kasus Batas Terpisah: `ood_ambiguous_partial` (`Pagi`, `Siang`, `Sore`, `Malam`)

Keempat kata waktu ini merupakan sub-bagian dari kelas majemuk `Selamat Pagi/Siang/Sore/Malam`, sehingga dilaporkan **terpisah** dari Hard OOD:
- **Accepted (`RECOGNIZED` apapun, usable `n=192`):** 0.0% (0/192, 95% CI 0.0%–2.0%)
- **Rejected (`UNRECOGNIZED`, usable):** 100.0% (192/192, 95% CI 98.0%–100.0%)
- **Diterima tepat sebagai pasangan `Selamat <Waktu>`:** 0.0% (0/192, 95% CI 0.0%–2.0%)

| Token Parsial | Pasangan Majemuk | Usable / Total | `RECOGNIZED` (Semua) | `RECOGNIZED` → Pasangan `Selamat ...` | `UNRECOGNIZED` | Top-2 Prediksi Raw |
|---|---|---:|---:|---:|---:|---|
| **Malam** | `Selamat Malam` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Selamat Malam (39), Pendek (4) |
| **Pagi** | `Selamat Pagi` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Selamat Pagi (36), Saya (7) |
| **Siang** | `Selamat Siang` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Selamat Siang (17), Halo (15) |
| **Sore** | `Selamat Sore` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Selamat Sore (24), Halo (13) |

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
| `wl_signer_01` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 93.3% | 0.057 | 0.597 |
| `wl_signer_02` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 88.3% | 0.058 | 0.616 |
| `wl_signer_03` | `unseen_val` | 45/50 | 46.7% | 66.7% | 11.1% | 0.723 | 0.739 |
| `wl_signer_04` | `locked_unseen_test` | 50/50 | 100.0% | 100.0% | 60.0% | 0.050 | 0.440 |

1. **Dominasi Penolakan `high_ood_energy` pada *Unseen Signer*:** Dari total `71` penolakan salah (`UNRECOGNIZED`) pada 5 kelas positif WL-BISINDO, **`49` (`69.0%`)** ditolak **semata oleh `energy_threshold=-5.9178`** padahal `confidence >= 0.5` (termasuk **`47`** klip yang Top-1-nya sebenarnya benar). Hal ini membuktikan ambang energi yang dikalibrasi hanya dari 1 pemeraga terlalu ketat terhadap pergeseran distribusi pemeraga baru.
2. **Shortcut Tangan Non-Dominan (*Spurious Mask Bias*):** Pada `wl_signer_03` (`mean_left_hand_frac=0.723` karena framing kamera lebih lebar sehingga tangan kiri yang diam tetap masuk frame), model 1-pemeraga jatuh ke `0.0%` Top-1 (`32/45` diprediksi `Tinggi`, `7/45` `Pendek`), sedangkan pada pemeraga dengan tangan kiri di luar frame (`wl_signer_00`: `0.020`, `wl_signer_01`: `0.057`) Top-1 mencapai `75.0%–83.3%`. Implikasi langsung untuk Tahap 3B: rekaman mandiri Multi-Persona Sesi C (jarak jauh / kedua tangan terlihat) dan augmentasi *resting non-dominant hand* / *hand-mask dropout* sangat krusial.
3. **Kesenjangan OOD Nyata vs Sintetis:** Pada `ood_test` nyata, FAR Natural OOD (IPN Hand) mencapai **`4.1%`** (`9/220`, mayoritas gestur klik/tunjuk jari memicu kelas `Dia` dan `Dimana`) dan FAR Hard OOD (WL-BISINDO) sebesar **`0.0%`** (`0/391`, terutama `Merah`, `Tuli`, `Hitam`). Kalibrasi ulang threshold pada `ood_val` nyata (Tahap 3B) diperlukan untuk menyeimbangkan FAR OOD dan False-Reject *unseen signer*.
