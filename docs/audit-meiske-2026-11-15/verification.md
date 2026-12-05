# Catatan verifikasi audit Meiske

Tanggal audit: 15 November 2026, Asia/Jakarta. Snapshot sumber `f5def5cbcad029c35cace81794c8319b0010972b`. Naskah asli mempunyai SHA-256 `7b9a382869e04a455848768d2e2a2cb9330a15787fc096901be1f64167d17040` dan tidak diubah.

## Pemeriksaan yang selesai

1. Inventaris file, hash SHA-256, dan parsing metadata MP4 pada seluruh baseline:

   `rtk proxy python3 docs/audit-meiske-2026-11-15/collect_evidence.py`

   Hasil: 2.000 MP4, 40 direktori label × 50, 2.000 hash berbeda; tidak ada kegagalan parsing header. Durasi container 1,493333–3,84 detik; 1.848 di bawah tiga detik. Dimensi header 400×300 dan sample-average FPS 29,97003. Metadata bukan anotasi awal/akhir gerakan. Tidak ada signer/sesi/sumber yang disimpulkan dari nama file.

2. Pembacaan setiap frame menggunakan OpenCV pada environment proyek:

   `rtk proxy /home/meiske/miniconda3/envs/signify-backend/bin/python docs/audit-meiske-2026-11-15/collect_evidence.py --decode`

   Hasil: OpenCV 4.13.0 membuka 2.000/2.000 video; seluruh 142.023 frame terbaca, jumlah per file sesuai sample_count header. Seluruh frame hasil decode 400×300. Bukti `decode_inventory.csv` dan `decode_summary.json`. Ini pemeriksaan teknis pembacaan frame, belum uji semantik BISINDO, identitas pemeraga, audio, near-duplicate, landmark, atau decoder FFmpeg dalam mode strict-error.

3. Verifikasi checksum model alfabet:

   Dijalankan oleh collect_evidence.py. SHA-256 best.onnx lokal cocok dengan manifest; manifest berisi 26 label A–Z dan architecture yolo11n. Pemeriksaan checksum tidak menjalankan inferensi atau mengukur akurasi.

4. Tes fungsi frontend dari `apps/frontend`:

   `rtk proxy pnpm exec vitest run lib/translateApi.test.ts lib/translateState.test.ts lib/yoloPreprocess.test.ts lib/yoloPostprocess.test.ts hooks/useDatasetRecorder.test.ts lib/dataset/api.test.ts`

   Output akhir: `Test Files 6 passed (6)` dan `Tests 62 passed (62)`, exit code 0. Tes facade inferensi memock runtime model. Hasil tidak berlaku sebagai accuracy, macro-F1, penolakan OOD, atau latensi model temporal. Hanya enam berkas ini yang dieksekusi; tidak mengklaim seluruh frontend lulus.

5. Koleksi tes dataset backend pada environment proyek:

   `rtk proxy timeout 30s /home/meiske/miniconda3/envs/signify-backend/bin/python -m pytest apps/backend/tests/dataset --confcutdir=apps/backend/tests/dataset --collect-only -q`

   Output akhir: `176 tests collected in 0.40s`, exit code 0. Koleksi bukan eksekusi dan bukan 176 tes lulus.

## Pemeriksaan tanpa putusan eksekusi

Percobaan pertama memakai Python default:

`rtk proxy python3 -m pytest apps/backend/tests/dataset --confcutdir=apps/backend/tests/dataset -q`

Berakhir exit code 2: sembilan collection error karena modul fastapi tidak tersedia pada Python default 3.13. Ini masalah environment yang dipilih, bukan bukti bug backend. Environment signify-backend Python 3.11 ditemukan memiliki FastAPI, pytest, Torch, Ultralytics, dan OpenCV.

Percobaan eksekusi ulang:

`rtk proxy /home/meiske/miniconda3/envs/signify-backend/bin/python -m pytest apps/backend/tests/dataset --confcutdir=apps/backend/tests/dataset -q`

Tidak memberikan output hasil sampai proses dihentikan melalui interrupt, exit code 130. Tidak ditetapkan sebagai lulus atau gagal, dan penyebab hang tidak dipastikan. Koleksi terpisah kemudian selesai dengan 176 tes. Tidak ada klaim kegagalan keamanan, backend rusak, atau hasil integrasi produksi berdasarkan kejadian ini. FFmpeg/FFprobe tidak tersedia pada PATH yang diperiksa sehingga pengujian decoder existing juga belum menjadi bukti audit ini.

## Batas lingkup

Tidak dilakukan training, inferensi temporal, pemilihan split/threshold, validasi label oleh ahli, inspeksi identitas pemeraga, akses Supabase remote, migrasi/deployment, atau UAT. Hasil eksperimen temporal tetap `[HASIL EKSPERIMEN: akan diisi]` dengan prosedur pada naskah revisi. Data mentah tidak diubah; file video tetap berada pada direktori data yang diabaikan Git.

Naskah hasil revisi dan log perubahan dihasilkan oleh `build_revision.py`. Pemeriksaan akhir mencakup keberadaan Bab I–V, tautan lokal, keutuhan naskah asli, placeholder hasil, konsistensi referensi tabel, serta diff whitespace.

## Pembaruan setelah klarifikasi 16 November

`clarifications_2026-11-16.json` mencatat sumber Kaggle, satu pemeraga menurut pengamatan Meiske, MIT menurut bagian License yang dibaca Meiske, target desktop/mobile, pendaftaran 7 Desember, dan pilihan otomatis kata berulang tanpa tombol per kata. Teks pada tautan MIT berhasil dibaca melalui web; metadata lisensi Kaggle belum berhasil dibaca independen. Sumber, observasi pengguna, dan verifikasi teknis tidak disamakan.

Naskah revisi dihasilkan ulang dengan `build_revision.py` dan `clarification_revision.py`; log memuat 58 perubahan. Plan aktif D01–D09 mencakup segmentasi otomatis dan pengujian stream selama 15 hari Senin–Jumat sebelum pendaftaran, dengan target kandidat 4 Desember yang dinyatakan agresif. Plan normal sebelum klarifikasi disimpan sebagai riwayat, bukan plan pelaksanaan aktif.

Pemeriksaan pembaruan: tautan/anchor lokal, struktur Bab I–V, kebutuhan otomatis tanpa kontrol per kata, protokol satu pemeraga tanpa klaim signer-independent, keterpisahan tanggal pendaftaran/sidang, placeholder hasil, sintaks helper dokumen, serta hash naskah asli. Tidak ada training, perubahan kode aplikasi, atau pengujian model baru dalam pembaruan dokumen ini; hasil 62 tes frontend tetap berasal dari audit awal dan tidak dihitung ulang sebagai bukti baru.
