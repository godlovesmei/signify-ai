# Laporan Audit Baseline Eksternal — `temporal-v3` (Data "Before" Bab IV TA)

- **Dibuat pada:** `2026-12-16T14:59:13.706256+00:00`
- **Artefak Model (Frozen / Tidak Diubah):** `temporal-v3` (`MSTCN_ATTN`, `bisindo.xy49.v2`, `artifact_hash=6bfdbef5d310...`, `signer_independent=True`)
- **Kebijakan Penolakan Aktif (Frozen):** `threshold=0.95`, `margin=0.0`, `temperature=0.815`, `energy_threshold=-5.8768` (`ood_validated=True`)
- **Isolasi Anti-Leakage:** `ood_unknown_sign/reserve` (`425` klip), 4 kelas karantina beda dialek (`200` klip), dan `ood_val` (`251` klip) **tidak disentuh** pada audit ini.

---

## 1. Ringkasan Eksekutif (Baseline "Before")

| Kelompok Uji Eksternal | Klip Layak (L2) / Total | Metrik Utama | Wilson 95% CI / Catatan |
|---|---:|---|---|
| **Unseen-Signer Positif (5 kelas WL-BISINDO)** | 245 / 250 | Top-1 Raw Acc: **84.9%** · Final Success: **74.3%** · False-Reject: **25.7%** | Final Success CI 68.5%–79.4% |
| **Unseen-Signer Locked Test (`wl_signer_04`)** | 50 / 50 | Top-1 Raw Acc: **96.0%** · Final Success: **64.0%** | Pembanding langsung "Before vs After" Tahap 3B |
| **`ood_test` Hard OOD (12 kelas WL-BISINDO)** | 391 / 400 | FAR: **6.9%** · Semantic Rej: **93.1%** | FAR CI 4.8%–9.9% |
| **`ood_test` Natural OOD (IPN Hand, 13 subjek)** | 220 / 234 | FAR: **12.3%** · Semantic Rej: **87.7%** | FAR CI 8.6%–17.3% |
| **Gabungan `ood_test` (Hard + Natural)** | 611 / 634 | FAR: **8.8%** · Semantic Rej: **91.2%** | Total Safe Rej (all 634): 91.5% |
| **`ood_ambiguous_partial` (`Pagi/Siang/Sore/Malam`)** | 192 / 200 | Recognized: **22.4%** · Unrecognized: **77.6%** | Analisis kasus batas terpisah (lihat §4) |
| **`ood_no_hand` U-03 (RAVDESS Actor 01)** | 0 / 48 | False `RECOGNIZED`: **0.0% (0/48)** | 100.0% ditolak di gerbang `INVALID_INPUT` |

---

## 2. Evaluasi 5 Kelas *Unseen-Signer* Positif WL-BISINDO

Evaluasi terhadap 5 kelas yang terverifikasi identik secara dialek (`Belajar`, `Kapan`, `Makan`, `Saya`, `Siapa`; 250 percobaan, **245 klip L2 usable**):

- **Top-1 Classifier Accuracy (raw argmax, usable):** 84.9% (208/245, 95% CI 79.9%–88.8%)
- **Top-3 Classifier Accuracy (usable):** 95.1% (233/245, 95% CI 91.6%–97.2%)
- **Final Success (`RECOGNIZED` & benar, usable):** 74.3% (182/245, 95% CI 68.5%–79.4%)
- **False-Reject (`UNRECOGNIZED`, usable):** 25.7% (63/245, 95% CI 20.6%–31.5%) (Top-1 sebenarnya benar: `26`, Top-1 salah: `37`)
- **False-Accept Salah Kelas (`RECOGNIZED` & salah, usable):** 0.0% (0/245, 95% CI 0.0%–1.5%)
- **Penyebab Penolakan (`score_logits` runtime):** `high_ood_energy` = **1**, `insufficient_score_or_margin` (low confidence) = **62**
- **Dekomposisi Gerbang Penolakan Granular:** `energy_only` = **1**, `low_confidence_or_margin_only` = **12**, `both_energy_and_low_confidence` = **50**

### Rincian per Kelas (5 Kelas Lolos Review)

