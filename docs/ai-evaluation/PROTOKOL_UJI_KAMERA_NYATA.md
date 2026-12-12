# Panduan Praktis Uji Kamera Nyata — AI Evaluation Lab (`/words/eval`)

Dokumen ini memandu langkah demi langkah cara mengumpulkan data uji **Fase 3 (Ketahanan Dunia Nyata: Pemeraga Baru, Variasi Lingkungan, U-01 OOD, U-02 Gerakan Terpotong, U-03 Oklusi, & Stream Kontinu)** menggunakan fitur **Lab Pengujian AI Kamera Live** yang sudah tertanam langsung di aplikasi.

> **Keunggulan memakai `/words/eval` dibanding rekam manual:**
> - Tidak perlu menebak kata/skenario apa yang harus direkam — seluruh prompt muncul langkah demi langkah di layar.
> - Dilengkapi **video panduan BISINDO** sehingga pemeraga baru (*unseen signer*) yang belum hafal gerakan tetap bisa meniru dengan benar.
> - Menjalankan model **`temporal-v2` ONNX asli** langsung di browser **tanpa mencemari riwayat `/history` pengguna**.
> - Otomatis menghitung **Akurasi / FAR / Rejection / `INVALID_INPUT` + Wilson 95% CI + Latensi E2E + Actual FPS**, lalu mengekspor **JSON**, **CSV**, dan **ringkasan Markdown** dengan 1 klik.

---

## 1. Cara Membuka Lab Uji AI Kamera Live

1. Jalankan aplikasi (`pnpm --dir apps/frontend dev` atau buka URL deployment staging/produksi) dan masuk dengan akun workspace.
2. Buka halaman `/recognize?mode=words` → klik tombol **Diagnostik** → klik **Buka Lab Uji AI Kamera Live**, atau buka langsung route `/words/eval`.
3. Isi **Metadata Kondisi Sesi** di bagian atas sebelum menyalakan kamera:
   - **Kode Pemeraga (Anonim):** mis. `P01_Meiske`, `P02_Bunga`, `P03_Rekan` *(jangan masukkan nama lengkap/email demi privasi)*.
   - **Pencahayaan:** `Terang (normal)`, `Redup`, atau `Backlight (lawan cahaya)`.
   - **Latar Belakang:** `Polos` atau `Ramai / Kompleks`.
   - **Jarak & Sudut:** `Normal (~1 m)`, `Dekat`, `Jauh`, atau `Sudut Miring`.
   - **Label Perangkat:** otomatis terdeteksi (mis. `Desktop-Chrome`, `Mobile-Chrome`), boleh diperjelas (mis. `Laptop-RTX4050-Chrome` atau `Android-Pixel-Chrome`).

---

## 2. Daftar Sesi yang Disarankan (Checklist Praktis)

Untuk mendapatkan bukti kuat dan jujur untuk **Bab IV & Sidang TA**, jalankan 5 protokol berikut secara berurutan dan klik **Unduh JSON** di akhir setiap sesi, lalu simpan semua file `.json` ke satu folder lokal (mis. `data/bisindo_kata/live_eval_sessions/`):

### A. Pemeraga Baru & Variasi Lingkungan (`Pemeraga & Lingkungan`)
- **Sesi 1 (Baseline Pemeraga Baru 1 — Terang, Latar Polos, Normal):**
  - Pilih preset **Pilot 10 Kata Representatif** (atau **40 Kata Penuh** jika waktu mencukupi).
  - Aktifkan kamera → lihat video panduan bila perlu → peragakan kata di depan bahu lalu diam ~0,5 detik.
  - Setelah selesai, klik **Unduh JSON** (`signify-eval-unseen-signer-P01-...json`).
- **Sesi 2 (Pemeraga Baru 2 — mis. Bunga / rekan lain):**
  - Ubah Kode Pemeraga ke `P02` → jalankan **Pilot 10 Kata** → **Unduh JSON**.
- **Sesi 3 (Variasi Lingkungan — Redup / Backlight / Latar Ramai):**
  - Ubah dropdown Pencahayaan menjadi `Redup` atau `Backlight` (dan/atau Latar `Ramai`), jalankan **Pilot 10 Kata** → **Unduh JSON**.

