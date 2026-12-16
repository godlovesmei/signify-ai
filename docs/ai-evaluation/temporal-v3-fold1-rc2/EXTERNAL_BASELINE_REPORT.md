# Laporan Audit Baseline Eksternal — `temporal-v3-fold1-rc2` (Data "Before" Bab IV TA)

- **Dibuat pada:** `2026-12-16T13:20:26.568312+00:00`
- **Artefak Model (Frozen / Tidak Diubah):** `temporal-v3-fold1-rc2` (`BIGRU_ATTN`, `bisindo.xy49.v2`, `artifact_hash=f85b681af3c2...`, `signer_independent=True`)
- **Kebijakan Penolakan Aktif (Frozen):** `threshold=0.5`, `margin=0.0`, `temperature=0.99`, `energy_threshold=-5.8714` (`ood_validated=True`)
- **Isolasi Anti-Leakage:** `ood_unknown_sign/reserve` (`425` klip), 4 kelas karantina beda dialek (`200` klip), dan `ood_val` (`251` klip) **tidak disentuh** pada audit ini.

---

## 1. Ringkasan Eksekutif (Baseline "Before")

| Kelompok Uji Eksternal | Klip Layak (L2) / Total | Metrik Utama | Wilson 95% CI / Catatan |
|---|---:|---|---|
| **Unseen-Signer Positif (5 kelas WL-BISINDO)** | 245 / 250 | Top-1 Raw Acc: **89.8%** · Final Success: **71.8%** · False-Reject: **28.2%** | Final Success CI 65.9%–77.1% |
| **Unseen-Signer Locked Test (`wl_signer_04`)** | 50 / 50 | Top-1 Raw Acc: **98.0%** · Final Success: **60.0%** | Pembanding langsung "Before vs After" Tahap 3B |
| **`ood_test` Hard OOD (12 kelas WL-BISINDO)** | 391 / 400 | FAR: **4.3%** · Semantic Rej: **95.7%** | FAR CI 2.7%–6.9% |
| **`ood_test` Natural OOD (IPN Hand, 13 subjek)** | 220 / 234 | FAR: **1.4%** · Semantic Rej: **98.6%** | FAR CI 0.5%–3.9% |
| **Gabungan `ood_test` (Hard + Natural)** | 611 / 634 | FAR: **3.3%** · Semantic Rej: **96.7%** | Total Safe Rej (all 634): 96.8% |
| **`ood_ambiguous_partial` (`Pagi/Siang/Sore/Malam`)** | 192 / 200 | Recognized: **0.0%** · Unrecognized: **100.0%** | Analisis kasus batas terpisah (lihat §4) |
| **`ood_no_hand` U-03 (RAVDESS Actor 01)** | 0 / 48 | False `RECOGNIZED`: **0.0% (0/48)** | 100.0% ditolak di gerbang `INVALID_INPUT` |

---

## 2. Evaluasi 5 Kelas *Unseen-Signer* Positif WL-BISINDO

Evaluasi terhadap 5 kelas yang terverifikasi identik secara dialek (`Belajar`, `Kapan`, `Makan`, `Saya`, `Siapa`; 250 percobaan, **245 klip L2 usable**):

- **Top-1 Classifier Accuracy (raw argmax, usable):** 89.8% (220/245, 95% CI 85.4%–93.0%)
- **Top-3 Classifier Accuracy (usable):** 95.5% (234/245, 95% CI 92.1%–97.5%)
- **Final Success (`RECOGNIZED` & benar, usable):** 71.8% (176/245, 95% CI 65.9%–77.1%)
- **False-Reject (`UNRECOGNIZED`, usable):** 28.2% (69/245, 95% CI 22.9%–34.1%) (Top-1 sebenarnya benar: `44`, Top-1 salah: `25`)
- **False-Accept Salah Kelas (`RECOGNIZED` & salah, usable):** 0.0% (0/245, 95% CI 0.0%–1.5%)
- **Penyebab Penolakan (`score_logits` runtime):** `high_ood_energy` = **43**, `insufficient_score_or_margin` (low confidence) = **26**
- **Dekomposisi Gerbang Penolakan Granular:** `energy_only` = **43**, `low_confidence_or_margin_only` = **0**, `both_energy_and_low_confidence` = **26**

### Rincian per Kelas (5 Kelas Lolos Review)

