# Implementasi backend temporal Meiske — 17 November 2026

Backend prototipe 40 kata sudah dibangun dan dilatih pada GPU. Frontend kamera,
pengukuran stream nyata, dan deployment database belum dikerjakan pada tahap ini.
Dokumen ini memperbarui status implementasi setelah audit 15 November; temuan audit
tetap merupakan bukti kondisi pada tanggal audit, bukan kondisi kode terbaru.
Naskah laporan asli tidak diubah.

## Yang sudah tersedia

| Komponen | Implementasi dan bukti | Batas verifikasi |
|---|---|---|
| Persiapan dataset | [Manifest/split](../apps/backend/training/words/data.py), SHA-256, deduplikasi identik, pembagian grup sebelum fitur, inner holdout | Induk rekaman belum diketahui; split sementara berbasis file, satu pemeraga |
| Ekstraksi | [MediaPipe Tasks VIDEO](../apps/backend/training/words/extraction.py), reset tracker tiap video, aset versi/checksum, timestamp, cache berchecksum dan alasan pengecualian | Ekstraksi fitur berjalan di CPU pada environment terpisah; ini bukan training model |
| Fitur sekuens | [Preprocessing](../apps/backend/app/words/features.py), 49 titik xy + mask, aspect ratio, pusat/skala bahu, 15 Hz, durasi asli, celah pendek dan penolakan gap panjang | Gate kualitas masih perlu diuji pada kamera pengguna |
| Model temporal | [LSTM/GRU](../apps/backend/app/words/model.py), packed sequence, mask observasi terpisah dari panjang/padding | Belum mencakup ekspresi wajah; kecukupannya perlu dinilai dari error nyata |
| Training GPU | [Pipeline CUDA](../apps/backend/training/words/training.py), pembanding, early stop internal, refit, kebijakan validation, test terkunci | Satu seed; tidak membuktikan keunggulan statistik atau generalisasi antar-pemeraga |
| API | [word_main.py](../apps/backend/word_main.py), auth sebelum parsing, bounded payload, kontrak model/ekstraktor, keputusan bertipe, timeout, kapasitas, readiness | Pengujian HTTP melalui ASGI; Supabase nyata belum dihubungkan pada smoke test |
| Riwayat | [Event store](../apps/backend/app/words/events.py), UUID attempt, hash payload, retry idempotent, kepemilikan, SQLite/Supabase adapter | SQLite lokal tidak dibagikan ke modul kontribusi Supabase |
| Konteks Bunga | [Pemeriksaan event](../apps/backend/app/services/dataset_gateway.py) dan [upload](../apps/backend/app/services/dataset_service.py), FK event + owner pada [migrasi](../supabase/migrations/20261117090000_temporal_words.sql) | Perpindahan halaman, consent, recorder, dan kembali ke kamera menunggu frontend; migrasi remote belum diterapkan |
| Otomatisasi | [Referensi segmenter Python](../apps/backend/app/words/segmentation.py): prebuffer, deteksi gerak, akhir, re-arm, kata sama boleh diulang | Baru prototipe dan tes sintetis, belum port browser atau validasi stream BISINDO |

Kontrak API dan perintah pengoperasian terdapat di
[WORDS_API.md](../apps/backend/WORDS_API.md). Server inferensi tidak mengimpor
pipeline offline atau MediaPipe/YOLO. Default inferensi CPU bersifat eksplisit;
training menolak CPU dan tidak mempunyai fallback CPU.

## Data dan hasil yang benar-benar dijalankan

Sumber Kaggle dan lisensi MIT mengikuti keterangan Meiske. Versi unduhan dan
hubungan rekaman induk belum tersedia. Hash unik tidak membuktikan take independen.
Tidak ada klaim split bebas leakage turunan maupun evaluasi pemeraga baru.

| Subset | Video awal | Layak setelah ekstraksi |
|---|---:|---:|
| Train | 1.400 | 1.346 |
| Validation | 280 | 265 |
| Test terkunci | 320 | 307 |
| Total | 2.000 | 1.918 |

Awalnya setiap kelas memiliki 35/7/8 video. Sebanyak 79 video ditolak karena
`missing_frames` dan tiga karena `insufficient_observation`. Seluruh 40 kelas
tetap ada pada subset yang dibutuhkan. Inner training memakai 1.075 video fit
dan 271 selection. Jumlah per kelas dan pengecualian tersedia pada
[dataset_quality.json](backend-temporal-2026-11-17/dataset_quality.json).
Pengecualian tidak merata: Mandi hanya menyisakan 25/50 video (18/2/5), Pendek
33/50, dan Tinggi 37/50. Kegagalan ekstraksi kelas tersebut perlu ditinjau;
angka akurasi pada input layak saja tidak menggambarkan seluruh percobaan.

