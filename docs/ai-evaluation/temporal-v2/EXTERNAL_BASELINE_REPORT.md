# Laporan Audit Baseline Eksternal — `temporal-v2` (Data "Before" Bab IV TA)

- **Dibuat pada:** `2026-12-08T11:10:50.690174+00:00`
- **Artefak Model (Frozen / Tidak Diubah):** `temporal-v2` (`LSTM`, `bisindo.xy49.v2`, `artifact_hash=54264117d37e...`, `signer_independent=False`)
- **Kebijakan Penolakan Aktif (Frozen):** `threshold=0.5`, `margin=0.0`, `temperature=0.4`, `energy_threshold=-4.7915` (`ood_validated=False`)
- **Isolasi Anti-Leakage:** `ood_unknown_sign/reserve` (`425` klip), 4 kelas karantina beda dialek (`200` klip), dan `ood_val` (`251` klip) **tidak disentuh** pada audit ini.

---

## 1. Ringkasan Eksekutif (Baseline "Before")

| Kelompok Uji Eksternal | Klip Layak (L2) / Total | Metrik Utama | Wilson 95% CI / Catatan |
|---|---:|---|---|
| **Unseen-Signer Positif (5 kelas WL-BISINDO)** | 245 / 250 | Top-1 Raw Acc: **44.5%** · Final Success: **18.0%** · False-Reject: **76.7%** | Final Success CI 13.7%–23.2% |
| **Unseen-Signer Locked Test (`wl_signer_04`)** | 50 / 50 | Top-1 Raw Acc: **58.0%** · Final Success: **22.0%** | Pembanding langsung "Before vs After" Tahap 3B |
| **`ood_test` Hard OOD (12 kelas WL-BISINDO)** | 391 / 400 | FAR: **5.6%** · Semantic Rej: **94.4%** | FAR CI 3.7%–8.4% |
| **`ood_test` Natural OOD (IPN Hand, 13 subjek)** | 220 / 234 | FAR: **11.4%** · Semantic Rej: **88.6%** | FAR CI 7.8%–16.2% |
| **Gabungan `ood_test` (Hard + Natural)** | 611 / 634 | FAR: **7.7%** · Semantic Rej: **92.3%** | Total Safe Rej (all 634): 92.6% |
| **`ood_ambiguous_partial` (`Pagi/Siang/Sore/Malam`)** | 192 / 200 | Recognized: **1.6%** · Unrecognized: **98.4%** | Analisis kasus batas terpisah (lihat §4) |
| **`ood_no_hand` U-03 (RAVDESS Actor 01)** | 0 / 48 | False `RECOGNIZED`: **0.0% (0/48)** | 100.0% ditolak di gerbang `INVALID_INPUT` |

---

## 2. Evaluasi 5 Kelas *Unseen-Signer* Positif WL-BISINDO

Evaluasi terhadap 5 kelas yang terverifikasi identik secara dialek (`Belajar`, `Kapan`, `Makan`, `Saya`, `Siapa`; 250 percobaan, **245 klip L2 usable**):

- **Top-1 Classifier Accuracy (raw argmax, usable):** 44.5% (109/245, 95% CI 38.4%–50.7%)
- **Top-3 Classifier Accuracy (usable):** 70.6% (173/245, 95% CI 64.6%–76.0%)
- **Final Success (`RECOGNIZED` & benar, usable):** 18.0% (44/245, 95% CI 13.7%–23.2%)
- **False-Reject (`UNRECOGNIZED`, usable):** 76.7% (188/245, 95% CI 71.1%–81.6%) (Top-1 sebenarnya benar: `65`, Top-1 salah: `123`)
- **False-Accept Salah Kelas (`RECOGNIZED` & salah, usable):** 5.3% (13/245, 95% CI 3.1%–8.9%)
- **Penyebab Penolakan (`score_logits` runtime):** `high_ood_energy` = **168**, `insufficient_score_or_margin` (low confidence) = **20**
- **Dekomposisi Gerbang Penolakan Granular:** `energy_only` = **168**, `low_confidence_or_margin_only` = **0**, `both_energy_and_low_confidence` = **20**

### Rincian per Kelas (5 Kelas Lolos Review)