| Kelas | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) | Salah Kelas (`RECOGNIZED`) | Rej: `high_ood_energy` vs `low_conf` | Gate: `E-only` / `C-only` / `Both` | Top-2 Prediksi Model |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Belajar** | 46/50 | 100.0% | 89.1% | 10.9% (5) | 0.0% (0) | 5 vs 0 | 5 / 0 / 0 | Belajar (46) |
| **Kapan** | 50/50 | 88.0% | 72.0% | 28.0% (14) | 0.0% (0) | 7 vs 7 | 7 / 0 / 7 | Kapan (44), Berapa (6) |
| **Makan** | 49/50 | 81.6% | 59.2% | 40.8% (20) | 0.0% (0) | 14 vs 6 | 14 / 0 / 6 | Makan (40), Pendek (8) |
| **Saya** | 50/50 | 80.0% | 62.0% | 38.0% (19) | 0.0% (0) | 13 vs 6 | 13 / 0 / 6 | Saya (40), Sabar (9) |
| **Siapa** | 50/50 | 100.0% | 78.0% | 22.0% (11) | 0.0% (0) | 4 vs 7 | 4 / 0 / 7 | Siapa (50) |

### Rincian per `positive_split` (Kunci Pembanding Tahap 3B)

| Split Pemeraga | Pemeraga | Usable / Total | Top-1 Raw Acc | Final Success | False-Reject (`UNRECOGNIZED`) |
|---|---|---:|---:|---:|---:|
| `retrain_candidate` | `wl_signer_00..02` | 150/150 | 100.0% (150/150, 95% CI 97.5%–100.0%) | 95.3% (143/150, 95% CI 90.7%–97.7%) | 4.7% (7/150, 95% CI 2.3%–9.3%) |
| `unseen_val` | `wl_signer_03` | 45/50 | 46.7% (21/45, 95% CI 32.9%–60.9%) | 6.7% (3/45, 95% CI 2.3%–17.9%) | 93.3% (42/45, 95% CI 82.1%–97.7%) |
| `locked_unseen_test` | `wl_signer_04` | 50/50 | 98.0% (49/50, 95% CI 89.5%–99.6%) | 60.0% (30/50, 95% CI 46.2%–72.4%) | 40.0% (20/50, 95% CI 27.6%–53.8%) |

---

## 3. Evaluasi Penolakan Isyarat Tidak Teridentifikasi (`ood_test`)