### B. U-01: Gestur Asing / OOD (`U-01 OOD Asing`)
- Terdapat **15 langkah terpandu** (10 kata BISINDO di luar 40 kosakata: *Rumah, Sekolah, Ibu, Bapak, Buku, Mobil, Kucing, Hujan, Kopi, Pintu* + 5 gerakan non-isyarat: *Melambai, Menggaruk kepala, Menunjuk, Tepuk tangan, Merapikan baju/kacamata*).
- Peragakan tiap prompt lalu diam ~0,5 detik. Jika gerakan halus tidak memicu segmenter otomatis, klik tombol **Tangkap Jendela 3,0 Detik** agar segmen tetap dinilai oleh model.
- **Target Tabel 3.9:** `FAR ≤ 10%`, `Penolakan semantik ≥ 90%`.
- *(Untuk target penuh 100 percobaan, cukup ulangi 15 langkah ini beberapa putaran pada pemeraga/kondisi berbeda, lalu gabungkan lewat CLI agregator).*

### C. U-02: Gerakan Tidak Lengkap (`U-02 Terpotong`)
- Terdapat **10 langkah terpandu** (kata panjang/frasa seperti *Terima Kasih*, *Selamat Pagi*, *Apa Kabar*, *Belajar*, dll.).
- Lihat video contoh penuhnya, lalu peragakan **hanya ~30–45% awal gerakan** dan hentikan tangan di tengah jalan.
- **Target Tabel 3.9:** `Penolakan semantik ≥ 90%`, `False accept ≤ 10%`.

### D. U-03: Tanpa Tangan / Oklusi + Kontrol Positif 1 Tangan (`U-03 Oklusi`)
- Terdapat **10 langkah terpandu**:
  - 6 skenario negatif (2× kamera kosong, 2× kedua tangan keluar frame, 2× tangan tertutup objek) → gunakan tombol **Tangkap Jendela 3,0 Detik**.
  - 4 kontrol positif isyarat 1 tangan (*Saya, Kamu, Halo, Baik*) → peragakan normal agar terbukti sistem **tidak menyamakan 1 tangan sah dengan input rusak**.
- **Target Tabel 3.9:** `INVALID_INPUT ≥ 95%`, `False RECOGNIZED = 0%`.

### E. Stream Kontinu 5 Kata Otomatis (`Stream Kontinu`)
- Terdapat **4 rangkaian × 5 kata** (termasuk **Rangkaian 1** yang mengulang kata sama `Halo → Halo → Makan → Terima Kasih → Tidur`).
- Klik **Mulai Rekam Rangkaian 5 Kata** → peragakan kelima kata berturut-turut dengan jeda diam singkat ~0,5–1 detik antar kata (tanpa menekan tombol apa pun!) → setelah selesai dan diam ~1 detik, klik **Selesai & Nilai Rangkaian**.
- **Target Bab 3.5:** `Event Recall/Precision ≥ 80%`, `Duplicate commits ≤ 5%`, `E2E P95 ≤ 1.000 ms`.

---

## 3. Menggabungkan Semua Sesi ke Satu Laporan Bab IV (Otomatis)

Setelah kamu mengumpulkan file `.json` dari Desktop, Mobile, dan beberapa pemeraga ke dalam folder `data/bisindo_kata/live_eval_sessions/`, jalankan satu perintah CLI berikut dari root repository:

```bash
/home/meiske/miniconda3/envs/signify-backend/bin/python apps/backend/scripts/words.py eval-live-sessions \
  --sessions-dir data/bisindo_kata/live_eval_sessions \
  --output docs/ai-evaluation/temporal-v2/live_sessions_summary.json
```

Perintah tersebut otomatis menghitung:
- Rekap gabungan per protokol (`unseen-signer`, `u01-ood`, `u02-incomplete`, `u03-occlusion`, `live-stream`) beserta **Wilson 95% Confidence Interval**.
- Rekap akurasi per kondisi lingkungan (`lighting|background|distance`).
- Distribusi **Latensi E2E (P50/P95)**, **Inferensi ONNX**, **Actual FPS**, dan **Cold Start** lintas perangkat.

> **Aturan Anti Data Leakage:** Apabila hasil U-01/U-02/Stream nyata menunjukkan perlunya penyesuaian `energy_threshold` atau parameter segmenter, pisahkan rekaman ke folder `dev_live` (untuk kalibrasi) dan `test_live` (terkunci untuk evaluasi akhir). Jangan pernah mengkalibrasi threshold menggunakan data test yang sama dengan angka yang dilaporkan.