| Kelas | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) | Salah Kelas (`RECOGNIZED`) | Rej: `high_ood_energy` vs `low_conf` | Gate: `E-only` / `C-only` / `Both` | Top-2 Prediksi Model |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Belajar** | 46/50 | 45.7% | 23.9% | 73.9% (34) | 2.2% (1) | 34 vs 0 | 34 / 0 / 0 | Pendek (25), Belajar (21) |
| **Kapan** | 50/50 | 44.0% | 0.0% | 100.0% (50) | 0.0% (0) | 42 vs 8 | 42 / 0 / 8 | Kapan (22), Kemana (12) |
| **Makan** | 49/50 | 44.9% | 14.3% | 85.7% (42) | 0.0% (0) | 31 vs 11 | 31 / 0 / 11 | Makan (22), Selamat Siang (6) |
| **Saya** | 50/50 | 30.0% | 10.0% | 66.0% (33) | 24.0% (12) | 33 vs 0 | 33 / 0 / 0 | Sabar (23), Saya (15) |
| **Siapa** | 50/50 | 58.0% | 42.0% | 58.0% (29) | 0.0% (0) | 28 vs 1 | 28 / 0 / 1 | Siapa (29), Saya (10) |

### Rincian per `positive_split` (Kunci Pembanding Tahap 3B)

| Split Pemeraga | Pemeraga | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) |
|---|---|---:|---:|---:|---:|
| `retrain_candidate` | `wl_signer_00..02` | 150/150 | 53.3% (80/150, 95% CI 45.4%–61.1%) | 22.0% (33/150, 95% CI 16.1%–29.3%) | 70.0% (105/150, 95% CI 62.2%–76.8%) |
| `unseen_val` | `wl_signer_03` | 45/50 | 0.0% (0/45, 95% CI 0.0%–7.9%) | 0.0% (0/45, 95% CI 0.0%–7.9%) | 100.0% (45/45, 95% CI 92.1%–100.0%) |
| `locked_unseen_test` | `wl_signer_04` | 50/50 | 58.0% (29/50, 95% CI 44.2%–70.6%) | 22.0% (11/50, 95% CI 12.8%–35.2%) | 76.0% (38/50, 95% CI 62.6%–85.7%) |

---

## 3. Evaluasi Penolakan Isyarat Tidak Teridentifikasi (`ood_test`)