Training nyata menggunakan **NVIDIA GeForce RTX 4050 Laptop GPU, cuda:0**, Torch
2.11.0+cu130. Forward, loss, backward, optimizer, evaluasi kandidat dan refit
berjalan pada CUDA. Bukti perangkat, kernel, posisi parameter dan peak allocation
80.312.832 byte tersimpan pada [gpu.json](backend-temporal-2026-11-17/gpu.json).
Refit melakukan 3.060 optimizer steps pada CUDA. Artefak lokal berada di
`models/words/baseline-v1`; bobot, cache, dan video tidak dimasukkan Git.

Konfigurasi bersama: seed 17, hidden size 64, dropout 0,3, AdamW learning rate
0,001, weight decay 0,0001, batch 16, maksimal 100 epoch, early stop setelah
10 epoch tanpa perbaikan macro-F1 internal, gradient clipping 1. Parameter ini
konfigurasi awal yang diuji, bukan hasil optimasi menyeluruh.

| Kandidat | Parameter | Epoch dipilih / dijalankan | Akurasi selection internal | Macro-F1 selection internal |
|---|---:|---:|---:|---:|
| LSTM | 57.128 | 36 / 46 | 98,52% | 0,9853 |
| GRU | 43.496 | 43 / 53 | 98,15% | 0,9798 |
| Mean pooling + MLP (kontrol) | 12.072 | 96 / 100 | 87,08% | 0,8552 |

LSTM terpilih berdasarkan aturan macro-F1 internal yang ditetapkan pipeline,
lalu di-refit 36 epoch pada seluruh 1.346 video train yang layak. Validation luar
tidak digunakan untuk memilih arsitektur; test belum dibaca saat pembekuan model.
Perbandingan satu seed ini mendukung pilihan prototipe, belum klaim LSTM terbaik
secara umum. Bukti lengkap: [run_summary.json](backend-temporal-2026-11-17/run_summary.json).

Hasil validation luar: akurasi 98,49% dan macro-F1 0,9856 pada 265 video layak.
Test dibaca satu kali setelah artefak beku, menggunakan CUDA:

| Metrik test | Hasil dan denominator |
|---|---|
| Akurasi classifier, input layak | 300/307 = 97,72% |
| Macro-F1 classifier, 40 kelas | 0,9740 |
| Input gagal kualitas | 13/320 |
| Hasil diterima kebijakan skor | 301/320 = 94,06% dari seluruh percobaan |
| Kata benar dan diterima | 298/320 = 93,125% dari seluruh percobaan |
| Presisi hasil diterima | 298/301 = 99,00% |
| Penolakan skor pada input known yang layak | 6/307 = 1,95% |

Tidak semua penolakan adalah keberhasilan: kata known yang ditolak tetap
menurunkan keberhasilan produk. Confusion matrix, metrik tiap kelas, dan
pengecualian test disimpan pada
[test_report.json](backend-temporal-2026-11-17/test_report.json).
Contoh kelas yang perlu ditinjau adalah Berapa (F1 0,60 pada tujuh video layak).
Jangan menyesuaikan model/threshold menggunakan test yang sudah dibuka; gunakan
data pengembangan dan rancangan evaluasi baru untuk iterasi berikutnya.

Manifest model sengaja tetap immutable. Field `test_evaluated: false` di artefak
asli menjelaskan status **saat pembekuan**; pelaksanaan setelah pembekuan dicatat
terpisah dalam `test_report.json`. CLI menolak menimpa artefak beku dan mengulang
test yang sudah memiliki laporan secara diam-diam.

## Penolakan dan kegagalan layanan

Policy saat ini `experimental/development_only`, tau 0,80 dan margin 0,15,
berasal dari default provisional karena tidak ada kombinasi yang memenuhi semua
kendala diagnostik validation (coverage known >=85%, presisi accepted >=90%,
acceptance prefiks sintetis <=10%). Pada policy tersebut, 32,64% dari 530 prefiks
sintetis masih diterima. Ini peringatan empiris bahwa skor confidence belum cukup
untuk menyimpulkan kelengkapan gerakan. Prefiks tersebut tidak mempunyai penilaian
semantik independen dan bukan dataset OOD nyata.
Lihat [policy_search.json](backend-temporal-2026-11-17/policy_search.json).

