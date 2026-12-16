# Laporan Audit Baseline Eksternal — `temporal-v3-fold2-rc3` (Data "Before" Bab IV TA)

- **Dibuat pada:** `2026-12-16T14:26:40.673517+00:00`
- **Artefak Model (Frozen / Tidak Diubah):** `temporal-v3-fold2-rc3` (`BIGRU_ATTN`, `bisindo.xy49.v2`, `artifact_hash=4b805c83b206...`, `signer_independent=True`)
- **Kebijakan Penolakan Aktif (Frozen):** `threshold=0.9`, `margin=0.0`, `temperature=0.91`, `energy_threshold=-5.6103` (`ood_validated=True`)
- **Isolasi Anti-Leakage:** `ood_unknown_sign/reserve` (`425` klip), 4 kelas karantina beda dialek (`200` klip), dan `ood_val` (`251` klip) **tidak disentuh** pada audit ini.

---

## 1. Ringkasan Eksekutif (Baseline "Before")

| Kelompok Uji Eksternal | Klip Layak (L2) / Total | Metrik Utama | Wilson 95% CI / Catatan |
|---|---:|---|---|
| **Unseen-Signer Positif (5 kelas WL-BISINDO)** | 245 / 250 | Top-1 Raw Acc: **86.9%** · Final Success: **79.2%** · False-Reject: **20.8%** | Final Success CI 73.7%–83.8% |
| **Unseen-Signer Locked Test (`wl_signer_04`)** | 50 / 50 | Top-1 Raw Acc: **98.0%** · Final Success: **82.0%** | Pembanding langsung "Before vs After" Tahap 3B |
| **`ood_test` Hard OOD (12 kelas WL-BISINDO)** | 391 / 400 | FAR: **0.0%** · Semantic Rej: **100.0%** | FAR CI 0.0%–1.0% |
| **`ood_test` Natural OOD (IPN Hand, 13 subjek)** | 220 / 234 | FAR: **20.5%** · Semantic Rej: **79.5%** | FAR CI 15.7%–26.3% |
| **Gabungan `ood_test` (Hard + Natural)** | 611 / 634 | FAR: **7.4%** · Semantic Rej: **92.6%** | Total Safe Rej (all 634): 92.9% |
| **`ood_ambiguous_partial` (`Pagi/Siang/Sore/Malam`)** | 192 / 200 | Recognized: **5.7%** · Unrecognized: **94.3%** | Analisis kasus batas terpisah (lihat §4) |
| **`ood_no_hand` U-03 (RAVDESS Actor 01)** | 0 / 48 | False `RECOGNIZED`: **0.0% (0/48)** | 100.0% ditolak di gerbang `INVALID_INPUT` |

---

## 2. Evaluasi 5 Kelas *Unseen-Signer* Positif WL-BISINDO

Evaluasi terhadap 5 kelas yang terverifikasi identik secara dialek (`Belajar`, `Kapan`, `Makan`, `Saya`, `Siapa`; 250 percobaan, **245 klip L2 usable**):

- **Top-1 Classifier Accuracy (raw argmax, usable):** 86.9% (213/245, 95% CI 82.1%–90.6%)
- **Top-3 Classifier Accuracy (usable):** 93.5% (229/245, 95% CI 89.7%–95.9%)
- **Final Success (`RECOGNIZED` & benar, usable):** 79.2% (194/245, 95% CI 73.7%–83.8%)
- **False-Reject (`UNRECOGNIZED`, usable):** 20.8% (51/245, 95% CI 16.2%–26.3%) (Top-1 sebenarnya benar: `19`, Top-1 salah: `32`)
- **False-Accept Salah Kelas (`RECOGNIZED` & salah, usable):** 0.0% (0/245, 95% CI 0.0%–1.5%)
- **Penyebab Penolakan (`score_logits` runtime):** `high_ood_energy` = **1**, `insufficient_score_or_margin` (low confidence) = **50**
- **Dekomposisi Gerbang Penolakan Granular:** `energy_only` = **1**, `low_confidence_or_margin_only` = **0**, `both_energy_and_low_confidence` = **50**

### Rincian per Kelas (5 Kelas Lolos Review)