### A. `ood_test` Hard OOD — Isyarat Valid di Luar 40 Kelas (WL-BISINDO, 12 Kelas, 3 Pemeraga)
- **FAR (usable, `n=391`):** 4.3% (17/391, 95% CI 2.7%–6.9%)
- **Semantic Rejection Rate (usable):** 95.7% (374/391, 95% CI 93.1%–97.3%)
- **Total Safe Rejection Rate (all attempts, `n=400`):** 95.8% (383/400, 95% CI 93.3%–97.3%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `183`, `insufficient_score_or_margin` = `191`
- **Dekomposisi Gerbang:** `energy_only` = `183`, `low_confidence_or_margin_only` = `0`, `both` = `191`

| Kelas Hard OOD | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| **Merah** | 35/35 | 22.9% (8/35) | 77.1% | Siapa (8) |
| **Teman** | 35/35 | 22.9% (8/35) | 77.1% | Menulis (8) |
| **Mengapa** | 35/35 | 2.9% (1/35) | 97.1% | Berapa (1) |
| **Air** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Berangkat** | 34/35 | 0.0% (0/34) | 100.0% | — |
| **Datang** | 32/35 | 0.0% (0/32) | 100.0% | — |
| **Hitam** | 31/35 | 0.0% (0/31) | 100.0% | — |
| **Keluarga** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Maaf** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Motor** | 30/30 | 0.0% (0/30) | 100.0% | — |
| **Rumah** | 35/35 | 0.0% (0/35) | 100.0% | — |
| **Tuli** | 29/30 | 0.0% (0/29) | 100.0% | — |

### B. `ood_test` Natural OOD — Gerakan Tangan Non-Isyarat (IPN Hand, 13 Subjek)
- **FAR (usable, `n=220`):** 1.4% (3/220, 95% CI 0.5%–3.9%)
- **Semantic Rejection Rate (usable):** 98.6% (217/220, 95% CI 96.1%–99.5%)
- **Total Safe Rejection Rate (all attempts, `n=234`):** 98.7% (231/234, 95% CI 96.3%–99.6%)
- **Penyebab Penolakan (runtime):** `high_ood_energy` = `131`, `insufficient_score_or_margin` = `86`
- **Dekomposisi Gerbang:** `energy_only` = `131`, `low_confidence_or_margin_only` = `0`, `both` = `86`

| Gestur IPN Hand | Usable / Total | FAR (Usable) | Semantic Rejection (Usable) | Label 40-Kata Paling Sering Terpicu Salah |
|---|---:|---:|---:|---|
| `D0X:non_gesture` | 11/24 | 9.1% (1/11) | 90.9% | Siapa (1) |
| `G08:double_click_one_finger` | 13/14 | 7.7% (1/13) | 92.3% | Dia (1) |
| `G01:click_one_finger` | 23/23 | 4.3% (1/23) | 95.7% | Dia (1) |
| `G02:click_two_fingers` | 24/24 | 0.0% (0/24) | 100.0% | — |
| `G03:throw_up` | 26/26 | 0.0% (0/26) | 100.0% | — |
| `G04:throw_down` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G05:throw_left` | 25/25 | 0.0% (0/25) | 100.0% | — |
| `G06:throw_right` | 19/19 | 0.0% (0/19) | 100.0% | — |
| `G07:open_twice` | 16/16 | 0.0% (0/16) | 100.0% | — |
| `G09:double_click_two_fingers` | 14/14 | 0.0% (0/14) | 100.0% | — |
| `G10:zoom_in` | 12/12 | 0.0% (0/12) | 100.0% | — |
| `G11:zoom_out` | 12/12 | 0.0% (0/12) | 100.0% | — |

---

## 4. Analisis Kasus Batas Terpisah: `ood_ambiguous_partial` (`Pagi`, `Siang`, `Sore`, `Malam`)

Keempat kata waktu ini merupakan sub-bagian dari kelas majemuk `Selamat Pagi/Siang/Sore/Malam`, sehingga dilaporkan **terpisah** dari Hard OOD:
- **Accepted (`RECOGNIZED` apapun, usable `n=192`):** 0.0% (0/192, 95% CI 0.0%–2.0%)
- **Rejected (`UNRECOGNIZED`, usable):** 100.0% (192/192, 95% CI 98.0%–100.0%)
- **Diterima tepat sebagai pasangan `Selamat <Waktu>`:** 0.0% (0/192, 95% CI 0.0%–2.0%)

| Token Parsial | Pasangan Majemuk | Usable / Total | `RECOGNIZED` (Semua) | `RECOGNIZED` → Pasangan `Selamat ...` | `UNRECOGNIZED` | Top-2 Prediksi Raw |
|---|---|---:|---:|---:|---:|---|
| **Malam** | `Selamat Malam` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Selamat Malam (45), Pendek (2) |
| **Pagi** | `Selamat Pagi` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Selamat Pagi (34), Saya (12) |
| **Siang** | `Selamat Siang` | 47/50 | 0.0% (0) | 0.0% (0) | 100.0% (47) | Halo (21), Selamat Siang (17) |
| **Sore** | `Selamat Sore` | 49/50 | 0.0% (0) | 0.0% (0) | 100.0% (49) | Selamat Sore (23), Tinggi (14) |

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
| `wl_signer_02` | `retrain_candidate` | 60/60 | 100.0% | 100.0% | 91.7% | 0.058 | 0.616 |
| `wl_signer_03` | `unseen_val` | 45/50 | 46.7% | 75.6% | 6.7% | 0.723 | 0.739 |
| `wl_signer_04` | `locked_unseen_test` | 50/50 | 98.0% | 100.0% | 60.0% | 0.050 | 0.440 |

1. **Dominasi Penolakan `high_ood_energy` pada *Unseen Signer*:** Dari total `69` penolakan salah (`UNRECOGNIZED`) pada 5 kelas positif WL-BISINDO, **`43` (`62.3%`)** ditolak **semata oleh `energy_threshold=-5.8714`** padahal `confidence >= 0.5` (termasuk **`44`** klip yang Top-1-nya sebenarnya benar). Hal ini membuktikan ambang energi yang dikalibrasi hanya dari 1 pemeraga terlalu ketat terhadap pergeseran distribusi pemeraga baru.
2. **Shortcut Tangan Non-Dominan (*Spurious Mask Bias*):** Pada `wl_signer_03` (`mean_left_hand_frac=0.723` karena framing kamera lebih lebar sehingga tangan kiri yang diam tetap masuk frame), model 1-pemeraga jatuh ke `0.0%` Top-1 (`32/45` diprediksi `Tinggi`, `7/45` `Pendek`), sedangkan pada pemeraga dengan tangan kiri di luar frame (`wl_signer_00`: `0.020`, `wl_signer_01`: `0.057`) Top-1 mencapai `75.0%–83.3%`. Implikasi langsung untuk Tahap 3B: rekaman mandiri Multi-Persona Sesi C (jarak jauh / kedua tangan terlihat) dan augmentasi *resting non-dominant hand* / *hand-mask dropout* sangat krusial.
3. **Kesenjangan OOD Nyata vs Sintetis:** Pada `ood_test` nyata, FAR Natural OOD (IPN Hand) mencapai **`1.4%`** (`3/220`, mayoritas gestur klik/tunjuk jari memicu kelas `Dia` dan `Dimana`) dan FAR Hard OOD (WL-BISINDO) sebesar **`4.3%`** (`17/391`, terutama `Merah`, `Tuli`, `Hitam`). Kalibrasi ulang threshold pada `ood_val` nyata (Tahap 3B) diperlukan untuk menyeimbangkan FAR OOD dan False-Reject *unseen signer*.