| Skenario | Sudah diuji | Bukti/hasil yang belum tersedia |
|---|---|---|
| Isyarat di luar 40 kelas | Cabang keputusan skor rendah tersedia dan diuji pada API/runtime | FAR = accepted asing / semua attempt asing; rejection rate = rejected asing / semua attempt asing. [HASIL EKSPERIMEN: akan diisi] dari negatif nyata validation/test yang terpisah |
| Gerakan tidak lengkap | Diagnostik prefiks validation dan penolakan durasi pendek | Rejection rate semantik dan false accept gerakan terpotong: [HASIL EKSPERIMEN: akan diisi] dari rekaman gerakan sengaja tidak selesai beserta anotasi rujukan |
| Tangan tidak tertangkap | Preprocessing `no_hands` → `INVALID_INPUT`; smoke test memakai model asli | Keandalan tracking pada kamera desktop/mobile: [HASIL EKSPERIMEN: akan diisi] melalui stream kosong/oklusi/keluar frame |
| Layanan inferensi gagal | Unit/API menguji timeout 504, exception 503, tanpa event sukses; slot tetap terpakai sampai worker selesai | Recovery jaringan, resume stream, dan pesan visual: [HASIL EKSPERIMEN: akan diisi] melalui fault injection browser/server |

Ambang tau/margin sekarang bukan ambang FAR yang sudah tervalidasi. Tetapkan
target penerimaan FAR bersama kebutuhan produk dan pilih policy pada negatif
validation nyata, lalu ukur sekali pada negatif test. Jangan memaksa setiap error
layanan menjadi isyarat asing atau mengarahkan kamera kosong ke kontribusi.

## Verifikasi dan batas kelengkapan

- Regresi terakhir: **211 passed, 38 skipped**; 36 skip karena alat media legacy
  FFmpeg/FFprobe/prlimit tidak lengkap, satu parity ONNX legacy opsional, dan satu
  smoke model asli yang memerlukan opt-in. Suite database live sengaja tidak
  dijalankan karena tidak ada layanan remote pada pengujian ini.
- Coverage layanan `app` + `word_main`: **86,67% lines / 70,56% branches**,
  melampaui gate existing 70%/60%. Pipeline offline tetap diuji melalui tes split,
  model, penolakan CPU, dan run CUDA nyata; tidak dimasukkan sebagai modul layanan.
- Smoke opt-in terpisah: **1 passed**. Model terlatih asli membaca cache validation,
  menghasilkan 10 recognized, satu unrecognized, satu invalid input, retry satu
  event tetap satu, dan riwayat berisi 12 event. Auth fixture serta SQLite sementara
  dipakai pada smoke ini; autentikasi JWT diverifikasi pada tes API lainnya.
- SQL/RLS: **221 assertion, 0 gagal**, seluruh migrasi direplay pada PGlite
  0.5.13/PostgreSQL 18.6 dengan fixture Auth/Storage dan pgTAP 0.0.14. Ini belum
  validasi stack Supabase/PostgreSQL 15 atau migration remote.

Ringkasan bukti: [coverage_summary.json](backend-temporal-2026-11-17/coverage_summary.json),
[smoke_report.json](backend-temporal-2026-11-17/smoke_report.json).
Pada sepuluh pengulangan **satu klip validation** di proses lokal, median waktu
model inferensi CPU 0,93 ms dan preprocessing + model 4,93 ms; p95 masing-masing
1,23 dan 8,42 ms. Ini diagnostik kecil yang mengecualikan ekstraksi landmark,
endpointing, jaringan, auth, persistensi, dan render. Bukan bukti latensi real-time
desktop/mobile atau benchmark beban banyak pengguna.

## Langkah berikutnya sebelum produk end-to-end

1. Terapkan migrasi melalui workflow database yang dipilih, sediakan model pada
   server, isi konfigurasi Supabase, lalu uji autentikasi/riwayat dan referensi
   kontribusi pada stack integrasi. Gunakan Supabase event store agar event dikenal
   modul Bunga; SQLite development tidak mencukupi integrasi tersebut.
2. Bangun frontend setelah backend ini: ekstraksi browser, parity landmark dengan
   Python, ring buffer, port segmenter, request final per attempt, stale-response
   guard, visual state, dan riwayat kata. Kata berulang tanpa tombol per kata
   tetap persyaratan; jeda netral merupakan rancangan interaksi yang perlu diuji.
3. Sambungkan tindakan kontribusi ke recorder Bunga dengan event milik pengguna,
   consent, dan kembali ke pengenalan. Tidak ada training otomatis dari unggahan.
4. Rekam data pengembangan negatif/stream, tinjau kegagalan landmark Mandi/Pendek/
   Tinggi, dan kalibrasi policy. Evaluasi perangkat desktop/mobile dan alur gagal/
   kembali; isi metrik OOD, segmentasi, duplikasi, serta latensi kamera-ke-render.
5. Isi Bab 4 hanya dengan komponen dan hasil terverifikasi di atas, lalu perbarui
   Bab 5 sesuai batas satu pemeraga dan split provisional. Hasil frontend, stream,
   OOD, dan lintas pemeraga tetap placeholder sampai benar-benar diuji.