| Kelas | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) | Salah Kelas (`RECOGNIZED`) | Rej: `high_ood_energy` vs `low_conf` | Gate: `E-only` / `C-only` / `Both` | Top-2 Prediksi Model |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Belajar** | 46/50 | 100.0% | 95.7% | 4.3% (2) | 0.0% (0) | 1 vs 1 | 1 / 0 / 1 | Belajar (46) |
| **Kapan** | 50/50 | 90.0% | 78.0% | 22.0% (11) | 0.0% (0) | 0 vs 11 | 0 / 0 / 11 | Kapan (45), Berapa (5) |
| **Makan** | 49/50 | 81.6% | 67.3% | 32.7% (16) | 0.0% (0) | 0 vs 16 | 0 / 0 / 16 | Makan (40), Pendek (4) |
| **Saya** | 50/50 | 80.0% | 78.0% | 22.0% (11) | 0.0% (0) | 0 vs 11 | 0 / 0 / 11 | Saya (40), Berapa (6) |
| **Siapa** | 50/50 | 84.0% | 78.0% | 22.0% (11) | 0.0% (0) | 0 vs 11 | 0 / 0 / 11 | Siapa (42), Duduk (8) |

### Rincian per `positive_split` (Kunci Pembanding Tahap 3B)

| Split Pemeraga | Pemeraga | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) |
|---|---|---:|---:|---:|---:|
| `retrain_candidate` | `wl_signer_00..02` | 150/150 | 100.0% (150/150, 95% CI 97.5%–100.0%) | 99.3% (149/150, 95% CI 96.3%–99.9%) | 0.7% (1/150, 95% CI 0.1%–3.7%) |
| `unseen_val` | `wl_signer_03` | 45/50 | 31.1% (14/45, 95% CI 19.5%–45.7%) | 8.9% (4/45, 95% CI 3.5%–20.7%) | 91.1% (41/45, 95% CI 79.3%–96.5%) |
| `locked_unseen_test` | `wl_signer_04` | 50/50 | 98.0% (49/50, 95% CI 89.5%–99.6%) | 82.0% (41/50, 95% CI 69.2%–90.2%) | 18.0% (9/50, 95% CI 9.8%–30.8%) |

---

## 3. Evaluasi Penolakan Isyarat Tidak Teridentifikasi (`ood_test`)