| Kelas | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) | Salah Kelas (`RECOGNIZED`) | Rej: `high_ood_energy` vs `low_conf` | Gate: `E-only` / `C-only` / `Both` | Top-2 Prediksi Model |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Belajar** | 46/50 | 100.0% | 100.0% | 0.0% (0) | 0.0% (0) | 0 vs 0 | 0 / 0 / 0 | Belajar (46) |
| **Kapan** | 50/50 | 86.0% | 72.0% | 28.0% (14) | 0.0% (0) | 1 vs 13 | 1 / 2 / 11 | Kapan (43), Duduk (7) |
| **Makan** | 49/50 | 77.6% | 67.3% | 32.7% (16) | 0.0% (0) | 0 vs 16 | 0 / 1 / 15 | Makan (38), Pendek (4) |
| **Saya** | 50/50 | 76.0% | 58.0% | 42.0% (21) | 0.0% (0) | 0 vs 21 | 0 / 8 / 13 | Saya (38), Duduk (10) |
| **Siapa** | 50/50 | 86.0% | 76.0% | 24.0% (12) | 0.0% (0) | 0 vs 12 | 0 / 1 / 11 | Siapa (43), Duduk (7) |

### Rincian per `positive_split` (Kunci Pembanding Tahap 3B)

| Split Pemeraga | Pemeraga | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) |
|---|---|---:|---:|---:|---:|
| `retrain_candidate` | `wl_signer_00..02` | 150/150 | 98.7% (148/150, 95% CI 95.3%–99.6%) | 96.0% (144/150, 95% CI 91.5%–98.2%) | 4.0% (6/150, 95% CI 1.8%–8.5%) |
| `unseen_val` | `wl_signer_03` | 45/50 | 26.7% (12/45, 95% CI 16.0%–41.0%) | 13.3% (6/45, 95% CI 6.3%–26.2%) | 86.7% (39/45, 95% CI 73.8%–93.7%) |
| `locked_unseen_test` | `wl_signer_04` | 50/50 | 96.0% (48/50, 95% CI 86.5%–98.9%) | 64.0% (32/50, 95% CI 50.1%–75.9%) | 36.0% (18/50, 95% CI 24.1%–49.9%) |

---

## 3. Evaluasi Penolakan Isyarat Tidak Teridentifikasi (`ood_test`)