### A. `ood_test` Hard OOD — Isyarat Valid di Luar 40 Kelas (WL-BISINDO, 12 Kelas, 3 Pemeraga)
- **FAR (usable, `n=391`):** 5.6% (22/391, 95% CI 3.7%–8.4%)
- **Semantic Rejection Rate (usable):** 94.4% (369/391, 95% CI 91.6%–96.3%)
- **Total Safe Rejection Rate (all attempts, `n=400`):** 94.5% (378/400, 95% CI 91.8%–96.3%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `298`, `insufficient_score_or_margin` = `71`
- **Dekomposisi Gerbang:** `energy_only` = `298`, `low_confidence_or_margin_only` = `0`, `both` = `71`

| Kelas Hard OOD | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| **Merah** | 35/35 | 31.4% (11/35) | 68.6% | Siapa (8), Tinggi (3) |
| **Tuli** | 29/30 | 17.2% (5/29) | 82.8% | Tinggi (5) |
| **Hitam** | 31/35 | 12.9% (4/31) | 87.1% | Belajar (4) |
| **Maaf** | 30/30 | 6.7% (2/30) | 93.3% | Halo (2) |
| **Air** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Berangkat** | 34/35 | 0.0% (0/34) | 100.0% | — |
| **Datang** | 32/35 | 0.0% (0/32) | 100.0% | — |
| **Keluarga** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Mengapa** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Motor** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Rumah** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Teman** | 35/35 | 0.0% (0/35) | 100.0% | — |

### B. `ood_test` Natural OOD — Gerakan Tangan Non-Isyarat (IPN Hand, 13 Subjek)
- **FAR (usable, `n=220`):** 11.4% (25/220, 95% CI 7.8%–16.2%)
- **Semantic Rejection Rate (usable):** 88.6% (195/220, 95% CI 83.8%–92.2%)
- **Total Safe Rejection Rate (all attempts, `n=234`):** 89.3% (209/234, 95% CI 84.7%–92.7%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `166`, `insufficient_score_or_margin` = `29`
- **Dekomposisi Gerbang:** `energy_only` = `166`, `low_confidence_or_margin_only` = `0`, `both` = `29`

| Gestur IPN Hand | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| `G08:double_click_one_finger` | 13/14 | 38.5% (5/13) | 61.5% | Dia (4), Dimana (1) |
| `G09:double_click_two_fingers` | 14/14 | 28.6% (4/14) | 71.4% | Dia (3), Dimana (1) |
| `G02:click_two_fingers` | 24/24 | 25.0% (6/24) | 75.0% | Dia (4), Dimana (2) |
| `G01:click_one_finger` | 23/23 | 21.7% (5/23) | 78.3% | Dia (3), Dimana (2) |
| `G11:zoom_out` | 12/12 | 16.7% (2/12) | 83.3% | Dimana (1), Dia (1) |
| `G10:zoom_in` | 12/12 | 8.3% (1/12) | 91.7% | Dimana (1) |
| `G06:throw_right` | 19/19 | 5.3% (1/19) | 94.7% | Dimana (1) |
| `G03:throw_up` | 26/26 | 3.8% (1/26) | 96.2% | Halo (1) |
| `D0X:non_gesture` | 11/24 | 0.0% (0/11) | 100.0% | — |
| `G04:throw_down` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G05:throw_left` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G07:open_twice` | 16/16 | 0.0% (0/16) | 100.0% | — |

---

## 4. Analisis Kasus Batas Terpisah: `ood_ambiguous_partial` (`Pagi`, `Siang`, `Sore`, `Malam`)

Keempat kata waktu ini merupakan sub-bagian dari kelas majemuk `Selamat Pagi/Siang/Sore/Malam`, sehingga dilaporkan **terpisah** dari Hard OOD:
- **Accepted (`RECOGNIZED` apapun, usable `n=192`):** 1.6% (3/192, 95% CI 0.5%–4.5%)
- **Rejected (`UNRECOGNIZED`, usable):** 98.4% (189/192, 95% CI 95.5%–99.5%)
- **Diterima tepat sebagai pasangan `Selamat <Waktu>`:** 0.0% (0/192, 95% CI 0.0%–2.0%)

| Token Parsial | Pasangan Majemuk | Usable / Total | `RECOGNIZED` (Semua) | `RECOGNIZED` → Pasangan `Selamat ...` | `UNRECOGNIZED` | Top-2 Prediksi Raw |
|---|---|---:|---:|---:|---:|---|
| **Malam** | `Selamat Malam` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Selamat Malam (43), Saya (2) |
| **Pagi** | `Selamat Pagi` | 47/50 | 6.4% (3) | 0.0% (0) | 93.6% (44) | Selamat Malam (24), Pendek (12) |
| **Siang** | `Selamat Siang` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Halo (31), Selamat Siang (8) |
| **Sore** | `Selamat Sore` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Marah (20), Halo (19) |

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
| `wl_signer_00` | `retrain_candidate` | 30/30 | 83.3% | 93.3% | 36.7% | 0.020 | 0.553 |
| `wl_signer_01` | `retrain_candidate` | 60/60 | 75.0% | 91.7% | 35.0% | 0.057 | 0.597 |
| `wl_signer_02` | `retrain_candidate` | 60/60 | 16.7% | 68.3% | 1.7% | 0.058 | 0.616 |
| `wl_signer_03` | `unseen_val` | 45/50 | 0.0% | 11.1% | 0.0% | 0.723 | 0.739 |
| `wl_signer_04` | `locked_unseen_test` | 50/50 | 58.0% | 88.0% | 22.0% | 0.050 | 0.440 |

1. **Dominasi Penolakan `high_ood_energy` pada *Unseen Signer*:** Dari total `188` penolakan salah (`UNRECOGNIZED`) pada 5 kelas positif WL-BISINDO, **`168` (`89.4%`)** ditolak **semata oleh `energy_threshold=-4.7915`** padahal `confidence >= 0.5` (termasuk **`65`** klip yang Top-1-nya sebenarnya benar). Hal ini membuktikan ambang energi yang dikalibrasi hanya dari 1 pemeraga terlalu ketat terhadap pergeseran distribusi pemeraga baru.
2. **Shortcut Tangan Non-Dominan (*Spurious Mask Bias*):** Pada `wl_signer_03` (`mean_left_hand_frac=0.723` karena framing kamera lebih lebar sehingga tangan kiri yang diam tetap masuk frame), model 1-pemeraga jatuh ke `0.0%` Top-1 (`32/45` diprediksi `Tinggi`, `7/45` `Pendek`), sedangkan pada pemeraga dengan tangan kiri di luar frame (`wl_signer_00`: `0.020`, `wl_signer_01`: `0.057`) Top-1 mencapai `75.0%–83.3%`. Implikasi langsung untuk Tahap 3B: rekaman mandiri Multi-Persona Sesi C (jarak jauh / kedua tangan terlihat) dan augmentasi *resting non-dominant hand* / *hand-mask dropout* sangat krusial.
3. **Kesenjangan OOD Nyata vs Sintetis:** Pada `ood_test` nyata, FAR Natural OOD (IPN Hand) mencapai **`11.4%`** (`25/220`, mayoritas gestur klik/tunjuk jari memicu kelas `Dia` dan `Dimana`) dan FAR Hard OOD (WL-BISINDO) sebesar **`5.6%`** (`22/391`, terutama `Merah`, `Tuli`, `Hitam`). Kalibrasi ulang threshold pada `ood_val` nyata (Tahap 3B) diperlukan untuk menyeimbangkan FAR OOD dan False-Reject *unseen signer*.