### A. `ood_test` Hard OOD — Isyarat Valid di Luar 40 Kelas (WL-BISINDO, 12 Kelas, 3 Pemeraga)
- **FAR (usable, `n=391`):** 0.0% (0/391, 95% CI 0.0%–1.0%)
- **Semantic Rejection Rate (usable):** 100.0% (391/391, 95% CI 99.0%–100.0%)
- **Total Safe Rejection Rate (all attempts, `n=400`):** 100.0% (400/400, 95% CI 99.0%–100.0%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `3`, `insufficient_score_or_margin` = `388`
- **Dekomposisi Gerbang:** `energy_only` = `3`, `low_confidence_or_margin_only` = `0`, `both` = `388`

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
- **FAR (usable, `n=220`):** 20.5% (45/220, 95% CI 15.7%–26.3%)
- **Semantic Rejection Rate (usable):** 79.5% (175/220, 95% CI 73.7%–84.3%)
- **Total Safe Rejection Rate (all attempts, `n=234`):** 80.8% (189/234, 95% CI 75.2%–85.3%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `1`, `insufficient_score_or_margin` = `174`
- **Dekomposisi Gerbang:** `energy_only` = `1`, `low_confidence_or_margin_only` = `6`, `both` = `168`

| Gestur IPN Hand | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| `G01:click_one_finger` | 23/23 | 47.8% (11/23) | 52.2% | Dia (11) |
| `G08:double_click_one_finger` | 13/14 | 46.2% (6/13) | 53.8% | Dia (6) |
| `G10:zoom_in` | 12/12 | 41.7% (5/12) | 58.3% | Dia (5) |
| `G11:zoom_out` | 12/12 | 41.7% (5/12) | 58.3% | Dia (5) |
| `G02:click_two_fingers` | 24/24 | 37.5% (9/24) | 62.5% | Dia (9) |
| `G09:double_click_two_fingers` | 14/14 | 35.7% (5/14) | 64.3% | Dia (5) |
| `G06:throw_right` | 19/19 | 10.5% (2/19) | 89.5% | Dia (2) |
| `G04:throw_down` | 25/25 | 4.0% (1/25) | 96.0% | Marah (1) |
| `G05:throw_left` | 25/25 | 4.0% (1/25) | 96.0% | Makan (1) |
| `D0X:non_gesture` | 11/24 | 0.0% (0/11) | 100.0% | — |
| `G03:throw_up` | 26/26 | 0.0% (0/26) | 100.0% | — |
| `G07:open_twice` | 16/16 | 0.0% (0/16) | 100.0% | — |

---

## 4. Analisis Kasus Batas Terpisah: `ood_ambiguous_partial` (`Pagi`, `Siang`, `Sore`, `Malam`)

Keempat kata waktu ini merupakan sub-bagian dari kelas majemuk `Selamat Pagi/Siang/Sore/Malam`, sehingga dilaporkan **terpisah** dari Hard OOD:
- **Accepted (`RECOGNIZED` apapun, usable `n=192`):** 5.7% (11/192, 95% CI 3.2%–10.0%)
- **Rejected (`UNRECOGNIZED`, usable):** 94.3% (181/192, 95% CI 90.0%–96.8%)
- **Diterima tepat sebagai pasangan `Selamat <Waktu>`:** 5.7% (11/192, 95% CI 3.2%–10.0%)

| Token Parsial | Pasangan Majemuk | Usable / Total | `RECOGNIZED` (Semua) | `RECOGNIZED` → Pasangan `Selamat ...` | `UNRECOGNIZED` | Top-2 Prediksi Raw |
|---|---|---:|---:|---:|---:|---|
| **Malam** | `Selamat Malam` | 49/50 | 22.4% (11) | 22.4% (11) | 77.6% (38) | Selamat Malam (47), Pendek (1) |
| **Pagi** | `Selamat Pagi` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Selamat Pagi (41), Pendek (5) |
| **Siang** | `Selamat Siang` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Selamat Siang (14), Halo (11) |
| **Sore** | `Selamat Sore` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Marah (17), Selamat Sore (14) |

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
| `wl_signer_01` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 100.0% | 0.057 | 0.597 |
| `wl_signer_02` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 98.3% | 0.058 | 0.616 |
| `wl_signer_03` | `unseen_val` | 45/50 | 31.1% | 64.4% | 8.9% | 0.723 | 0.739 |
| `wl_signer_04` | `locked_unseen_test` | 50/50 | 98.0% | 100.0% | 82.0% | 0.050 | 0.440 |

1. **Dominasi Penolakan `high_ood_energy` pada *Unseen Signer*:** Dari total `51` penolakan salah (`UNRECOGNIZED`) pada 5 kelas positif WL-BISINDO, **`1` (`2.0%`)** ditolak **semata oleh `energy_threshold=-5.6103`** padahal `confidence >= 0.9` (termasuk **`19`** klip yang Top-1-nya sebenarnya benar). Hal ini membuktikan ambang energi yang dikalibrasi hanya dari 1 pemeraga terlalu ketat terhadap pergeseran distribusi pemeraga baru.
2. **Shortcut Tangan Non-Dominan (*Spurious Mask Bias*):** Pada `wl_signer_03` (`mean_left_hand_frac=0.723` karena framing kamera lebih lebar sehingga tangan kiri yang diam tetap masuk frame), model 1-pemeraga jatuh ke `0.0%` Top-1 (`32/45` diprediksi `Tinggi`, `7/45` `Pendek`), sedangkan pada pemeraga dengan tangan kiri di luar frame (`wl_signer_00`: `0.020`, `wl_signer_01`: `0.057`) Top-1 mencapai `75.0%–83.3%`. Implikasi langsung untuk Tahap 3B: rekaman mandiri Multi-Persona Sesi C (jarak jauh / kedua tangan terlihat) dan augmentasi *resting non-dominant hand* / *hand-mask dropout* sangat krusial.
3. **Kesenjangan OOD Nyata vs Sintetis:** Pada `ood_test` nyata, FAR Natural OOD (IPN Hand) mencapai **`20.5%`** (`45/220`, mayoritas gestur klik/tunjuk jari memicu kelas `Dia` dan `Dimana`) dan FAR Hard OOD (WL-BISINDO) sebesar **`0.0%`** (`0/391`, terutama `Merah`, `Tuli`, `Hitam`). Kalibrasi ulang threshold pada `ood_val` nyata (Tahap 3B) diperlukan untuk menyeimbangkan FAR OOD dan False-Reject *unseen signer*.