### A. `ood_test` Hard OOD — Isyarat Valid di Luar 40 Kelas (WL-BISINDO, 12 Kelas, 3 Pemeraga)
- **FAR (usable, `n=391`):** 6.9% (27/391, 95% CI 4.8%–9.9%)
- **Semantic Rejection Rate (usable):** 93.1% (364/391, 95% CI 90.1%–95.2%)
- **Total Safe Rejection Rate (all attempts, `n=400`):** 93.2% (373/400, 95% CI 90.4%–95.3%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `14`, `insufficient_score_or_margin` = `350`
- **Dekomposisi Gerbang:** `energy_only` = `14`, `low_confidence_or_margin_only` = `0`, `both` = `350`

| Kelas Hard OOD | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| **Tuli** | 29/30 | 44.8% (13/29) | 55.2% | Belajar (13) |
| **Motor** | 30/30 | 20.0% (6/30) | 80.0% | Duduk (6) |
| **Teman** | 35/35 | 17.1% (6/35) | 82.9% | Menulis (6) |
| **Air** | 30/30 | 3.3% (1/30) | 96.7% | Terima Kasih (1) |
| **Rumah** | 35/35 | 2.9% (1/35) | 97.1% | Bingung (1) |
| **Berangkat** | 34/35 | 0.0% (0/34) | 100.0% | — |
| **Datang** | 32/35 | 0.0% (0/32) | 100.0% | — |
| **Hitam** | 31/35 | 0.0% (0/31) | 100.0% | — |
| **Keluarga** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Maaf** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Mengapa** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Merah** | 35/35 | 0.0% (0/35) | 100.0% | — |

### B. `ood_test` Natural OOD — Gerakan Tangan Non-Isyarat (IPN Hand, 13 Subjek)
- **FAR (usable, `n=220`):** 12.3% (27/220, 95% CI 8.6%–17.3%)
- **Semantic Rejection Rate (usable):** 87.7% (193/220, 95% CI 82.7%–91.4%)
- **Total Safe Rejection Rate (all attempts, `n=234`):** 88.5% (207/234, 95% CI 83.7%–91.9%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `3`, `insufficient_score_or_margin` = `190`
- **Dekomposisi Gerbang:** `energy_only` = `3`, `low_confidence_or_margin_only` = `1`, `both` = `189`

| Gestur IPN Hand | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| `G08:double_click_one_finger` | 13/14 | 53.8% (7/13) | 46.2% | Dia (7) |
| `G01:click_one_finger` | 23/23 | 30.4% (7/23) | 69.6% | Dia (7) |
| `G09:double_click_two_fingers` | 14/14 | 28.6% (4/14) | 71.4% | Dia (4) |
| `G02:click_two_fingers` | 24/24 | 25.0% (6/24) | 75.0% | Dia (6) |
| `G10:zoom_in` | 12/12 | 16.7% (2/12) | 83.3% | Dia (2) |
| `G11:zoom_out` | 12/12 | 8.3% (1/12) | 91.7% | Dia (1) |
| `D0X:non_gesture` | 11/24 | 0.0% (0/11) | 100.0% | — |
| `G03:throw_up` | 26/26 | 0.0% (0/26) | 100.0% | — |
| `G04:throw_down` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G05:throw_left` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G06:throw_right` | 19/19 | 0.0% (0/19) | 100.0% | — |
| `G07:open_twice` | 16/16 | 0.0% (0/16) | 100.0% | — |

---

## 4. Analisis Kasus Batas Terpisah: `ood_ambiguous_partial` (`Pagi`, `Siang`, `Sore`, `Malam`)

Keempat kata waktu ini merupakan sub-bagian dari kelas majemuk `Selamat Pagi/Siang/Sore/Malam`, sehingga dilaporkan **terpisah** dari Hard OOD:
- **Accepted (`RECOGNIZED` apapun, usable `n=192`):** 22.4% (43/192, 95% CI 17.1%–28.8%)
- **Rejected (`UNRECOGNIZED`, usable):** 77.6% (149/192, 95% CI 71.2%–82.9%)
- **Diterima tepat sebagai pasangan `Selamat <Waktu>`:** 21.9% (42/192, 95% CI 16.6%–28.2%)

| Token Parsial | Pasangan Majemuk | Usable / Total | `RECOGNIZED` (Semua) | `RECOGNIZED` → Pasangan `Selamat ...` | `UNRECOGNIZED` | Top-2 Prediksi Raw |
|---|---|---:|---:|---:|---:|---|
| **Malam** | `Selamat Malam` | 49/50 | 57.1% (28) | 55.1% (27) | 42.9% (21) | Selamat Malam (45), Kami (3) |
| **Pagi** | `Selamat Pagi` | 47/50 | 25.5% (12) | 25.5% (12) | 74.5% (35) | Selamat Pagi (41), Selamat Malam (6) |
| **Siang** | `Selamat Siang` | 47/50 | 2.1% (1) | 2.1% (1) | 97.9% (46) | Halo (21), Selamat Siang (19) |
| **Sore** | `Selamat Sore` | 49/50 | 4.1% (2) | 4.1% (2) | 95.9% (47) | Selamat Sore (30), Halo (10) |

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
| `wl_signer_01` | `retrain_candidate` | 60/60 | 96.7% | 100.0% | 96.7% | 0.057 | 0.597 |
| `wl_signer_02` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 93.3% | 0.058 | 0.616 |
| `wl_signer_03` | `unseen_val` | 45/50 | 26.7% | 73.3% | 13.3% | 0.723 | 0.739 |
| `wl_signer_04` | `locked_unseen_test` | 50/50 | 96.0% | 100.0% | 64.0% | 0.050 | 0.440 |

1. **Dominasi Penolakan `high_ood_energy` pada *Unseen Signer*:** Dari total `63` penolakan salah (`UNRECOGNIZED`) pada 5 kelas positif WL-BISINDO, **`1` (`1.6%`)** ditolak **semata oleh `energy_threshold=-5.8768`** padahal `confidence >= 0.95` (termasuk **`26`** klip yang Top-1-nya sebenarnya benar). Hal ini membuktikan ambang energi yang dikalibrasi hanya dari 1 pemeraga terlalu ketat terhadap pergeseran distribusi pemeraga baru.
2. **Shortcut Tangan Non-Dominan (*Spurious Mask Bias*):** Pada `wl_signer_03` (`mean_left_hand_frac=0.723` karena framing kamera lebih lebar sehingga tangan kiri yang diam tetap masuk frame), model 1-pemeraga jatuh ke `0.0%` Top-1 (`32/45` diprediksi `Tinggi`, `7/45` `Pendek`), sedangkan pada pemeraga dengan tangan kiri di luar frame (`wl_signer_00`: `0.020`, `wl_signer_01`: `0.057`) Top-1 mencapai `75.0%–83.3%`. Implikasi langsung untuk Tahap 3B: rekaman mandiri Multi-Persona Sesi C (jarak jauh / kedua tangan terlihat) dan augmentasi *resting non-dominant hand* / *hand-mask dropout* sangat krusial.
3. **Kesenjangan OOD Nyata vs Sintetis:** Pada `ood_test` nyata, FAR Natural OOD (IPN Hand) mencapai **`12.3%`** (`27/220`, mayoritas gestur klik/tunjuk jari memicu kelas `Dia` dan `Dimana`) dan FAR Hard OOD (WL-BISINDO) sebesar **`6.9%`** (`27/391`, terutama `Merah`, `Tuli`, `Hitam`). Kalibrasi ulang threshold pada `ood_val` nyata (Tahap 3B) diperlukan untuk menyeimbangkan FAR OOD dan False-Reject *unseen signer*.
