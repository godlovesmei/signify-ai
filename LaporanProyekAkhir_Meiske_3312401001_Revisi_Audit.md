**PENGEMBANGAN MODUL PENGENALAN REAL-TIME 40 KOSAKATA BISINDO BERBASIS MODEL TEMPORAL DENGAN UMPAN BALIK VISUAL DAN PENANGANAN ISYARAT TIDAK TERIDENTIFIKASI PADA SIGNIFY AI**

Draf Laporan Proyek Akhir setelah Audit

> Catatan versi: Bab I–V pada draf ini merekam hasil audit 15–16 November 2026.
> Backend kemudian diimplementasikan dan dilatih pada GPU. Bukti aktual, hasil
> evaluasi, serta bagian yang masih menunggu frontend tersedia pada
> [pembaruan implementasi 17 November](docs/Implementasi_Backend_Temporal_Meiske_2026-11-17.md).

Disusun oleh:

**Meiske Priskilla Sahertian**

**3312401001**

![Logo Politeknik Negeri Batam](data:image/png;base64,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)

**PROGRAM STUDI D3 TEKNIK INFORMATIKA**

**JURUSAN TEKNIK INFORMATIKA**

**POLITEKNIK NEGERI BATAM**

**2026**

Tahun Akademik 2026–2027

<a id="kata-pengantar"></a>
# KATA PENGANTAR

Puji syukur penulis panjatkan kepada Tuhan Yang Maha Esa atas rahmat dan penyertaan-Nya sehingga proposal Proyek Akhir yang berjudul “Pengembangan Modul Pengenalan Real-Time 40 Kosakata BISINDO Berbasis Model Temporal dengan Umpan Balik Visual dan Penanganan Isyarat Tidak Teridentifikasi pada Signify AI” dapat disusun.

Proposal ini disusun sebagai bagian dari pelaksanaan Proyek Akhir pada Program Studi D3 Teknik Informatika, Jurusan Teknik Informatika, Politeknik Negeri Batam. Pengembangan dilaksanakan dalam tim Signify AI, dengan laporan individu yang menitikberatkan pada pengenalan kata dinamis, layanan inferensi temporal, umpan balik visual, dan mekanisme tindak lanjut terhadap hasil yang belum teridentifikasi. Ruang lingkup dirancang untuk menghasilkan alur perangkat lunak yang terintegrasi dan dapat diuji.

Penulis menyampaikan terima kasih kepada pimpinan dan dosen Program Studi Teknik Informatika, dosen pembimbing Proyek Akhir, keluarga, serta Bunga Citra Lestari Situmorang selaku rekan satu tim atas dukungan dalam proses pendidikan dan penyusunan rencana pengembangan. Penulis mengharapkan masukan untuk menyempurnakan rancangan dan pelaksanaan proyek.

Naskah ini merupakan proposal. Hasil implementasi, pengujian, dan penerimaan pengguna akan dilaporkan setelah kegiatan dilaksanakan. Bab IV menyajikan rencana implementasi dan pengujian modul individu sebagai pelengkap struktur proposal pada template, sehingga tidak memuat hasil empiris yang belum diperoleh.

Batam, 19 September 2026

Meiske Priskilla Sahertian

<a id="daftar-isi"></a>
# DAFTAR ISI

- [KATA PENGANTAR](#kata-pengantar)
- [DAFTAR TABEL](#daftar-tabel)
- [DAFTAR GAMBAR](#daftar-gambar)
- [DAFTAR LAMPIRAN](#daftar-lampiran)
- [ABSTRAK](#abstrak)
- [BAB I PENDAHULUAN](#bab-i-pendahuluan)
  - [1.1. Latar Belakang](#11-latar-belakang)
  - [1.2. Rumusan Masalah](#12-rumusan-masalah)
  - [1.3. Tujuan](#13-tujuan)
  - [1.4. Batasan Masalah](#14-batasan-masalah)
  - [1.5. Manfaat](#15-manfaat)
  - [1.6. Kolaborasi dan Sinergi dalam Pelaksanaan Proyek](#16-kolaborasi-dan-sinergi-dalam-pelaksanaan-proyek)
- [BAB II TINJAUAN PUSTAKA](#bab-ii-tinjauan-pustaka)
  - [2.1. Tinjauan Solusi dan Sistem Terkait](#21-tinjauan-solusi-dan-sistem-terkait)
  - [2.2. Landasan Konsep dan Teknologi](#22-landasan-konsep-dan-teknologi)
  - [2.3. Metode Pengembangan Produk](#23-metode-pengembangan-produk)
- [BAB III ANALISIS DAN PERANCANGAN](#bab-iii-analisis-dan-perancangan)
  - [3.1. Pengumpulan Data](#31-pengumpulan-data)
  - [3.2. Preprocessing Data](#32-preprocessing-data)
  - [3.3. Penerapan Metode AI](#33-penerapan-metode-ai)
  - [3.4. Integrasi ke Aplikasi](#34-integrasi-ke-aplikasi)
  - [3.5. Rancangan Evaluasi](#35-evaluasi-hasil)
  - [3.6. Rencana Implementasi dan Pembekuan](#36-rencana-implementasi-dan-pembekuan)
- [BAB IV HASIL IMPLEMENTASI DAN PENGUJIAN](#bab-iv-hasil-implementasi-dan-pengujian)
  - [4.1. Kondisi Implementasi Terverifikasi](#41-kondisi-implementasi-terverifikasi)
  - [4.2. Hasil Audit Teknis Dataset](#42-hasil-audit-dataset)
  - [4.3. Hasil Pengujian yang Tersedia](#43-hasil-pengujian-tersedia)
  - [4.4. Hasil Model Temporal dan Integrasi](#44-hasil-model-temporal-dan-integrasi)
- [BAB V KESIMPULAN DAN SARAN](#bab-v-kesimpulan-dan-saran)
  - [5.1. Kesimpulan Berdasarkan Bukti](#51-kesimpulan-berdasarkan-bukti)
  - [5.2. Saran dan Batas Generalisasi](#52-saran-dan-batas-generalisasi)
- [DAFTAR PUSTAKA](#daftar-pustaka)
- [LAMPIRAN](#lampiran)
  - [Lampiran A. Instrumen Pengumpulan Kebutuhan](#lampiran-a-instrumen-pengumpulan-kebutuhan)
  - [Lampiran B. Identitas Produk dan Sumber Observasi Internal](#lampiran-b-identitas-produk-dan-sumber-observasi-internal)
  - [Lampiran C. Protokol Pengujian dan UAT](#lampiran-c-protokol-pengujian-dan-uat)
  - [Lampiran D. Rencana Dokumentasi Data dan Artefak](#lampiran-d-rencana-dokumentasi-data-dan-artefak)

<a id="daftar-tabel"></a>
# DAFTAR TABEL

- Tabel 1.1. Pembagian peran dan tanggung jawab tim
- Tabel 2.1. Penelitian terkait dan relevansinya terhadap pengembangan sistem
- Tabel 3.1. Sumber data dan rencana penggunaannya
- Tabel 3.2. Perbandingan kondisi awal dan rancangan pengembangan
- Tabel 3.3. Parameter awal eksperimen dalam tenggat pendaftaran
- Tabel 3.4. Kebutuhan sistem dan penanggung jawab
- Tabel 3.5. Use case sistem dan batas kontribusi individu
- Tabel 3.6. Rancangan layanan API
- Tabel 3.7. Entitas data dan hubungan utama
- Tabel 3.8. Metrik dan target operasional awal
- Tabel 3.9. Skenario uji isyarat tidak teridentifikasi dan gangguan
- Tabel 3.10. Kasus fungsi dan layanan yang harus dibuktikan
- Tabel 4.1. Implementasi yang tersedia dan batas pembuktiannya
- Tabel 4.2. Hasil pemeriksaan berkas yang telah dijalankan
- Tabel 4.3. Hasil yang belum tersedia

<a id="daftar-gambar"></a>
# DAFTAR GAMBAR

- [Gambar 3.1. Rancangan arsitektur pengenalan kata dan ekspansi dataset.](#gambar-3-1)
- [Gambar 3.2. Alur integrasi hasil pengenalan dan kontribusi dataset.](#gambar-3-2)

<a id="daftar-lampiran"></a>
# DAFTAR LAMPIRAN

- [Lampiran A. Instrumen Pengumpulan Kebutuhan](#lampiran-a-instrumen-pengumpulan-kebutuhan)
- [Lampiran B. Identitas Produk dan Sumber Observasi Internal](#lampiran-b-identitas-produk-dan-sumber-observasi-internal)
- [Lampiran C. Protokol Pengujian dan UAT](#lampiran-c-protokol-pengujian-dan-uat)
- [Lampiran D. Rencana Dokumentasi Data dan Artefak](#lampiran-d-rencana-dokumentasi-data-dan-artefak)

<a id="abstrak"></a>
# ABSTRAK

Signify AI merupakan aplikasi alfabet yang akan dikembangkan untuk pengenalan otomatis 40 kosakata BISINDO dari kamera desktop/mobile. Baseline eksternal Kaggle memuat 2.000 video pada 40 label dan satu pemeraga menurut pengamatan Meiske. Proyek merancang landmark tangan/tubuh, normalisasi, model temporal dengan pembanding LSTM–GRU, segmentasi otomatis dan pencegahan commit berulang tanpa tombol per kata. UI menyediakan feedback live, hasil/riwayat dan handoff atas pilihan pengguna ke recorder kontribusi Bunga. Evaluasi membedakan klasifikasi klip, penolakan isyarat asing/tidak lengkap, input buruk, error layanan, event pada stream serta latensi akhir gerakan–render. Hasil pengembangan temporal masih [HASIL EKSPERIMEN: akan diisi], diperoleh setelah implementasi dan pengujian pada data/perangkat yang dicatat. Klaim generalisasi antar-pemeraga menunggu data orang baru. Upload/kurasi kontribusi tidak otomatis melatih ulang model dan sistem tidak mengklaim menerjemahkan percakapan bebas.

**Kata Kunci:** BISINDO; pengenalan kata dinamis; LSTM; inferensi real-time; aplikasi web.

<a id="bab-i-pendahuluan"></a>
# BAB I PENDAHULUAN

<a id="11-latar-belakang"></a>
## 1.1. Latar Belakang

Bahasa Isyarat Indonesia (BISINDO) menjadi konteks pengembangan teknologi pengenalan isyarat pada Proyek Akhir ini. Pengenalan kata melalui kamera memerlukan pengolahan perubahan gerakan sepanjang waktu. Penelitian Saputra dan Rakun (2024) menggabungkan deteksi tangan dan wajah, ekstraksi fitur, serta LSTM untuk pengenalan BISINDO pada latar yang kompleks. Penelitian tersebut memperlihatkan relevansi informasi temporal dalam pengembangan sistem pengenalan berbasis video. [Saputra dan Rakun (2024)](https://doi.org/10.11591/ijeecs.v36.i3.pp1583-1593).

Signify AI merupakan aplikasi yang dikembangkan pada proyek sebelumnya oleh tim. Berdasarkan observasi internal terhadap kode sumber dan dokumen teknis pada 19 September 2026, aplikasi menyediakan pengenalan alfabet A–Z melalui kamera, latihan, riwayat, referensi, dan profil. Inferensi alfabet berjalan pada peramban menggunakan YOLO11n berformat ONNX, sedangkan layanan FastAPI masih digunakan untuk pengembangan dan pengujian tertentu. Temuan mengenai kondisi aplikasi ini bersumber dari **observasi internal proyek**, bukan dari artikel ilmiah; identitas berkas yang menjadi bukti dijelaskan pada Lampiran B.

Dataset baseline merupakan dataset eksternal dari [Kaggle BISINDO 40 Kata mp4](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data), akun `anggiyohanespardede`, berdasarkan klarifikasi Meiske pada 16 November 2026. Meiske mengamati satu pemeraga pada 2.000 video dan melaporkan lisensi MIT pada halaman dataset. Metadata lisensi Kaggle belum berhasil dibaca secara independen; [tautan teks MIT](https://www.mit.edu/~amini/LICENSE.md) yang diberikan pengguna telah dibaca. Dataset tidak lagi disebut hasil pengumpulan mandiri tim. Versi/tanggal unduhan serta hubungan take/rekaman induk masih perlu dicatat.

Audit teknis workspace mengonfirmasi 40 direktori × 50 MP4, 2.000 SHA-256 berbeda, dan seluruh 142.023 frame terbaca melalui OpenCV. Dimensi hasil decode seluruh video 400×300 piksel; durasi container pada header 1,493333–3,84 detik. Bukti tersedia pada [inventaris](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [jumlah per kelas](docs/audit-meiske-2026-11-15/class_counts.csv), dan [hasil pembacaan frame](docs/audit-meiske-2026-11-15/decode_summary.json). Jumlah berkas serta pembacaan frame tidak membuktikan validitas linguistik atau generalisasi ke pemeraga lain. Informasi satu pemeraga berasal dari pengamatan pengguna, bukan identifikasi orang oleh sistem audit.

Sebagian label merupakan ungkapan, misalnya “Apa Kabar” dan “Terima Kasih”, yang diperlakukan sebagai satu kelas. Modul temporal 40 kelas belum ditemukan pada inventaris kode audit; fondasi alfabet dan sebagian modul kontribusi sudah tersedia. Pengembangan yang belum dimulai pada ruang lingkup penulis ialah pipeline pengenal temporal dan integrasinya, bukan keseluruhan aplikasi Signify AI.

Pengembangan dirancang dalam dua alur yang saling melengkapi: pengenalan 40 kosakata awal dan pengumpulan data untuk ekspansi. Perhatian terhadap pengumpulan, validasi, serta integrasi data sejalan dengan kajian *data-centric AI* oleh Whang et al. (2023). Dalam proyek ini, prinsip tersebut diterapkan sebagai dasar keputusan rekayasa untuk menghubungkan kegagalan pengenalan dengan kontribusi data yang dapat ditinjau manusia. [Whang et al. (2023)](https://doi.org/10.1007/s00778-022-00775-9).

Pekerjaan pengenalan kata memerlukan perubahan pada representasi masukan dan interaksi pengguna. Mengubah bobot model saja belum menyediakan pengelolaan awal–akhir gerakan, penanganan frame hilang, penyajian hasil sementara, atau pembedaan hasil tidak dikenali dengan gangguan layanan. Pengguna juga membutuhkan pilihan yang jelas ketika hasil model belum sesuai. Oleh karena itu, masalah yang disorot pada laporan ini ialah bagaimana membangun alur pengenalan temporal yang terhubung dari kamera, layanan inferensi, keputusan hasil, sampai umpan balik dan riwayat.

Fokus Meiske mencakup pemanfaatan dataset awal, penerapan model temporal, pengembangan layanan sekuens, serta antarmuka pengenalan. Keberhasilannya akan dinilai melalui kualitas pengenalan seluruh 40 label, ketepatan perilaku aplikasi, dan latensi penggunaan. Integrasi dengan modul Bunga dibatasi pada penyerahan konteks kontribusi yang sah. Label baru yang terkumpul tidak menjadi bagian kemampuan model baseline sebelum proses pelatihan dan evaluasi berikutnya.

Berdasarkan fokus tersebut, proyek diajukan dengan judul “Pengembangan Modul Pengenalan Real-Time 40 Kosakata BISINDO Berbasis Model Temporal dengan Umpan Balik Visual dan Penanganan Isyarat Tidak Teridentifikasi pada Signify AI”.

<a id="12-rumusan-masalah"></a>
## 1.2. Rumusan Masalah

1. Bagaimana merancang dan menerapkan pipeline temporal dari kamera web hingga layanan inferensi untuk pengenalan 40 kosakata BISINDO?
2. Bagaimana mengintegrasikan hasil model, kualitas masukan, confidence, riwayat, dan pemicu kontribusi agar pengguna memperoleh umpan balik yang konsisten?
3. Bagaimana mengevaluasi kualitas pengenalan, latensi E2E, dan keandalan fungsi modul pada protokol data serta lingkungan uji yang terdokumentasi?

<a id="13-tujuan"></a>
## 1.3. Tujuan

1. Mengembangkan pipeline sekuens kamera dan layanan model temporal dengan kontrak fitur serta pemetaan 40 label yang teridentifikasi.
2. Mengembangkan antarmuka pengenalan kata yang menyajikan progres, hasil final, keyakinan model, riwayat, serta pilihan tindak lanjut terhadap input atau hasil yang belum memadai.
3. Menghasilkan laporan pengujian model, latensi, fungsi, dan integrasi berdasarkan test set terpisah serta skenario kamera nyata, sehingga kemampuan dan keterbatasan modul dapat dipertanggungjawabkan.

<a id="14-batasan-masalah"></a>
## 1.4. Batasan Masalah

1. Objek pengenalan dibatasi pada 40 label dataset eksternal Kaggle, dengan satu pemeraga terlihat pada baseline menurut pengamatan Meiske. Kamera mengenali kata/ungkapan berulang secara otomatis dengan satu kata pada setiap segmen; ini bukan penerjemahan percakapan bebas.
2. Model awal yang direncanakan ialah LSTM berbasis landmark tangan dan tubuh bagian atas; rincian fitur serta parameter ditetapkan melalui uji pendahuluan.
3. Input berasal dari kamera web live dengan segmentasi awal–akhir isyarat secara otomatis, tanpa tombol Mulai/Selesai per kata. Pengguna dapat mengaktifkan/menonaktifkan kamera; hasil kata berulang diterbitkan satu kali per segmen setelah akhir gerakan terdeteksi. Jeda netral singkat antarkata merupakan rancangan interaksi yang harus diuji. Maksimum segmen awal tujuh detik; policy baseline berbeda dari recorder kontribusi 3–7 detik.
4. Inferensi kata dikembangkan melalui API FastAPI baru. Kemampuan alfabet yang telah ada merupakan fondasi yang digunakan kembali, bukan kontribusi baru yang diklaim.
5. Evaluasi utama baseline dibatasi pada satu pemeraga. Split menjaga kelompok rekaman/duplikasi yang dapat ditelusuri; tidak diklaim signer-independent. Pemeraga baru untuk uji tambahan belum tersedia dan akan dibahas dengan Bunga. Klaim generalisasi baru dibuat jika ada pengujian independen yang mendukungnya.
6. Pekerjaan penulis mencakup pemicu kontribusi dan kontrak konteks; recorder, kurasi, dan ekspor menjadi tanggung jawab Bunga.
7. Penerjemahan percakapan kontinu, avatar 3D, animasi kompleks, TTS berat, serta auto-retraining dan auto-deployment berada di luar ruang lingkup.
8. Produk menargetkan desktop dan mobile. Perangkat/browser konkret serta jaringan dicatat saat pengujian; dukungan semua perangkat dan keandalan pada semua pemeraga tidak diasumsikan. Target siap sebelum pendaftaran 7 Desember 2026 dibedakan dari tanggal sidang yang belum diberikan.

<a id="15-manfaat"></a>
## 1.5. Manfaat

Manfaat yang diharapkan dari pengembangan sistem adalah sebagai berikut.

1. **Bagi pengguna**, menyediakan sarana pengenalan kosakata BISINDO terbatas melalui kamera, disertai umpan balik yang menjelaskan hasil, keterbatasan, dan pilihan tindak lanjut.
2. **Bagi kontributor dan pengelola dataset**, menyediakan proses perekaman, peninjauan, dan pengemasan data yang konsisten sehingga status serta asal setiap kandidat dapat ditelusuri.
3. **Bagi pengembang Signify AI**, menyediakan fondasi aplikasi yang menghubungkan inferensi dengan penyiapan data untuk pengembangan model berikutnya secara terkendali.
4. **Bagi bidang rekayasa perangkat lunak terapan**, menyediakan dokumentasi penerapan model temporal dan pengelolaan dataset dalam sistem web yang terintegrasi, beserta protokol pengujian yang dapat dijalankan ulang.

Manfaat tersebut merupakan luaran yang diharapkan. Proposal ini tidak menyatakan bahwa aplikasi menggantikan penerjemah bahasa isyarat atau telah terbukti meningkatkan kualitas komunikasi pengguna.

<a id="16-kolaborasi-dan-sinergi-dalam-pelaksanaan-proyek"></a>
## 1.6. Kolaborasi dan Sinergi dalam Pelaksanaan Proyek

Proyek Akhir dilaksanakan oleh Meiske Priskilla Sahertian dan Bunga Citra Lestari Situmorang dalam satu pengembangan Signify AI. Setiap mahasiswa mengerjakan satu proses bisnis secara menyeluruh, meliputi analisis, antarmuka pengguna, layanan backend, penyimpanan data, pengujian, dan dokumentasi. Pembagian tersebut menghindari pemisahan kontribusi yang hanya menempatkan seorang mahasiswa pada model dan mahasiswa lainnya pada tampilan.

<a id="tabel-1-1"></a>
**Tabel 1.1. Pembagian peran dan tanggung jawab tim**

| Mahasiswa | Modul dan proses bisnis | Tanggung jawab individu | Luaran serah-terima |
|---|---|---|---|
| Meiske Priskilla Sahertian (3312401001), ketua | Pengenalan 40 kosakata dinamis | Penyiapan baseline; ekstraksi fitur dan model temporal; kamera serta umpan balik; API sekuens; keputusan hasil; riwayat pengenalan; pemicu kontribusi; evaluasi model dan latensi | Model beserta manifest; kontrak prediksi; identitas peristiwa pengenalan yang dapat dirujuk kontribusi |
| Bunga Citra Lestari Situmorang (3312401034), anggota | Pengumpulan dan kurasi dataset ekspansi | Recorder terpandu; validasi video; koleksi pengguna; hapus tunggal/massal; penyimpanan privat; panel kurator; keputusan approve/reject; ekspor ZIP; uji integritas dan penerimaan pengguna | Kandidat dengan status terlacak; batch video berlabel dan manifest yang dapat dibaca pipeline pelatihan |
| Kedua mahasiswa | Integrasi sistem | Kesepakatan skema label, autentikasi, kontrak serah-terima, pengujian lintas modul, dan dokumentasi instalasi | Alur hasil belum dikenali → kontribusi → kurasi → ekspor yang dapat didemonstrasikan |

Hubungan modul memakai identitas event, alasan kontribusi dan versi model. Pengguna memilih kontribusi dari hasil belum dikenali atau hasil tidak sesuai; kamera/worker pengenalan dihentikan dan recorder Bunga meminta consent serta rekaman baru. Setelah kandidat tersimpan, pengguna dapat kembali ke pengenalan. Kontribusi/approval tidak otomatis memperbarui bobot atau class index; retraining/evaluasi/rilis tetap manual. Ini loop interaksi dan data, bukan pembelajaran otomatis. Bunga tetap menangani modul kontribusi/kurasi dan pembahasan penilai/pemeraga tambahan; Meiske mendokumentasikan dasar label dan validitas evaluasi pengenal miliknya.

Laporan individu menggunakan landasan pustaka dan rancangan sistem bersama. Perbedaan terletak pada rumusan masalah, tujuan, penekanan tanggung jawab, perancangan, serta bukti pengujian modul masing-masing. Pemanfaatan komponen aplikasi lama akan dicatat sebagai penggunaan kembali, sedangkan kontribusi baru dibuktikan melalui perubahan fungsional dan hasil pengujian.

<a id="bab-ii-tinjauan-pustaka"></a>
# BAB II TINJAUAN PUSTAKA

<a id="21-tinjauan-solusi-dan-sistem-terkait"></a>
## 2.1. Tinjauan Solusi dan Sistem Terkait

Tinjauan pustaka mencakup pengenalan isyarat berbasis video, representasi gerakan, kualitas data, dokumentasi dataset, dan rekayasa sistem pembelajaran mesin. Artikel dipilih berdasarkan kesesuaiannya dengan dua proses bisnis, bukan berdasarkan kesamaan framework aplikasi. Perbedaan bahasa isyarat, dataset, protokol, dan jenis metrik diperhatikan agar hasil penelitian terdahulu tidak dipindahkan langsung menjadi klaim kinerja Signify AI.

<a id="tabel-2-1"></a>
**Tabel 2.1. Penelitian terkait dan relevansinya terhadap pengembangan sistem**

| Penelitian | Fokus dan temuan yang relevan | Pemanfaatan dalam proyek dan batasnya |
|---|---|---|
| [Saputra dan Rakun (2024)](https://doi.org/10.11591/ijeecs.v36.i3.pp1583-1593) | Pengenalan BISINDO dengan detektor, MobileNetV2, dan LSTM pada variasi latar | Acuan pemrosesan temporal; konfigurasi dan hasilnya tidak dianggap berlaku pada dataset lokal. |
| [Li et al. (2020)](https://doi.org/10.1109/WACV45572.2020.9093512) | WLASL menyediakan data video tingkat kata serta membandingkan representasi visual dan pose | Acuan unit video–label; bahasa yang diteliti adalah ASL, sehingga label dan hasil tidak ditransfer langsung ke BISINDO. |
| [Zhang et al. (2020)](https://arxiv.org/abs/2006.10214) | MediaPipe Hands menggabungkan deteksi telapak dan estimasi landmark tangan | Acuan ekstraksi posisi tangan; pelacakan landmark belum merupakan pengenal kosakata. |
| [Bazarevsky et al. (2020)](https://arxiv.org/abs/2006.10204) | BlazePose menghasilkan titik tubuh untuk pelacakan pose pada perangkat | Acuan posisi tubuh bagian atas; performa perangkat penelitian bukan hasil benchmark Signify AI. |
| [Gebru et al. (2021)](https://doi.org/10.1145/3458723) | *Datasheets* mendokumentasikan motivasi, komposisi, pengumpulan, dan penggunaan dataset | Acuan metadata serta dokumentasi ekspor; bukan implementasi recorder dan kurasi proyek ini. |
| [Sambasivan et al. (2021)](https://doi.org/10.1145/3411764.3445518) | Studi praktik AI mengidentifikasi dampak berantai persoalan kualitas data | Acuan penelusuran asal dan keputusan data; konteks penelitiannya berbeda dari proyek ini. |
| [Whang et al. (2023)](https://doi.org/10.1007/s00778-022-00775-9) | Survei pengumpulan, validasi, pembersihan, dan integrasi data untuk pembelajaran mendalam | Acuan pemisahan kualitas teknis dan kurasi label dalam alur ekspansi. |
| [Amershi et al. (2019)](https://www.microsoft.com/en-us/research/publication/software-engineering-for-machine-learning-a-case-study/) | Studi pengembangan aplikasi ML menyoroti hubungan data, model, dan praktik rekayasa perangkat lunak | Acuan iterasi yang menguji model sekaligus integrasi aplikasi. |

Kajian tersebut memberi dasar bagi pemilihan representasi temporal serta pengelolaan data. Celah yang ditangani proyek ini adalah **kebutuhan pengembangan pada Signify AI**: belum tersedianya alur pengenalan kata dinamis dan pengumpulan kandidat terkurasi yang terhubung. Pernyataan ini tidak dimaksudkan sebagai klaim bahwa belum pernah ada sistem serupa dalam seluruh literatur. Kontribusi utama merupakan penerapan dan integrasi perangkat lunak yang dapat diuji.

<a id="22-landasan-konsep-dan-teknologi"></a>
## 2.2. Landasan Konsep dan Teknologi

<a id="221-pengenalan-isyarat-kata-dinamis"></a>
### 2.2.1. Pengenalan Isyarat Kata Dinamis

Pengenalan tingkat kata memetakan satu video atau sekuens gerakan ke sebuah label. WLASL membahas pengenalan kata melalui video, sedangkan penelitian Saputra dan Rakun membahas konteks BISINDO. Kedua konteks tersebut menunjukkan perlunya membedakan tugas kata terisolasi dari pengenalan rangkaian yang lebih panjang. [Li et al. (2020)](https://doi.org/10.1109/WACV45572.2020.9093512), [Saputra dan Rakun (2024)](https://doi.org/10.11591/ijeecs.v36.i3.pp1583-1593).

Dalam proyek ini, kamera mengenali kata/ungkapan berulang tanpa tombol per kata. Sistem menyegmentasi awal–akhir satu gerakan, memberi feedback live, menerbitkan satu hasil final, lalu arm ulang untuk kata berikutnya. Real-time dinilai dari akhir gerakan beranotasi sampai hasil dirender, termasuk waktu tunggu segmentasi; FPS ekstraksi dan waktu model dilaporkan terpisah. Jeda netral antarkata masih merupakan rancangan yang diuji. Sistem tidak mengklaim menerjemahkan percakapan bebas atau memahami seluruh struktur BISINDO.

<a id="222-landmark-dan-representasi-temporal"></a>
### 2.2.2. Landmark dan Representasi Temporal

MediaPipe Hands menyediakan representasi landmark tangan, sedangkan BlazePose menyediakan titik pose tubuh. Kedua artikel tersebut menjadi dasar pemilihan koordinat sebagai representasi gerakan. Penentuan subset titik, normalisasi, durasi, dan bentuk tensor pada proyek ini merupakan rancangan penulis yang harus diuji. [Zhang et al. (2020)](https://arxiv.org/abs/2006.10214), [Bazarevsky et al. (2020)](https://arxiv.org/abs/2006.10204).

Sekuens direpresentasikan sebagai X ∈ R^(T×D). Jumlah langkah T mengikuti durasi nyata setelah sampling timestamp. Mask observasi landmark membedakan koordinat hilang dari koordinat nol, sedangkan panjang sekuens dan mask padding membedakan langkah nyata dari tambahan untuk batching. Keduanya memiliki fungsi berbeda. Normalisasi dan urutan fitur harus identik pada training dan inferensi.

<a id="223-long-short-term-memory"></a>
### 2.2.3. Long Short-Term Memory

LSTM merupakan jaringan berulang yang dikembangkan untuk menangani pembelajaran ketergantungan sepanjang sekuens melalui mekanisme memori dan gerbang. Artikel awalnya menjadi dasar konseptual penggunaan memori temporal, bukan bukti bahwa LSTM pasti paling unggul untuk dataset proyek. [Hochreiter dan Schmidhuber (1997)](https://doi.org/10.1162/neco.1997.9.8.1735).

LSTM ringan menjadi kandidat utama untuk klasifikasi 40 kelas. GRU digunakan sebagai pembanding minimum dengan fitur, split, anggaran pencarian konfigurasi, dan perangkat evaluasi yang sama. Mean pooling landmark diikuti MLP menjadi kontrol yang mengabaikan urutan waktu untuk memeriksa manfaat representasi temporal. Perbandingan unit berulang pada penelitian Chung et al. tidak menentukan pemenang pada BISINDO lokal. Istilah terbaik hanya boleh digunakan dengan batas “di antara konfigurasi yang diuji” setelah hasil tersedia. [Chung et al. (2014)](https://arxiv.org/abs/1412.3555).

1D-CNN/TCN dapat menjadi pembanding tambahan bila baseline tidak memenuhi kebutuhan latensi atau pola kesalahan menunjukkan kebutuhan receptive field berbeda. Transformer tidak menjadi eksperimen wajib pada tahap awal karena manfaat tambahan pada data lokal belum terbukti dan menambah biaya pencarian konfigurasi. Keputusan prioritas ini merupakan pertimbangan rekayasa untuk inventaris 2.000 video dengan satu pemeraga menurut pengamatan Meiske. Hasil TCN pada tugas lain tidak dipindahkan menjadi klaim akurasi proyek. [Bai et al. (2018)](https://arxiv.org/abs/1803.01271).

<a id="224-confidence-penolakan-prediksi-dan-evaluasi"></a>
### 2.2.4. Confidence, Penolakan Prediksi, dan Evaluasi

Guo et al. (2017) menunjukkan bahwa keluaran keyakinan jaringan saraf dapat tidak terkalibrasi. Oleh sebab itu, nilai confidence tidak langsung menunjukkan peluang kebenaran yang telah tervalidasi. [Guo et al. (2017)](https://proceedings.mlr.press/v70/guo17a.html).

Dalam rancangan ini, skor softmax maksimum, margin dua kelas tertinggi, serta kualitas input digunakan sebagai baseline keputusan penerimaan. Threshold dipilih pada data pengembangan yang mencakup contoh negatif. Pendekatan skor softmax merupakan baseline deteksi, bukan jaminan deteksi semua kosakata di luar model. Temperature scaling, bila dipakai, mengkalibrasi confidence pada data berlabel terpisah; kalibrasi tidak dengan sendirinya menjadi detektor isyarat asing atau gerakan tidak lengkap. UI memakai istilah keyakinan model dan menyediakan pelaporan manual. [Hendrycks dan Gimpel (2017)](https://arxiv.org/abs/1610.02136), [Guo et al. (2017)](https://proceedings.mlr.press/v70/guo17a.html).

<a id="225-kualitas-data-dokumentasi-dan-kurasi"></a>
### 2.2.5. Kualitas Data, Dokumentasi, dan Kurasi

Pengumpulan serta pengendalian kualitas merupakan bagian penting dari pengembangan AI; dokumentasi memperjelas komposisi dan batas penggunaan dataset. Dampak persoalan data juga dapat muncul pada tahapan berikutnya. [Whang et al. (2023)](https://doi.org/10.1007/s00778-022-00775-9), [Gebru et al. (2021)](https://doi.org/10.1145/3458723), [Sambasivan et al. (2021)](https://doi.org/10.1145/3411764.3445518).

Penerapan pada proyek dibedakan menjadi dua pemeriksaan. Validasi teknis menilai format, ukuran, durasi, resolusi, serta keterbacaan video. Kurasi semantik menilai kesesuaian label dan kelengkapan gerakan oleh pemeriksa yang memahami isyarat terkait. Kelulusan pemeriksaan teknis tidak secara otomatis membuktikan kebenaran label.

Perekaman terpandu, status kandidat, alasan keputusan, dan manifest ekspor merupakan pilihan desain untuk menerapkan pemisahan tersebut. Status `PENDING`, `APPROVED`, dan `REJECTED` tidak sama dengan status dukungan kosakata pada model. Dataset hasil kurasi baru dapat memengaruhi kemampuan model sesudah pelatihan, evaluasi, dan rilis manual.

<a id="226-integrasi-aplikasi-dan-lingkungan-penerapan"></a>
### 2.2.6. Integrasi Aplikasi dan Lingkungan Penerapan

Lingkungan penerapan adalah aplikasi web Signify AI yang dikembangkan tim pada Program Studi Teknik Informatika, Politeknik Negeri Batam. Pengguna sasaran terdiri atas pengguna pengenalan, kontributor rekaman, kurator, dan pengembang. Kebutuhan serta kelayakan interaksi akan dikonfirmasi melalui evaluasi pengguna; proposal tidak menganggap kebutuhan seluruh komunitas Tuli telah terwakili.

Next.js digunakan untuk antarmuka, FastAPI untuk layanan inferensi dan data, serta Supabase untuk autentikasi, metadata PostgreSQL, dan penyimpanan objek privat. PyTorch digunakan untuk model temporal. MediaRecorder dan FFmpeg/ffprobe direncanakan untuk perekaman serta pemeriksaan video. Daftar teknologi ini adalah **keputusan implementasi proyek**, bukan pengganti landasan penelitian atau hasil pembandingan teknologi.

<a id="23-metode-pengembangan-produk"></a>
## 2.3. Metode Pengembangan Produk

Pengembangan menggunakan pendekatan iteratif yang menghubungkan pekerjaan data, model, dan aplikasi. Pendekatan ini mempertimbangkan temuan Amershi et al. (2019) mengenai karakteristik pengembangan sistem ML. Tahapan berikut merupakan adaptasi untuk kebutuhan proyek dua mahasiswa, bukan reproduksi seluruh proses pada organisasi yang diteliti. [Amershi et al. (2019)](https://www.microsoft.com/en-us/research/publication/software-engineering-for-machine-learning-a-case-study/).

1. **Analisis kebutuhan dan pengumpulan data.** Menginventarisasi baseline, menelaah proses awal, serta menyusun kebutuhan pengguna dan kurator.
2. **Perancangan dan prapemrosesan.** Menetapkan kontrak fitur, struktur data, aturan video, antarmuka, dan pembagian train/validation/test.
3. **Penerapan AI serta layanan data.** Mengembangkan model temporal secara manual dan membangun layanan kandidat, validasi, kurasi, serta ekspor.
4. **Integrasi aplikasi.** Menghubungkan kamera, prediksi, tindak lanjut, recorder, penyimpanan, serta akses kurator berdasarkan kontrak yang sama.
5. **Evaluasi dan penyempurnaan.** Melaksanakan pengujian model, fungsional, integritas data, latensi, dan penerimaan pengguna. Penyempurnaan sebelum test akhir memakai data pengembangan; hasil test akhir tetap dilaporkan tanpa digunakan untuk memilih ulang konfigurasi.
6. **Dokumentasi dan penyerahan produk.** Menyediakan petunjuk instalasi, manifest artefak, laporan pengujian, pembagian kontribusi, dan keterbatasan sistem.

Setiap iterasi menghasilkan bagian aplikasi yang dapat dijalankan dari antarmuka sampai penyimpanan atau hasil model. Keberhasilan tidak hanya dinilai dari perubahan bobot model, tetapi juga dari kelengkapan proses bisnis dan konsistensi perilaku sistem.

<a id="bab-iii-analisis-dan-perancangan"></a>
# BAB III ANALISIS DAN PERANCANGAN

Bab ini menjelaskan rancangan sistem bersama untuk pengenalan kata dinamis dan ekspansi dataset. Arsitektur, kontrak, data, serta batas sistem digunakan pada kedua laporan. Penekanan kontribusi individu ditandai secara eksplisit tanpa mengubah hubungan antarmodul.

<a id="31-pengumpulan-data"></a>
## 3.1. Pengumpulan Data

<a id="311-sumber-data-dan-kondisi-awal"></a>
### 3.1.1. Sumber Data dan Kondisi Awal

Data proyek dibedakan menjadi dataset baseline, kandidat ekspansi, dan data evaluasi penggunaan aplikasi. Dokumentasi sumber dan proses pengumpulan diperlukan agar data dapat ditafsirkan sesuai konteksnya, sebagaimana prinsip *datasheets* yang dibahas Gebru et al. (2021). Rincian field di bawah merupakan penyesuaian rancangan untuk Signify AI. [Gebru et al. (2021)](https://doi.org/10.1145/3458723).

<a id="tabel-3-1"></a>
**Tabel 3.1. Sumber data dan rencana penggunaannya**

| Sumber | Kondisi pada tahap proposal | Penggunaan dan pemeriksaan lanjutan |
|---|---|---|
| Dataset eksternal Kaggle `anggiyohanespardede/bisindo-40-kata-mp4` | 40×50 MP4 terverifikasi teknis; satu pemeraga dan MIT menurut keterangan Meiske 16 November 2026 | Catat versi unduhan dan lisensi/atribusi; audit hubungan take/induk, label rujukan, dan split pada satu pemeraga |
| Video kontribusi pengguna | Akan dikumpulkan melalui modul baru | Contoh tambahan baseline dan usulan label baru; validasi teknis, kurasi, dan ekspor |
| Rekaman uji kamera | Akan diperoleh pada pengujian dengan persetujuan peserta | Evaluasi penggunaan langsung, perbedaan pemeraga/perangkat, dan latensi |
| Wawancara serta observasi tugas | Akan dilakukan kepada calon pengguna dan kurator | Konfirmasi kebutuhan, keterpahaman panduan, kesulitan interaksi, dan penerimaan sistem |
| Kode dan dokumen Signify AI | Diobservasi sebagai artefak internal proyek | Identifikasi fungsi yang digunakan kembali dan bagian yang perlu dikembangkan; sumber dirinci pada Lampiran B |

Daftar 40 label baseline adalah Apa, Apa Kabar, Bagaimana, Baik, Belajar, Berapa, Berdiri, Bingung, Dia, Dimana, Duduk, Halo, Kalian, Kami, Kamu, Kapan, Kemana, Kita, Makan, Mandi, Marah, Melihat, Membaca, Menulis, Mereka, Minum, Pendek, Ramah, Sabar, Saya, Sedih, Selamat Malam, Selamat Pagi, Selamat Siang, Selamat Sore, Senang, Siapa, Terima Kasih, Tidur, dan Tinggi. Ejaan tersebut mengikuti label sumber; perubahan nama kanonis akan dicatat dalam pemetaan label.

Meiske melaporkan satu pemeraga pada 2.000 video; identitas pribadi tidak diperlukan untuk laporan ini. Tanggal/versi unduhan, hubungan rekaman induk, dan kebenaran linguistik setiap label belum diverifikasi. Label Kaggle dipakai sebagai label rujukan eksperimen awal. Bunga menangani modul kurasi/kontribusi dan pembahasan pemeriksa serta pemeraga tambahan; Meiske tetap mendokumentasikan dasar label dan batas evaluasi modelnya. Prototipe teknis dapat dikerjakan tanpa menganggap kurasi linguistik telah selesai.

<a id="312-analisis-kesenjangan-dan-kebutuhan"></a>
### 3.1.2. Analisis Kesenjangan dan Kebutuhan

<a id="tabel-3-2"></a>
**Tabel 3.2. Perbandingan kondisi awal dan rancangan pengembangan**

| Aspek | Kondisi awal berdasarkan observasi internal | Rancangan pengembangan |
|---|---|---|
| Unit pengenalan | Citra kamera untuk huruf A–Z | Sekuens gerak untuk satu kata/ungkapan dalam satu percobaan |
| Jalur komputasi | YOLO ONNX pada browser; FastAPI untuk pengembangan | Ekstraksi fitur pada browser dan inferensi temporal melalui API FastAPI baru |
| Umpan balik | Huruf, confidence, dan bounding box | Progres temporal, kualitas masukan, kata final, confidence, dan pilihan tindak lanjut |
| Penyimpanan hasil | Kontrak hasil berorientasi satu huruf | Event pengenalan kata dengan versi model dan identitas percobaan |
| Pengumpulan data baru | Pada snapshot audit telah ada recorder, upload, validasi, koleksi, playback, dan review; endpoint ekspor ZIP belum ditemukan | Gunakan fondasi kontribusi yang tersedia; lengkapi kontrak sumber event dan ekspor pada tanggung jawab bersama/Bunga |
| Penambahan kemampuan | Artefak model diganti melalui proses pengembang | Dataset ekspansi diserahkan untuk training dan rilis manual yang terdokumentasi |

Analisis kebutuhan akan menggunakan wawancara semiterstruktur dan observasi tugas. Pertanyaan mencakup panduan posisi tubuh, makna pesan kegagalan, kemudahan perekaman ulang, informasi yang diperlukan kurator, serta kelengkapan manifest. Hasilnya dicatat sebagai kebutuhan, alasan, prioritas, pemilik modul, dan kriteria penerimaan. Instrumen tersedia pada Lampiran A; proposal ini tidak melaporkan wawancara seolah-olah telah dilaksanakan.

Setiap fitur ditelaah melalui empat pertimbangan: kebutuhan nyata, alasan pengembangan, kemampuan tim menyelesaikannya, dan nilai bagi pengguna/pengelola. Fitur yang tidak menunjang dua proses bisnis inti ditempatkan sebagai pengembangan lanjutan.

> **Penekanan kontribusi penulis:** Meiske bertanggung jawab atas audit baseline, kecukupan data untuk evaluasi 40 label, serta kebutuhan penggunaan kamera dan hasil prediksi. Kebutuhan kontribusi disepakati bersama untuk menentukan kontrak tindak lanjut.

<a id="32-preprocessing-data"></a>
## 3.2. Preprocessing Data

<a id="321-audit-dan-pembagian-dataset-baseline"></a>
### 3.2.1. Audit dan Pembagian Dataset Baseline

Unit sampel ialah satu take/peragaan utuh, bukan frame. Sumber eksternal Kaggle dan satu pemeraga dicatat berdasarkan [klarifikasi Meiske](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json). CSV audit awal tetap menyimpan UNKNOWN/UNASSIGNED sebagai keadaan pemeriksaan sebelum klarifikasi; split belum dijalankan. Metadata dataset saat ini membedakan asal keterangan pengguna dari pemeriksaan teknis file.

Pengulangan independen berarti pemeraga melakukan gerakan kembali pada take berbeda. Turunan berarti satu take dipotong, di-crop, diubah FPS/kecepatan, atau dikodekan ulang. Hash berbeda tidak memastikan take berbeda. Manifest memuat label sumber/kanonis, video ID, hash, grup rekaman induk/kemiripan, status kelayakan, alasan pengecualian, versi/tanggal sumber, dan subset. Sesi yang tidak diketahui tidak ditebak dari nomor file. Pemeriksaan visual/kemiripan melengkapi hash identik; hasil pemeriksaan serta ketidakpastiannya dilaporkan.

Protokol utama adalah evaluasi pada satu pemeraga dengan target sekitar 70/15/15. Split mengutamakan grup rekaman/duplikasi yang dapat ditelusuri. Semua turunan satu video mewarisi subset induk; window dan augmentasi dibuat sesudah split. Jika seluruh take terbukti terpisah, 35/7/8 video per kelas merupakan contoh target bilangan bulat (70/14/16), bukan jumlah split yang telah diperoleh. Jumlah aktual mentah/lolos/keluar dan train/validation/test setiap 40 kelas wajib dilaporkan.

Pemeriksaan otomatis menegaskan tidak ada overlap video ID, hash, dan grup induk yang diketahui; semua kelas terwakili. Dengan satu pemeraga, identitas pemeraga memang sama di seluruh subset sehingga tidak diberi assertion signer-disjoint atau klaim signer-independent. Jika hubungan take/induk tidak dapat dipulihkan sepenuhnya, keterbatasan independensi sumber ditulis; jangan menyebut bebas leakage secara mutlak. Kekurangan grup yang sah memerlukan revisi data/protokol, bukan pemecahan satu take agar rasio terpenuhi.

Pemilihan konfigurasi dan early stopping memakai holdout grup internal training. Validation luar dipakai untuk segmenter dan kebijakan penolakan; test tetap terkunci. Statistik yang dipelajari hanya memakai training. Jika temperature scaling ditambahkan, pisahkan data/fold kalibrasi dari pemilihan threshold sesuai kecukupan grup. Label sumber Kaggle menjadi rujukan awal, sedangkan audit BISINDO oleh penilai tidak dianggap sudah dilakukan.

Pemeraga tambahan untuk uji penggunaan akan dibahas dengan Bunga. Jika tersedia, rekaman orang baru dipisahkan dari training dan tuning sebagai evaluasi eksternal; jika tidak tersedia, hasil dibatasi pada pemeraga sumber dan data stream yang benar-benar diuji. Desktop/mobile tidak menggantikan kebutuhan evaluasi orang baru. [GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html) membantu pemisahan grup, tetapi tidak menciptakan variasi pemeraga yang tidak ada.

<a id="322-ekstraksi-serta-normalisasi-fitur-temporal"></a>
### 3.2.2. Ekstraksi serta Normalisasi Fitur Temporal

Rancangan pertama memakai 21 landmark setiap tangan dan tujuh titik tubuh: hidung, bahu kiri/kanan, siku kiri/kanan, serta pergelangan kiri/kanan. Masing-masing titik memiliki x, y, dan mask observasi sehingga D=147. Ini skema usulan; kode ekstraktor dan bobot temporal belum tersedia pada snapshot audit. Model MediaPipe, runtime, urutan titik, threshold deteksi/tracking, dan aturan handedness dipin serta diberi checksum. MediaPipe menyediakan landmark dan handedness; pengenalan kosakata tetap menjadi tugas model temporal. [Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Python), [Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Python).

Ekstraksi offline dan kamera memakai aset serta konfigurasi yang sama. Jalur batch lokal di browser/headless diutamakan untuk mengurangi perbedaan runtime; bila Python digunakan untuk training, kesetaraan terhadap keluaran ekstraktor web harus diuji pada fixture video yang sama. State tracker direset pada setiap video/percobaan. Citra input mempertahankan rasio aspek; preview mirror tidak mengubah piksel masukan. Slot kiri/kanan memakai identitas anatomis dengan uji pada tangan bersilang, kehilangan deteksi, dan mirror. Rekaman kontribusi yang secara fisik di-mirror memerlukan metadata orientasi sebelum dipakai sebagai data training.

Koordinat ternormalisasi citra dikonversi ke piksel dengan u=(xW,yH), menggunakan dimensi frame asli W,H. Pusat c ialah median titik tengah kedua bahu pada frame dengan bahu valid; skala s ialah median jarak antara kedua bahu pada frame tersebut. Untuk setiap titik, p=(u−c)/max(s,ε), dengan ε hanya pelindung numerik yang berversi. Apabila jumlah bahu valid atau skalanya tidak memadai, input dinyatakan tidak layak. Pusat/skala tetap sepanjang satu klip agar lintasan tangan terhadap tubuh tidak dihapus oleh pemusatan per tangan/per frame. Statistik lintas sampel, jika ditambahkan, hanya dipelajari dari training.

Sampling usulan ialah grid timestamp 15 Hz pada durasi nyata, maksimum tujuh detik. Tidak dilakukan pemanjangan semua gerakan menjadi 64 langkah. Jumlah T bervariasi; batch memakai padding hingga T_max=112 dan `lengths`/mask waktu terpisah. LSTM/GRU harus mengabaikan padding, misalnya melalui packed sequence; mask observasi titik saja tidak melakukan hal ini. Konfigurasi resampling tetap 64 langkah dijadikan ablation terbatas untuk menguji apakah pemadatan waktu membantu pada data lokal. [PyTorch 2.12 packed sequence](https://docs.pytorch.org/docs/2.12/generated/torch.nn.utils.rnn.pack_padded_sequence.html).

Frame kamera yang terlewat dan landmark yang gagal dideteksi dicatat terpisah menggunakan timestamp. Interpolasi hanya untuk celah pendek dengan kedua ujung teramati pada identitas titik yang sama; usulan batas awal 200 ms diuji pada pilot. Mask observasi tetap nol pada titik hasil imputasi dan jejak imputasi disimpan. Celah panjang tidak diisi ulang dengan frame terakhir; koordinat hilang diberi nol dan mask nol. Kualitas dihitung dari observasi asli agar interpolasi tidak menyamarkan kegagalan ekstraksi. Tidak ada syarat kedua tangan harus selalu terlihat karena sebagian isyarat menggunakan satu tangan.

Kandidat gate awal untuk pilot: bahu valid pada sedikitnya 80% waktu sampling dan sedikitnya satu tangan teramati pada 70% langkah percobaan, tanpa gap semua tangan lebih dari 200 ms di interval gerak. Angka ini usulan operasional, belum threshold teruji; pengaruhnya pada isyarat sah yang mengandung oklusi wajib diperiksa. Gate kualitas tidak membuktikan gerakan lengkap secara semantik. Pemeriksaan ahli pada seluruh 40 kelas menentukan apakah fitur 2D dan titik wajah yang terbatas mencukupi. Jika kedalaman, bentuk wajah, atau hubungan antartangan diperlukan, revisi representasi diuji konsisten; fitur z dari tangan dan pose tidak digabung seolah memiliki origin/skala global yang sama.

Baseline 400×300 dan video singkat tidak ditolak hanya karena tidak memenuhi policy kontribusi baru. Pembesaran citra tidak dinyatakan memulihkan detail yang hilang. Pilot harus mencatat kegagalan landmark per kelas dan per sumber resolusi; apabila detail tidak mencukupi, pengumpulan ulang lebih tepat daripada mengklaim kualitas meningkat melalui upscale.

<a id="323-validasi-dan-penyiapan-kandidat-ekspansi"></a>
### 3.2.3. Validasi dan Penyiapan Kandidat Ekspansi

Recorder kontribusi yang ada menggunakan countdown tiga detik, preview/playback, rekam ulang, serta persetujuan sebelum upload. Migrasi 12 November 2026 membatasi policy aktif menjadi 3–7 detik. Nilai resolusi, ukuran, MIME, dan versi policy dibaca dari konfigurasi aktif; keberadaan migrasi tidak membuktikan penerapannya pada layanan remote. Aturan impor baseline dan capture pengenalan ditetapkan terpisah dari recorder kontribusi.

Backend existing menentukan container dan MIME dari isi media melalui probe, kemudian memeriksa whitelist policy, resolusi/rotasi, serta durasi dan timestamp hasil decoding. Ekstensi atau MIME browser tidak dijadikan bukti kebenaran konten; file bernama menyesatkan tetap dinilai berdasarkan isinya. Usulan awal policy kontribusi adalah maksimum 20 MiB, sisi pendek minimal 480 piksel, dan sisi panjang maksimal 1.920 piksel. Angka ukuran/resolusi tersebut merupakan rancangan yang perlu dikonfirmasi terhadap policy aktif, bukan nilai produksi yang telah diperiksa dalam audit. Format variabel frame rate tidak otomatis dianggap rusak; metadata hasil decode menentukan kelayakan. Policy impor baseline tetap terpisah.

Video yang gagal validasi teknis tidak menjadi kandidat `REJECTED`; status tersebut khusus keputusan kurator. Kandidat yang lolos disimpan sebagai `PENDING` dengan label usulan, metadata, sumber peristiwa opsional, identitas pemeraga/sesi samaran, dan catatan persetujuan. Kebenaran label diperiksa manusia sebelum approval.

> **Penekanan kontribusi penulis:** Meiske mengembangkan manifest baseline, pembagian data, ekstraksi landmark, normalisasi, dan resampling yang konsisten antara training dan inferensi. Validasi video kontribusi dijelaskan sebagai konteks integrasi dan diimplementasikan oleh Bunga.

<a id="324-segmentasi-kata-otomatis"></a>
### 3.2.4. Segmentasi Kata Otomatis

Rancangan segmenter memakai ring buffer landmark bertimestamp, perubahan tangan/jari yang terlihat relatif tubuh, dan hysteresis awal/akhir. State utama: WAITING → COLLECTING → FINALIZING → WAIT_NEUTRAL → WAITING. Tidak ada tombol mulai/selesai setiap kata. Nilai awal untuk pilot ialah pre-buffer 200 ms dan kandidat jeda akhir 300/500 ms; threshold gerak, durasi, dan re-arm dipilih pada development, belum dianggap optimum.

Satu segmen lengkap menghasilkan satu keputusan dan satu event. Menahan pose tidak boleh membuat event berulang. Kata yang sama boleh diprediksi lagi setelah batas gerakan baru; deduplikasi tidak hanya memakai label terakhir. Uji meliputi idle, transisi, ungkapan berjeda internal, gerakan cepat/lambat, pengulangan kata sama, serta tangan hilang di tengah gerakan. Frame tanpa tangan pada idle tidak dipaksa menjadi kelas kata. Maksimum satu inferensi aktif dan satu segmen tertunda menjadi batas awal; overload dilaporkan, bukan dibuang diam-diam.

Segmen test harus memiliki anotasi awal/akhir dan label. Classifier yang baik pada klip terisolasi belum membuktikan segmenter kamera benar. Stream sintetis dari held-out clips diberi penanda dan tidak menggantikan kamera nyata. Detail state, handoff, metrik event, dan milestone otomatis tersedia pada [keputusan scope 16 November](docs/Keputusan_Scope_Meiske_2026-11-16.md).

<a id="33-penerapan-metode-ai"></a>
## 3.3. Penerapan Metode AI

<a id="331-perancangan-model-pengenalan"></a>
### 3.3.1. Perancangan Model Pengenalan

Kandidat menerima `[batch,T,147]` beserta panjang sekuens, T≤112. LSTM dan GRU satu lapisan menjadi pembanding minimum dengan fitur/split yang sama; head memakai Dropout eksplisit dan linear 40 kelas. Kontrol mean pooling + MLP memeriksa manfaat urutan waktu. Segmenter otomatis memotong stream sebelum classifier; model tidak diminta menganggap setiap frame atau prefiks sebagai kata lengkap.

<a id="tabel-3-3"></a>
**Tabel 3.3. Parameter awal eksperimen dalam tenggat pendaftaran**

| Parameter | Rancangan awal |
|---|---|
| Hidden size/layer | 64, satu lapisan untuk LSTM dan GRU; 128 hanya bila pilot dan waktu membenarkan |
| Optimizer/loss | AdamW, lr 0,001, weight decay 0,0001, cross-entropy |
| Batch/epoch | Batch 16, maksimum 100 epoch, early stopping patience 10 pada macro-F1 holdout grup internal training |
| Regularisasi | Dropout head 0,3; gradient clipping norm 1,0; class weights hanya bila perlu dari distribusi training |
| Seed | Minimum satu seed yang ditetapkan sebelumnya (17) per kandidat; tiga seed 17/42/73 jika komputasi cukup; jumlah aktual dilaporkan |
| Augmentasi | Hanya training dan transformasi yang menjaga makna; mirror bukan augmentasi otomatis |
| Pemilihan | Macro-F1 internal dan biaya inferensi aktual; jika selisih ≤0,01 preferensi biaya lebih rendah hanya setelah diukur |

Parameter merupakan titik awal yang realistis, bukan nilai terbaik yang telah dibuktikan. Rancangan grid delapan konfigurasi dan fixed-64 ablation pada audit awal dipadatkan karena tersedia 15 hari kerja sebelum pendaftaran 7 Desember. Dua konfigurasi inti LSTM-64/GRU-64 memakai anggaran sebanding. Tambahan seed/ablation hanya dilakukan bila waktu cukup; pengurangan cakupan ditulis sebagai keterbatasan dan tidak menghapus pembanding minimum. Satu seed tidak digunakan untuk mengarang simpangan baku.

Test tidak dipakai untuk early stopping, pemilihan checkpoint, arsitektur, segmenter, atau threshold. Pemilihan memakai data pengembangan; semua keputusan dibekukan sebelum test. Simpan checkpoint, label map 40 kelas, aset ekstraktor/checksum, preprocessing, config/seed, split hash, log epoch, prediksi per sampel, jumlah parameter dan biaya inferensi. Hasil seluruh kandidat: [HASIL EKSPERIMEN: akan diisi], diperoleh dari eksperimen berkonfigurasi tetap serta evaluasi per kelas/stream.

<a id="332-keputusan-hasil-dan-penanganan-ketidakpastian"></a>
### 3.3.2. Keputusan Hasil dan Penanganan Ketidakpastian

Urutan keputusan ialah validasi kontrak, pemeriksaan kualitas, kesiapan layanan, lalu klasifikasi sekuens lengkap. Input yang gagal kualitas menghasilkan INVALID_INPUT. Layanan gagal menghasilkan error operasional tersendiri, bukan UNRECOGNIZED. Untuk input layak, `RECOGNIZED = final AND p1≥τ AND (p1−p2)≥δ`; selain itu UNRECOGNIZED. Status tersebut berarti belum dapat dikenali memadai, bukan pembuktian bahwa isyarat berada di luar 40 kelas.

Kandidat threshold awal untuk validasi: τ dalam {0,50;0,60;0,70;0,80;0,90;0,95;0,98;0,99}, δ dalam {0;0,05;0,10;0,15;0,20;0,30}. Nilai akhir τ dan δ: [HASIL EKSPERIMEN: akan diisi]. Cara memperoleh: hitung keputusan pada validation baseline dan negatif terpisah, pilih pasangan yang memaksimalkan baseline diterima-benar dengan syarat FAR luar kosakata ≤10%, penolakan gerakan tidak lengkap ≥90%, FRR baseline valid ≤15%, dan precision hasil diterima ≥90%. Syarat ini merupakan target operasional usulan, bukan hasil atau standar universal.

Jika tidak ada pasangan yang memenuhi syarat, laporkan ketidaklayakan baseline penolakan. Perbaiki data dan/atau uji head penolakan/kelengkapan dengan negatif training yang terpisah; jangan menyesuaikan threshold pada test. Satu kelas tambahan bernama unknown tidak dianggap mewakili seluruh isyarat asing. Gerakan terpotong yang berkualitas visual baik dapat tetap menghasilkan skor tinggi; keberhasilan deteksinya harus dibuktikan pada skenario khusus.

UI menyediakan kualitas/progres live sementara segmenter mengumpulkan gerakan otomatis. Sesudah akhir gerakan terdeteksi, sistem menerbitkan satu keputusan final dan arm ulang setelah batas netral/gerakan baru. Menahan pose dan mengulang kata yang sama diuji terpisah. Classifier klip lengkap tidak langsung dipakai untuk menerbitkan prefiks berkala tanpa evaluasi. Pengguna selalu dapat melaporkan hasil tidak sesuai, termasuk pada confidence tinggi; error layanan mengarah ke retry, bukan otomatis ke kontribusi.

<a id="333-hubungan-model-dengan-dataset-ekspansi"></a>
### 3.3.3. Hubungan Model dengan Dataset Ekspansi

Sistem kontribusi tidak menjalankan pelatihan otomatis. Video approved dikelompokkan menurut label final dan dikemas dengan manifest. Pengembang kemudian dapat melakukan ekstraksi fitur, pembagian data, training, evaluasi, dan rilis model secara manual. Dengan demikian, penambahan label pada katalog dataset dibedakan dari penambahan class index pada model.

Siklus data tertutup dalam ruang lingkup proyek berarti konteks kegagalan dapat ditelusuri sampai data terkurasi dan ekspor. Penutupan siklus sampai pembaruan bobot merupakan kegiatan pengembangan lanjutan yang dilakukan manual. Kemampuan recorder dan kurasi tidak bergantung pada keberhasilan proses inferensi temporal.

<a id="34-integrasi-ke-aplikasi"></a>
## 3.4. Integrasi ke Aplikasi

<a id="341-arsitektur-sistem"></a>
### 3.4.1. Arsitektur Sistem

Frontend menangani kamera, ekstraksi landmark, pengelolaan state, perekaman, dan tampilan status. FastAPI menyediakan layanan prediksi serta layanan kandidat. PostgreSQL menyimpan metadata dan hubungan data, sedangkan video serta arsip ditempatkan pada penyimpanan privat. Rancangan ini memperluas batas backend proyek yang sebelumnya belum digunakan untuk inferensi produksi pada browser.

<a id="gambar-3-1"></a>
```mermaid
flowchart LR
    U[Pengguna] --> FE[Frontend Next.js]
    FE --> CAM[Kamera dan fitur temporal]
    CAM --> AI[FastAPI: pengenalan kata]
    AI --> MOD[LSTM dan manifest model]
    AI --> DB[(PostgreSQL: metadata)]
    AI --> RES[Hasil dan tindak lanjut]
    RES --> FE
    FE --> REC[Recorder terpandu]
    REC --> DATA[FastAPI: validasi dan kandidat]
    DATA --> DB
    DATA --> FILE[(Storage privat: video)]
    K[Kurator] --> PANEL[Panel kurasi]
    PANEL --> DATA
    DATA --> EXP[Ekspor ZIP dan manifest]
    EXP -. Pelatihan dan rilis manual .-> MOD
```
**Gambar 3.1. Rancangan arsitektur pengenalan kata dan ekspansi dataset.**

Kamera tetap live dan segmenter menetapkan batas awal–akhir kata otomatis. Setiap segmen memiliki attempt ID dan hanya satu keputusan final. Maksimum satu request aktif dan satu segmen tertunda menjadi batas awal; tidak ada antrean tak terbatas. Timeout, pembatalan dan nomor generasi kamera mencegah respons lama memperbarui sesi baru. Layanan temporal memakai entrypoint tersendiri agar startup tidak memuat YOLO legacy. Boundary waiting, antrean, inferensi dan render masuk pengukuran latensi pengguna.

<a id="342-kebutuhan-fungsional-dan-nonfungsional"></a>
### 3.4.2. Kebutuhan Fungsional dan Nonfungsional

<a id="tabel-3-4"></a>
**Tabel 3.4. Kebutuhan sistem dan penanggung jawab**

| ID | Kebutuhan | Penanggung jawab |
|---|---|---|
| KF-01 | Kamera mengenali kata berulang dengan segmentasi otomatis tanpa tombol per kata; feedback kualitas/progres, arm ulang dan kontrol kamera tersedia | Meiske |
| KF-02 | Sistem menerima sekuens, memprediksi 40 kelas, dan menyimpan hasil final dengan versi model | Meiske |
| KF-03 | UI membedakan hasil dikenali, belum dikenali, input tidak memadai, dan error layanan | Meiske |
| KF-04 | Pengguna meneruskan konteks percobaan ke kontribusi atau memilih kontribusi mandiri | Bersama |
| KF-05 | Pengguna merekam kontribusi sesuai policy aktif 3–7 detik, melihat preview, mengulang, dan mengirim | Bunga |
| KF-06 | Backend memvalidasi video dan menyimpan kandidat yang lolos sebagai `PENDING` | Bunga |
| KF-07 | Pengguna melihat koleksi/status/catatan serta menghapus satu atau beberapa kontribusi miliknya | Bunga |
| KF-08 | Kurator meninjau video, mengesahkan label, dan melakukan Approve/Reject dengan catatan | Bunga |
| KF-09 | Kurator mengekspor batch approved beserta manifest yang dapat dibaca pipeline pelatihan | Bunga |
| KNF-01 | Operasi mengikuti autentikasi, kepemilikan, serta role; data video disimpan privat | Bersama |
| KNF-02 | Target awal latensi akhir gerakan–render termasuk segmentasi P95 ≤1.000 ms pada konfigurasi uji yang dicatat | Meiske |
| KNF-03 | Retry tidak menggandakan hasil/kandidat; mutasi metadata dan objek dapat ditelusuri | Sesuai modul |
| KNF-04 | UI dapat digunakan dengan keyboard dan memberi status teks, bukan warna/suara saja | Bersama |
| KNF-05 | Artefak model, data, serta hasil pengujian memiliki identitas versi dan manifest | Sesuai modul |

Nilai kuantitatif merupakan target awal proyek. Target akan dibekukan setelah pilot sebelum test akhir dan tidak diperlakukan sebagai hasil yang telah dicapai.

<a id="343-aktor-dan-use-case"></a>
### 3.4.3. Aktor dan Use Case

Aktor pengguna pengenalan menjalankan percobaan kamera. Aktor kontributor mengirim dan mengelola rekaman. Keduanya dapat merupakan akun yang sama. Pada skema terbaru kurator menggunakan `profiles.role='curator'`, yang ditetapkan operator tepercaya. Hak admin aplikasi tidak otomatis memberi hak kurasi. Penugasan ini merupakan otorisasi aplikasi, bukan bukti kompetensi BISINDO; kompetensi pemeriksa ditetapkan dalam protokol penelitian. Endpoint ekspor masih perlu dikembangkan. Pengembang menggunakan ekspor sebagai input proses pelatihan manual di luar otomatisasi aplikasi.

<a id="tabel-3-5"></a>
**Tabel 3.5. Use case sistem dan batas kontribusi individu**

| ID | Aktor dan use case | Kondisi akhir | Pemilik |
|---|---|---|---|
| UC-01 | Pengguna menjalankan pengenalan kata | Satu hasil final tersimpan atau error yang dapat ditindaklanjuti ditampilkan | Meiske |
| UC-02 | Pengguna melihat kata, keyakinan, dan riwayat | Hasil tersaji bersama konteks percobaan/model | Meiske |
| UC-03 | Pengguna memilih tindak lanjut hasil | Form kontribusi menerima sumber yang sah, atau percobaan diulang | Meiske; integrasi bersama |
| UC-04 | Kontributor merekam dan mengirim contoh | Kandidat valid menjadi `PENDING` | Bunga |
| UC-05 | Kontributor mengelola serta menghapus koleksi | Koleksi milik akun konsisten dan kandidat terhapus tidak diekspor | Bunga |
| UC-06 | Kurator memverifikasi kandidat | Kandidat menjadi `APPROVED` atau `REJECTED` dengan jejak keputusan | Bunga |
| UC-07 | Kurator mengekspor dataset | ZIP dan manifest tersedia atau proses gagal dengan alasan jelas | Bunga |

**Skenario UC-01:** pengguna mempunyai sesi valid, mengizinkan kamera, dan model siap. Kamera mengumpulkan landmark; sistem mendeteksi awal/akhir satu gerakan, mengirim segmen final, menampilkan keputusan dan menyimpan event sesuai kontrak. Sesudah jeda netral/gerakan baru, sistem otomatis siap untuk kata berikutnya termasuk label yang sama. Pose ditahan tidak menambah event. Alternatif ialah input buruk, izin/perangkat gagal, layanan gagal, atau backlog; masing-masing diberi feedback. Reset/navigasi membatalkan generasi agar respons lama tidak menambah hasil.

**Skenario UC-04:** prasyarat berupa sesi akun valid dan persetujuan penggunaan rekaman. Pengguna menentukan label usulan, mengikuti countdown, merekam, memeriksa playback, lalu mengirim. Backend memvalidasi konten dan menyimpan objek serta metadata. Jika validasi atau penyimpanan gagal, pengguna menerima alasan dan dapat mencoba kembali tanpa kandidat ganda.

**Skenario UC-06–UC-07:** kurator membuka antrean, memutar video, memeriksa label dan kelengkapan gerakan, kemudian memberi keputusan. Penolakan membutuhkan alasan; persetujuan membutuhkan label final. Ekspor hanya mengambil kandidat approved yang belum dihapus dan masih memenuhi izin penggunaan. Kandidat tidak sah, file hilang, atau konflik perubahan menggagalkan batch dengan pemberitahuan.

> **Penekanan kontribusi penulis:** Use case utama Meiske ialah UC-01, UC-02, dan sisi pemicu pada UC-03. Penulis mengembangkan UI kamera dan hasil, API temporal, penyimpanan event, serta serah-terima konteks; UC-04 sampai UC-07 tetap menjadi tanggung jawab Bunga.

<a id="344-alur-serah-terima-dan-rancangan-antarmuka"></a>
### 3.4.4. Alur Serah-Terima dan Rancangan Antarmuka

<a id="gambar-3-2"></a>
```mermaid
sequenceDiagram
    actor P as Pengguna
    participant F as UI Pengenalan
    participant A as API Temporal
    participant R as Recorder
    participant D as API Dataset
    actor K as Kurator
    P->>F: Melakukan satu gerakan
    F->>A: Sekuens final dan identitas percobaan
    A-->>F: Hasil belum dikenali dan event_id
    P->>F: Memilih kontribusi
    F->>R: Konteks event; kamera lama dihentikan
    P->>R: Memberi persetujuan, merekam, dan preview
    R->>D: Video dan label usulan
    D-->>R: Kandidat PENDING
    K->>D: Memeriksa video dan menetapkan label final
    D-->>K: APPROVED atau REJECTED beserta catatan
    K->>D: Memilih batch approved
    D-->>K: ZIP dan manifest dataset
```
**Gambar 3.2. Alur integrasi hasil pengenalan dan kontribusi dataset.**

Halaman pengenalan memuat preview kamera live, panduan posisi/jeda, progres pengumpulan segmen, status pemrosesan, kata final, riwayat dan pilihan ulangi/kontribusi. Tidak ada tombol Mulai/Selesai setiap kata; kontrol kamera tetap tersedia. Kata beberapa suku/ungkapan menjadi satu token. Hasil UNRECOGNIZED menampilkan CTA kontribusi tanpa memindahkan halaman otomatis pada setiap skor rendah; tombol hasil tidak sesuai tetap ada pada prediksi diterima.

Halaman recorder memuat label usulan, persetujuan, panduan framing, countdown, timer, playback, rekam ulang, serta submit. Koleksi pribadi menampilkan status, catatan, filter, pagination, dan pilihan penghapusan. Panel kurasi menampilkan video, metadata, label usulan/final, alasan keputusan, dan pemilihan batch ekspor.

Saat perpindahan ke recorder, kamera dan loop inferensi sebelumnya dihentikan. Video direkam ulang untuk memenuhi panduan kontribusi; rekaman pengenalan tidak otomatis diunggah. Konteks minimal berupa `source_event_id`, alasan, waktu, dan versi model. Pengguna yang masuk secara mandiri boleh tidak memiliki event sumber. Prediksi model tidak dijadikan label kebenaran secara otomatis.

<a id="345-kontrak-layanan"></a>
### 3.4.5. Kontrak Layanan

<a id="tabel-3-6"></a>
**Tabel 3.6. Rancangan layanan API**

| Layanan | Endpoint dan status pada snapshot | Masukan/keluaran pokok |
|---|---|---|
| Konfigurasi kata | Usulan `GET /api/v1/words/config` | Label model aktif, versi fitur/model, parameter, dan readiness |
| Prediksi temporal | Usulan `POST /api/v1/words/predict` | Sekuens final, identitas percobaan dan versi → keputusan, label opsional, confidence, timing, event |
| Riwayat kata | Usulan `GET /api/v1/words/events` | Pagination → hasil final milik pengguna |
| Kontribusi | Existing `POST /api/v1/contributions` | Video, label, consent, recognition_event_id opsional dan Idempotency-Key → kandidat/replay |
| Koleksi/detail | Existing `GET /api/v1/contributions` dan `GET /api/v1/contributions/{id}` | Koleksi/filter/pagination; metadata pemilik |
| Playback | Existing `GET /api/v1/contributions/{id}/video` dan `POST /api/v1/contributions/{id}/video-access` | Konten privat atau akses sementara setelah otorisasi |
| Penghapusan | Usulan `DELETE /api/v1/contributions/{id}` dan `POST /api/v1/contributions/bulk-delete` | RPC soft delete ada pada fondasi; endpoint/lifecycle cleanup ini belum ditemukan pada router audit |
| Antrean kurasi | Existing `GET /api/v1/dataset/review-queue` | Filter status/label → kandidat pihak berhak |
| Keputusan kurasi | Existing `POST /api/v1/dataset/reviews/{id}` | Decision, expected_revision, label final/alasan → keputusan melalui RPC |
| Ekspor | Usulan `POST /api/v1/dataset-exports` dan `GET /api/v1/dataset-exports/{id}` | Skema metadata ada; worker ZIP/manifest dan endpoint belum ditemukan |

Kontrak temporal usulan mengirim landmark mentah `[N,49,2]`, mask observasi `[N,49]`, timestamp relatif naik ketat, ukuran frame asli, orientasi, extractor/feature/model version, attempt_id, dan penanda final. Rancangan awal membatasi N≤150 dan body 512 KiB, lalu backend melakukan normalisasi serta sampling 15 Hz hingga T≤112. Nilai nonfinite, dimensi salah, timestamp mundur, versi tidak cocok, dan payload melebihi batas ditolak sebelum model. Idempotensi menggunakan UNIQUE(user_id,attempt_id), hash payload, dan konflik 409 bila ID sama berisi input berbeda. Retry identik menghasilkan event yang sama. Server mengambil user_id dari JWT, bukan body.

Kontrak kontribusi existing menggunakan `recognition_event_id`, sedangkan istilah `source_event_id` pada rancangan harus dipetakan secara eksplisit ke field tersebut. Pada snapshot audit schema menerima UUID opsional tetapi belum memeriksa keberadaan/kepemilikan event temporal; recorder saat ini hanya mengirim label dan consent. Integrasi harus memverifikasi event milik pengguna di server, menyelaraskan versi model/alasan pada kontrak, dan menambah relasi setelah tabel event tersedia. Kontribusi mandiri tetap memakai nilai NULL. Kontrak kontribusi menggunakan idempotency key untuk mencegah upload ganda akibat retry. `user_id` diambil dari token server, bukan dipercayai dari form. Kode error dibedakan per layanan dan kontraknya diuji. API dataset existing memakai 413 untuk ukuran, 422 untuk konten/container/resolusi/durasi tidak valid, 409 untuk konflik, dan 503 untuk layanan tidak tersedia. API temporal baru menetapkan error schema/versi sesuai kontrak; status 415 tidak diklaim sudah dipakai API dataset. Policy kontribusi aktif berversi, sedangkan durasi capture pengenalan ditetapkan terpisah.

<a id="346-skema-data-status-dan-penyimpanan"></a>
### 3.4.6. Skema Data, Status, dan Penyimpanan

<a id="tabel-3-7"></a>
**Tabel 3.7. Entitas data dan hubungan utama**

| Entitas | Atribut pokok | Hubungan dan aturan |
|---|---|---|
| `dataset_labels` existing dan label map model | ID, nama kanonis, normalized key, penanda baseline | Katalog existing digunakan ulang melalui pemetaan 40 class index; tidak membuat katalog vocabulary_labels duplikat tanpa kebutuhan yang terbukti |
| `model_versions` | Nama/versi model, task type, artefak, metadata temporal | Direferensikan event; model kata dipisahkan dari model alfabet |
| `word_recognition_events` | Pemilik, attempt ID, model, keputusan, label opsional, confidence, timing | Unik per pemilik dan percobaan; dapat dirujuk kandidat |
| `dataset_contributions` existing | Pemilik, label, objek, hash, metadata, consent, signer_pseudonym, recording_session_id, status, revision, deleted_at | recognition_event_id opsional; migrasi existing menyediakan audit review. Workflow review ulang harus mengikuti RPC/revisi aktual, bukan diasumsikan hanya PENDING |
| `dataset_exports` | Pembuat, status, versi manifest, lokasi ZIP, checksum, jumlah file | Satu ekspor memiliki banyak item snapshot |
| `dataset_export_items` | Export ID, candidate ID, label, path, hash snapshot | Menelusuri sumber setiap file dan dampak penghapusan kandidat |

Status kandidat berubah dari `PENDING` menjadi `APPROVED` atau `REJECTED`. Review menyimpan aktor, waktu, dan catatan; konflik versi tidak boleh menimpa keputusan sebelumnya. Penghapusan menggunakan atribut terpisah agar tidak mengubah makna tiga status kurasi. Kontributor tidak dapat menetapkan status approved melalui form atau akses database langsung.

Video dan ZIP disimpan privat. Backend memeriksa kepemilikan/role untuk akses data dan mengeluarkan akses playback sementara. Kebijakan RLS membatasi data pengguna. Jika operasi server memakai kredensial yang dapat melewati RLS, pemeriksaan otorisasi tetap wajib pada setiap query. Pengguna tidak dapat mengubah role dirinya.

Penyimpanan objek dan metadata memerlukan penanganan kegagalan: objek baru dibersihkan jika pencatatan kandidat gagal. Hapus kandidat langsung mengecualikannya dari antrean dan ekspor berikutnya; kegagalan penghapusan objek dicatat untuk retry. Ekspor yang memuat sumber yang ditarik ditandai tidak berlaku dan arsip terkelola dibersihkan. Salinan yang sudah diunduh tidak dapat ditarik otomatis; ID kandidat pada manifest membantu pengembang mengecualikannya dari penggunaan berikutnya.

<a id="347-format-serah-terima-dataset"></a>
### 3.4.7. Format Serah-Terima Dataset

Arsip berisi direktori video per label, `manifest.csv`, `labels.json`, dan README. Path dibentuk dari ID serta slug server, bukan nama unggahan pengguna. Manifest minimal mencatat identitas kandidat, label final, path relatif, hash, durasi, resolusi, FPS, codec, pemeraga/sesi samaran, sumber, consent, dan waktu approval.

Target awal ekspor dibatasi 50 video atau 200 MiB per batch. Snapshot diverifikasi kembali sebelum publikasi agar arsip parsial atau sumber yang telah dihapus tidak dilaporkan berhasil. Format “siap latih” berarti dapat dibaca loader dan diteruskan ke ekstraksi fitur, bukan sudah berisi checkpoint baru. Pembagian train/validation/test dilakukan manual dengan memperhatikan kelompok pemeraga/sesi.

<a id="35-evaluasi-hasil"></a>
## 3.5. Rancangan Evaluasi

Evaluasi menguji pengklasifikasi, segmenter otomatis, rejection, layanan dan kegunaan secara terpisah. Model, fitur, split, seed rilis, parameter boundary/re-arm dan threshold dibekukan sebelum test. Hasil memakai [HASIL EKSPERIMEN: akan diisi]. Mock hanya membuktikan fungsi; evaluasi model memakai model asli dan label rujukan yang asalnya didokumentasikan. Pada baseline, label rujukan awal ialah label Kaggle; audit linguistik tidak dianggap selesai. Label stream nyata/gerakan tidak lengkap perlu penilai atau batas ketidakpastian yang dinyatakan eksplisit.

<a id="tabel-3-8"></a>
**Tabel 3.8. Metrik dan target operasional awal**

| Ukuran | Definisi/penyebut | Target usulan sebelum pilot |
|---|---|---|
| Top-1 accuracy | Prediksi top-1 benar / baseline yang dapat diproses, sebelum threshold | ≥80%; jumlah input gagal tetap disajikan terpisah |
| Macro-F1 | Rata-rata F1 seluruh 40 kelas; zero_division=0 | ≥0,75 |
| Keberhasilan aplikasi | Baseline diterima-benar / seluruh percobaan baseline, termasuk gagal ekstraksi/layanan | ≥75% |
| Coverage dan FRR | Baseline valid diterima/N_valid; baseline valid UNRECOGNIZED/N_valid | Coverage ≥85%; FRR ≤15%; false INVALID_INPUT dilaporkan terpisah |
| Precision diterima | Diterima-benar / seluruh baseline yang diterima | ≥90%; NA bila penyebut nol |
| FAR luar kosakata | RECOGNIZED pada isyarat asing / seluruh uji isyarat asing | ≤10% |
| Penolakan semantik | UNRECOGNIZED / seluruh uji negatif yang kualitas visualnya layak | ≥90% masing-masing untuk asing dan tidak lengkap |
| Input tanpa tangan | INVALID_INPUT / seluruh uji tanpa tangan | ≥95%; false RECOGNIZED target 0% pada set uji |
| Layanan gagal | Error yang tepat / seluruh injeksi gangguan | 100%; tidak menghasilkan event kata sukses |
| Latensi | P95 akhir gerakan–render, termasuk endpointing, pada jam monotonic browser | ≤1.000 ms pada perangkat/jaringan yang dicatat |

Pada baseline valid, RECOGNIZED, UNRECOGNIZED, false INVALID_INPUT, dan SERVICE_ERROR dilaporkan dengan penyebut tetap. Dengan demikian FRR tidak disamakan otomatis dengan 1−coverage bila ada kegagalan gate/layanan. Untuk negatif, error layanan dan kegagalan gate dicatat sebagai outcome tersendiri; keduanya tidak dihitung sebagai keberhasilan penolakan semantik. Confusion matrix 40×40 dilengkapi tabel outcome aplikasi; confusion matrix saja dapat menyembunyikan penolakan atau gagal ekstraksi.

<a id="tabel-3-9"></a>
**Tabel 3.9. Skenario uji isyarat tidak teridentifikasi dan gangguan**

| ID | Skenario/data test yang direncanakan | Keputusan dan pemeriksaan |
|---|---|---|
| U-01 | Sedikitnya 100 percobaan isyarat di luar 40 kelas dari ≥5 label dan, bila tersedia, ≥5 pemeraga; sertakan yang mirip baseline | UNRECOGNIZED; FAR ≤10%, penolakan semantik ≥90%; label negatif validation dan test berbeda |
| U-02 | Sedikitnya 100 gerakan tidak lengkap: berhenti dini, awalan/akhiran hilang; rujukan diverifikasi pemeriksa BISINDO | Penolakan semantik ≥90%, false acceptance ≤10%; potongan yang sah sebagai kata lain tidak dipaksa berlabel negatif |
| U-03 | Sedikitnya 100 percobaan kamera kosong, tangan di luar frame, tertutup total, atau tidak terdeteksi | INVALID_INPUT ≥95%, false RECOGNIZED target 0%; isyarat satu tangan sah menjadi kontrol positif |
| U-04 | Sedikitnya 20 pengulangan per jenis: offline/putus jaringan, timeout, 503/model belum siap, respons rusak, token kedaluwarsa, respons terlambat setelah cancel | Error tepat 100%, tidak ada kata sukses palsu, retry tidak membuat event ganda; tiap jenis dilaporkan terpisah |

Validation negatif dipisahkan dari test negatif; target U-01 memakai ≥5 label lain pada validation sehingga keseluruhan rencana mencakup sedikitnya sepuluh label asing. Take/induk dan turunannya tidak melintasi subset. Pemisahan pemeraga untuk negatif dilakukan hanya jika tersedia pemeraga berbeda; bila pemeraga sama, batas satu pemeraga tetap dilaporkan dan tidak dianggap signer-independent. Potongan U-02 mengikuti subset induk; beberapa potongan satu take bukan sampel independen. Jumlah aktual, sumber, pemeraga dan penilai dicatat; rencana pengumpulan tidak dianggap telah tersedia. Gerakan non-isyarat dilaporkan terpisah dari isyarat asing.

Semua proporsi dilaporkan sebagai pembilang/penyebut, nilai titik, dan interval kepercayaan. Gunakan Wilson 95% untuk unit independen; bila banyak klip berasal dari pemeraga/induk yang sama, bootstrap pada tingkat kelompok serta laporkan jumlah kelompok dan keterbatasannya. Tiga seed bukan tiga populasi pemeraga. Target FAR ≤10% menyatakan target nilai titik pada set uji; klaim batas populasi memerlukan interval yang mendukungnya. Set awal 30 video asing pada proposal hanya memadai sebagai pilot kasar.

<a id="tabel-3-10"></a>
**Tabel 3.10. Kasus fungsi dan layanan yang harus dibuktikan**

| ID | Skenario | Kriteria |
|---|---|---|
| M-01 | Izin kamera, perangkat hilang, satu tangan sah, kedua tangan hilang | State dan tindakan sesuai; tidak menyamakan satu tangan dengan input rusak |
| M-02 | Timestamp/dimensi salah, NaN, versi/payload salah | Validasi sebelum model; error terdokumentasi |
| M-03 | Skor tepat di bawah/sama/di atas τ dan δ | Keputusan server dan UI konsisten |
| M-04 | Pause/reset/flip/logout/tab tersembunyi/navigasi ketika request berjalan | Tidak ada hasil atau commit dari generasi lama; track dan buffer dilepas |
| M-05 | Retry final dan attempt_id sama dengan payload berbeda | Satu event untuk retry identik; konflik 409 untuk payload berbeda |
| M-06 | Label beberapa kata, history, akses pengguna lain | Satu token label; riwayat terisolasi; role tidak dapat dinaikkan sendiri |
| M-07 | Event sumber sah, palsu, milik orang lain, dan kontribusi mandiri | Konteks diverifikasi server atau ditolak; NULL sah untuk mandiri |
| M-08 | Keyboard, fokus dialog, screen reader, error tanpa suara | Tugas inti dapat diselesaikan dengan status teks |

Benchmark utama mengukur akhir gerakan beranotasi sampai hasil dirender, termasuk endpointing, antrean, ekstraksi tersisa, preprocessing, model/backend dan jaringan. Komponen serta cold start dilaporkan terpisah; inference_ms existing bukan latensi E2E. Rencana sedikitnya 100 hasil kata warm pada tiap beban satu dan dua pengguna dijalankan pada perangkat desktop/mobile yang dicatat; jumlah aktual, P50/P95, error rate, payload, CPU/GPU/RAM dan browser dilaporkan. FPS kamera/ekstraksi dan frekuensi hasil kata berbeda. Timestamp anotasi/PTS dipetakan ke jam monotonic browser; jangan mengurangkan jam server dan browser yang tidak sinkron.

UAT direncanakan pada 5–8 calon pengguna dengan pengalaman BISINDO tercatat. Target awal ≥80% tugas inti selesai tanpa bantuan; laporkan penyebut tugas/peserta dan kegagalan. Tugas mencakup capture, membaca hasil/keyakinan, memperbaiki input, riwayat, dan kontribusi. UAT tidak membuktikan generalisasi pengenal. Demonstrasi memakai model asli; mock hanya untuk gangguan yang dikendalikan. Pengujian regresi mencakup alfabet, autentikasi, kontribusi, dan kontrak ekspor/loader bila telah tersedia.

### Evaluasi pengenalan otomatis pada stream

Selain test klip 40 kelas, siapkan stream development dan stream test berbeda dengan anotasi awal/akhir kata dan jeda. Target awal sedikitnya 20 stream test sekitar lima kata, mencakup seluruh 40 kelas, pengulangan kata sama, tahan pose, idle, transisi, ungkapan, variasi tempo serta U-01–U-04. Angka ini rencana pengumpulan, bukan hasil. Stream sintetis berbasis held-out clips ditandai terpisah dari kamera nyata; semua turunan mewarisi split sumber.

Hitung event precision/recall/F1, missed-word rate, duplicate commits per jumlah kata rujukan, false commits saat idle, dan P50/P95 dari akhir gerakan beranotasi sampai render. Matching prediksi–rujukan satu-lawan-satu memakai label dan overlap segmen; kandidat IoU temporal ≥0,5 dibekukan sebelum test. Prediksi ekstra menjadi FP, kata tanpa prediksi benar menjadi FN. Target awal event precision/recall ≥80%, duplikasi ≤5% dan nol false commit pada interval idle yang diuji; ini target, bukan hasil atau jaminan nol risiko.

Latensi utama memasukkan waktu tunggu segmentasi/endpointing, bukan hanya saat API dipanggil. Target P95 ≤1.000 ms pada desktop/mobile yang dicatat tetap harus diuji. Semua hasil: [HASIL EKSPERIMEN: akan diisi], melalui replay beranotasi dan log kamera/event yang dipetakan pada jam monotonic browser. Tidak ada klaim generalisasi antar-pemeraga tanpa data orang baru.

<a id="36-rencana-implementasi-dan-pembekuan"></a>
## 3.6. Rencana Implementasi dan Pembekuan

Urutan pelaksanaan ialah validasi sumber/pemeraga → manifest dan split → ekstraktor serta pilot 40 kelas → eksperimen LSTM/GRU/kontrol → kontrak API dan event → UI temporal → integrasi kontribusi → pemilihan threshold → pembekuan → test model/penolakan/layanan → benchmark dan UAT → penulisan hasil. Task, dependensi, estimasi, deliverable, risiko, dan kriteria selesai tersedia pada [plan eksekusi final](docs/Audit_Revisi_Plan_TA_Meiske_2026-11-15.md#5-plan-eksekusi-final).

Pendaftaran sidang diberikan pada 7 Desember 2026; tanggal pelaksanaan sidang belum diketahui. Dari 16 November tersedia 21 hari kalender atau 15 hari Senin–Jumat sebelum pendaftaran. Estimasi normal 33–44 hari kerja tidak muat. Target agresif kandidat produk 4 Desember, milestone dan risiko tersedia pada [plan 15 hari kerja](docs/Keputusan_Scope_Meiske_2026-11-16.md#plan-15-hari-kerja-menuju-7-desember). Transformer, auto-retraining, ekspor ZIP baru dan eksperimen luas tidak ditambahkan ke scope Meiske; segmentasi otomatis dan pengujian stream tetap wajib karena diminta pengguna. Jika milestone data/fitur/model/integrasi gagal, status dan risiko jadwal dinyatakan apa adanya.

<a id="bab-iv-hasil-implementasi-dan-pengujian"></a>
# BAB IV HASIL IMPLEMENTASI DAN PENGUJIAN

<a id="41-kondisi-implementasi-terverifikasi"></a>
## 4.1. Kondisi Implementasi Terverifikasi

Snapshot kode audit ialah commit `f5def5cbcad029c35cace81794c8319b0010972b`, diperiksa pada 15 November 2026. Modul baru pengenal temporal 40 kelas belum ditemukan pada inventaris kode dan artefak audit. Status existing dijelaskan agar penggunaan kembali tidak diklaim sebagai hasil pengembangan temporal penulis. Pemeriksaan repository tidak membuktikan deployment produksi atau penerapan migrasi remote.

<a id="tabel-4-1"></a>
**Tabel 4.1. Implementasi yang tersedia dan batas pembuktiannya**

| Komponen | Bukti | Status |
|---|---|---|
| Alfabet 26 kelas YOLO11n ONNX | `apps/frontend/public/models/bisindo-yolo11n/manifest.json`; `lib/translateApi.ts`, `lib/yoloSession.ts` | Ada di kode; checksum artefak lokal sesuai manifest; bukan model 40 kata |
| Capture frame, akumulasi huruf, history alfabet | `lib/imagePreprocess.ts`, `lib/translateState.ts`, `lib/userData.ts`; migrasi RPC alfabet | Ada di kode; kontraknya belum mendukung event kata temporal |
| API gambar lama | `apps/backend/app/api/v1/endpoints/translation.py`; `ml_service.py` | Ada; citra tunggal dan YOLO, bukan API sekuens |
| Recorder, upload, validasi media, playback, koleksi, review | `components/features/dataset/ContributionRecorder.tsx`, `hooks/useDatasetRecorder.ts`; `dataset.py`, `dataset_service.py`, `dataset_media.py` | Ada di kode sebagai fondasi modul kontribusi; integrasi event temporal belum selesai |
| Policy kontribusi dan role | Migrasi `20261112110000_recording_duration_3_7_seconds.sql` dan `20261112090000_curator_profile_role.sql` | Ada di migrasi; durasi aktif 3–7 detik dan role curator; penerapan remote belum diperiksa |
| Ekspor ZIP | Skema `dataset_exports` dan `dataset_export_items` pada migrasi fondasi | Skema ada; endpoint/worker pengemasan ZIP belum ditemukan |
| Landmark, segmenter otomatis, training, checkpoint 40 kata, API words, word events | `docs/audit-meiske-2026-11-15/source_inventory.txt` dan router/migrasi yang diinspeksi | Belum ditemukan; belum menjadi hasil implementasi |

<a id="42-hasil-audit-dataset"></a>
## 4.2. Hasil Audit Teknis Dataset

<a id="tabel-4-2"></a>
**Tabel 4.2. Hasil pemeriksaan berkas yang telah dijalankan**

| Pemeriksaan | Hasil | Bukti |
|---|---|---|
| Jumlah dan distribusi awal | 2.000 MP4; 40 direktori × 50 video | `class_counts.csv`, `summary.json` |
| Hash byte | 2.000 SHA-256 berbeda | `dataset_inventory.csv` |
| Durasi container header | 1,493333–3,84 detik; 1.848 berkas di bawah tiga detik | `dataset_inventory.csv`; ini durasi container, bukan anotasi gerakan |
| Pembacaan frame | 2.000/2.000 terbaca; 142.023 frame sesuai jumlah sampel header | `decode_inventory.csv`, `decode_summary.json`; OpenCV 4.13.0 |
| Dimensi decode | Seluruh berkas 400×300 piksel | `decode_summary.json` |
| Sumber, pemeraga dan label | Kaggle, satu pemeraga dan MIT menurut Meiske; versi unduhan/induk dan validitas linguistik belum diverifikasi | Klarifikasi pengguna 16 November; inventaris teknis awal tetap menyimpan UNKNOWN, bukan metadata yang dibuat-buat |
| Train/validation/test | Belum ditetapkan | Kolom UNASSIGNED pada `class_counts.csv` |

Seluruh bukti pada tabel tersimpan di [direktori audit](docs/audit-meiske-2026-11-15/). Pembacaan OpenCV tidak menggantikan audit bahasa, duplikasi visual, ataupun pemeriksaan decoder FFmpeg dengan mode error ketat. Hash unik tidak membuktikan independensi video atau keragaman pemeraga. Kesesuaian landmark pada resolusi ini belum diukur.

<a id="43-hasil-pengujian-tersedia"></a>
## 4.3. Hasil Pengujian yang Tersedia

Audit menjalankan enam berkas tes frontend: `translateApi`, `translateState`, `yoloPreprocess`, `yoloPostprocess`, `useDatasetRecorder`, dan `dataset/api`; hasilnya 62 tes lulus. Tes facade inferensi memakai mock, sehingga angka ini tidak membuktikan akurasi YOLO maupun model temporal. Rekap perintah dan batas verifikasi tersedia pada [catatan verifikasi](docs/audit-meiske-2026-11-15/verification.md).

<a id="44-hasil-model-temporal-dan-integrasi"></a>
## 4.4. Hasil Model Temporal dan Integrasi

<a id="tabel-4-3"></a>
**Tabel 4.3. Hasil yang belum tersedia**

| Luaran | Hasil | Cara mengisi |
|---|---|---|
| Split sah dan validitas semantik per kelas | [HASIL EKSPERIMEN: akan diisi] | Jalankan audit sumber, review ahli, deduplikasi visual, dan pemeriksaan grup; sertakan manifest serta rekap per kelas |
| Kualitas ekstraksi dan ablation sekuens | [HASIL EKSPERIMEN: akan diisi] | Ekstraksi semua subset memakai konfigurasi terkunci; hitung observasi hilang per kelas, bandingkan padding durasi asli dengan 64 langkah pada data pengembangan |
| LSTM vs GRU vs kontrol tanpa urutan | [HASIL EKSPERIMEN: akan diisi] | Simpan konfigurasi, log, jumlah seed yang benar-benar dijalankan, parameter dan biaya inferensi pada split yang sama |
| Test 40 kelas dan keputusan aplikasi | [HASIL EKSPERIMEN: akan diisi] | Evaluasi sekali setelah freeze; sajikan prediksi per sampel, macro-F1, confusion matrix, coverage, dan keberhasilan dengan seluruh percobaan sebagai penyebut |
| τ, δ, dan penolakan U-01/U-02/U-03 | [HASIL EKSPERIMEN: akan diisi] | Pilih pada validation terpisah; laporkan hasil test setiap skenario, pembilang/penyebut, dan interval |
| Kegagalan layanan U-04 dan fungsi M-01–M-08 | [HASIL EKSPERIMEN: akan diisi] | Jalankan fault injection dan uji state/API/DB; sertakan log, hasil aktual, dan regresi |
| Segmentasi otomatis dan latensi akhir gerakan–render | [HASIL EKSPERIMEN: akan diisi] | Uji stream/kamera asli, kata sama berulang, pose ditahan, idle, event precision/recall, miss/duplikasi, endpointing dan desktop/mobile cold/warm |
| Riwayat kata dan pemicu kontribusi dengan event sah | [HASIL EKSPERIMEN: akan diisi] | Demonstrasikan label ungkapan, idempotensi, validasi owner event, serta pelepasan kamera |
| UAT dan integrasi sampai ekspor/loader | [HASIL EKSPERIMEN: akan diisi] | Observasi tugas peserta dan telusuri video sampai batch yang benar-benar dapat dibaca loader |

<a id="bab-v-kesimpulan-dan-saran"></a>
# BAB V KESIMPULAN DAN SARAN

<a id="51-kesimpulan-berdasarkan-bukti"></a>
## 5.1. Kesimpulan Berdasarkan Bukti

Pada snapshot audit, Signify AI telah menyediakan fondasi alfabet dan sebagian alur kontribusi. Inventaris 40×50 video terkonfirmasi teknis. Klarifikasi Meiske menyatakan sumber Kaggle, MIT dan satu pemeraga; validitas linguistik, hubungan take/induk, split dan generalisasi ke orang baru belum dibuktikan. Model temporal, segmenter otomatis, serta hasil pengenalan 40 kelas/stream belum tersedia sehingga tujuan dan target akurasi, penolakan serta latensi belum dapat dinyatakan tercapai. Bukti pada Bab IV membedakan kode existing, hasil audit teknis dan keterangan pengguna.

Kesimpulan akhir untuk tujuan pertama, pipeline temporal: [HASIL EKSPERIMEN: akan diisi], berdasarkan artefak implementasi dan evaluasi §4.4. Kesimpulan tujuan kedua, integrasi umpan balik/riwayat/kontribusi: [HASIL EKSPERIMEN: akan diisi], berdasarkan pengujian fungsi dan demonstrasi. Kesimpulan tujuan ketiga, mutu dan keterbatasan: [HASIL EKSPERIMEN: akan diisi], berdasarkan test 40 kelas, skenario penolakan, benchmark, dan UAT. Pernyataan terbaik hanya dapat digunakan dengan batas kandidat/protokol yang benar-benar diuji.

<a id="52-saran-dan-batas-generalisasi"></a>
## 5.2. Saran dan Batas Generalisasi

Prioritas berikutnya ialah pencatatan versi/sumber Kaggle, hubungan take, split pada satu pemeraga, pilot landmark/segmenter, serta LSTM–GRU dan integrasi fallback. Penilaian linguistik dan kemungkinan pemeraga tambahan dibahas dengan Bunga; bila belum tersedia, laporan membatasi hasil pada data yang benar-benar diuji. Saran akhir dari kesalahan boundary, model, penolakan, latensi dan pengguna: [HASIL EKSPERIMEN: akan diisi], berdasarkan hasil Bab IV. Tidak ada kesimpulan bahwa model langsung belajar dari kontribusi.

<a id="daftar-pustaka"></a>
# DAFTAR PUSTAKA

Amershi, S., Begel, A., Bird, C., DeLine, R., Gall, H., Kamar, E., Nagappan, N., Nushi, B., & Zimmermann, T. (2019). Software engineering for machine learning: A case study. In *2019 IEEE/ACM 41st International Conference on Software Engineering: Software Engineering in Practice (ICSE-SEIP)* (pp. 291–300). IEEE. [Naskah dan metadata publikasi](https://www.microsoft.com/en-us/research/publication/software-engineering-for-machine-learning-a-case-study/).

Bazarevsky, V., Grishchenko, I., Raveendran, K., Zhu, T., Zhang, F., & Grundmann, M. (2020). *BlazePose: On-device real-time body pose tracking* [Preprint]. arXiv. [https://doi.org/10.48550/arXiv.2006.10204](https://doi.org/10.48550/arXiv.2006.10204).

Gebru, T., Morgenstern, J., Vecchione, B., Vaughan, J. W., Wallach, H., Daumé III, H., & Crawford, K. (2021). Datasheets for datasets. *Communications of the ACM, 64*(12), 86–92. [https://doi.org/10.1145/3458723](https://doi.org/10.1145/3458723).

Guo, C., Pleiss, G., Sun, Y., & Weinberger, K. Q. (2017). On calibration of modern neural networks. In D. Precup & Y. W. Teh (Eds.), *Proceedings of the 34th International Conference on Machine Learning* (Vol. 70, pp. 1321–1330). PMLR. [Artikel dan naskah lengkap](https://proceedings.mlr.press/v70/guo17a.html).

Hochreiter, S., & Schmidhuber, J. (1997). Long short-term memory. *Neural Computation, 9*(8), 1735–1780. [https://doi.org/10.1162/neco.1997.9.8.1735](https://doi.org/10.1162/neco.1997.9.8.1735).

Li, D., Rodriguez, C., Yu, X., & Li, H. (2020). Word-level deep sign language recognition from video: A new large-scale dataset and methods comparison. In *Proceedings of the IEEE/CVF Winter Conference on Applications of Computer Vision (WACV)* (pp. 1459–1469). [Naskah pada prosiding CVF](https://openaccess.thecvf.com/content_WACV_2020/html/Li_Word-level_Deep_Sign_Language_Recognition_from_Video_A_New_Large-scale_WACV_2020_paper.html). [https://doi.org/10.1109/WACV45572.2020.9093512](https://doi.org/10.1109/WACV45572.2020.9093512).

Sambasivan, N., Kapania, S., Highfill, H., Akrong, D., Paritosh, P., & Aroyo, L. (2021). “Everyone wants to do the model work, not the data work”: Data cascades in high-stakes AI. In *Proceedings of the 2021 CHI Conference on Human Factors in Computing Systems* (pp. 1–15). Association for Computing Machinery. [https://doi.org/10.1145/3411764.3445518](https://doi.org/10.1145/3411764.3445518).

Saputra, M. A., & Rakun, E. (2024). Recognizing Indonesian sign language (Bisindo) gesture in complex backgrounds. *Indonesian Journal of Electrical Engineering and Computer Science, 36*(3), 1583–1593. [https://doi.org/10.11591/ijeecs.v36.i3.pp1583-1593](https://doi.org/10.11591/ijeecs.v36.i3.pp1583-1593).

Whang, S. E., Roh, Y., Song, H., & Lee, J.-G. (2023). Data collection and quality challenges in deep learning: A data-centric AI perspective. *The VLDB Journal, 32*, 791–813. [https://doi.org/10.1007/s00778-022-00775-9](https://doi.org/10.1007/s00778-022-00775-9).

Zhang, F., Bazarevsky, V., Vakunov, A., Tkachenka, A., Sung, G., Chang, C.-L., & Grundmann, M. (2020). *MediaPipe Hands: On-device real-time hand tracking* [Preprint]. arXiv. [https://doi.org/10.48550/arXiv.2006.10214](https://doi.org/10.48550/arXiv.2006.10214).

anggiyohanespardede. (Tahun/versi publikasi belum diverifikasi). *BISINDO 40 Kata mp4* [Dataset]. Kaggle. [Sumber yang diberikan Meiske](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data). Lisensi MIT menurut keterangan pengguna 16 November 2026; versi unduhan perlu dilengkapi.

Referensi lisensi: [teks MIT yang ditautkan pengguna](https://www.mit.edu/~amini/LICENSE.md). Bukti kebutuhan dan tenggat: [klarifikasi 16 November](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json) dan [keputusan scope Meiske](docs/Keputusan_Scope_Meiske_2026-11-16.md).

Chung, J., Gulcehre, C., Cho, K., & Bengio, Y. (2014). *Empirical evaluation of gated recurrent neural networks on sequence modeling*. [Naskah penulis](https://arxiv.org/abs/1412.3555).

Bai, S., Kolter, J. Z., & Koltun, V. (2018). *An empirical evaluation of generic convolutional and recurrent networks for sequence modeling*. [Naskah penulis](https://arxiv.org/abs/1803.01271).

Hendrycks, D., & Gimpel, K. (2017). *A baseline for detecting misclassified and out-of-distribution examples in neural networks*. ICLR. [Naskah penulis](https://arxiv.org/abs/1610.02136).

Dokumentasi implementasi yang diakses 15 November 2026: [MediaPipe Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Python), [MediaPipe Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Python), [PyTorch 2.12 packed sequence](https://docs.pytorch.org/docs/2.12/generated/torch.nn.utils.rnn.pack_padded_sequence.html), dan [scikit-learn GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html). Versi runtime yang benar-benar dipakai akan dicatat pada manifest model.

<a id="lampiran"></a>
# LAMPIRAN

<a id="lampiran-a-instrumen-pengumpulan-kebutuhan"></a>
## Lampiran A. Instrumen Pengumpulan Kebutuhan

Instrumen berikut merupakan rencana wawancara dan observasi, bukan hasil pengumpulan kebutuhan yang sudah dilaksanakan. Peserta diberi penjelasan tujuan kegiatan, data yang dicatat, dan pilihan tidak mengikuti kegiatan. Identitas pada catatan penelitian menggunakan kode peserta.

**Pertanyaan untuk pengguna pengenalan dan kontributor:**

1. Kosakata apa yang ingin dicoba, dan bagaimana pengalaman peserta menggunakan BISINDO?
2. Informasi apa yang dibutuhkan untuk menempatkan tubuh dan tangan di depan kamera?
3. Apa perbedaan yang dipahami peserta antara “belum dikenali”, “perbaiki input”, dan “layanan tidak tersedia”?
4. Apakah label “keyakinan model” membantu memahami hasil tanpa dianggap sebagai jaminan kebenaran?
5. Pada tahap mana peserta perlu merekam ulang, dan apakah preview cukup membantu menentukan kelayakan rekaman?
6. Informasi apa yang dibutuhkan peserta sebelum menyetujui pengiriman video?
7. Apakah status kandidat, catatan kurator, dan cara menghapus kontribusi dapat ditemukan dengan mudah?

**Pertanyaan untuk kurator dan pengembang konsumen data:**

1. Apa syarat minimal video agar satu isyarat dapat dinilai lengkap?
2. Bagaimana label, variasi isyarat, serta ketidakpastian makna diputuskan?
3. Metadata apa yang diperlukan untuk menelusuri pemeraga, sesi, dan asal kandidat tanpa memublikasikan identitas pribadi?
4. Bagaimana alasan penolakan disampaikan agar dapat ditindaklanjuti kontributor?
5. Informasi apa yang wajib tersedia pada ekspor untuk pembagian data dan pelatihan manual?
6. Bagaimana kandidat yang ditarik dari penggunaan harus ditandai pada batch ekspor?

Catatan kebutuhan akan memuat kode peserta, peran/pengalaman relevan, tanggal, tugas, temuan, kebutuhan yang diturunkan, prioritas, pemilik modul, dan kriteria penerimaan. Persetujuan peserta dan dokumentasi observasi dikelola terpisah dari hasil anonim. Temuan yang belum diperoleh tidak ditulis sebagai fakta.

<a id="lampiran-b-identitas-produk-dan-sumber-observasi-internal"></a>
## Lampiran B. Identitas Produk dan Sumber Observasi Internal

Produk yang dikembangkan adalah Signify AI. Alamat remote repository pada workspace adalah [repository Signify AI](https://github.com/godlovesmei/signify-ai). Tautan ini menunjukkan lokasi kode proyek, bukan bukti bahwa modul usulan telah diterapkan atau menjadi publikasi ilmiah.

Sumber berikut digunakan **hanya untuk mendeskripsikan kondisi awal dan keputusan internal proyek**. Sumber ini tidak menggantikan jurnal/artikel pada Daftar Pustaka.

| Kode observasi | Artefak internal | Informasi yang digunakan |
|---|---|---|
| OBS-01 | [README proyek](README.md), [kontrak inferensi frontend](apps/frontend/lib/translateApi.ts), [manifest model frontend](apps/frontend/lib/yoloModel.ts) | Sistem awal berorientasi alfabet dan menjalankan inferensi ONNX di browser |
| OBS-02 | [Endpoint gambar](apps/backend/app/api/v1/endpoints/translation.py), [endpoint dataset](apps/backend/app/api/v1/endpoints/dataset.py) | API gambar ada; API kandidat sudah ada pada snapshot November; API temporal belum ditemukan |
| OBS-03 | [Migrasi skema awal](supabase/migrations/20260422090000_init_signify_erd.sql), [migrasi sinkronisasi](supabase/migrations/20260605030000_production_data_sync.sql) | Model data riwayat berorientasi huruf dan fondasi role/autentikasi |
| OBS-04 | [Dataset Kaggle](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data), [inventaris](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [klarifikasi](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json) | Inventaris/decode terverifikasi; sumber Kaggle, satu pemeraga dan MIT berdasarkan keterangan Meiske; hubungan take/split dan linguistik belum diverifikasi |
| OBS-05 | [Rancangan teknis bersama](PROPOSAL_RESEARCH_TA.md) | Pembagian dua alur bisnis, batas scope, kontrak, dan target awal pengembangan |

Observasi awal dilakukan 19 September 2026 dan diperbarui melalui audit workspace 15 November 2026. Informasi implementasi pada lampiran ini berasal dari workspace lokal, bukan pemeriksaan layanan produksi. Dataset video bukan sumber publik yang diasumsikan bebas disebarluaskan. Distribusi data penelitian akan mengikuti persetujuan penggunaan yang terdokumentasi.

<a id="lampiran-c-protokol-pengujian-dan-uat"></a>
## Lampiran C. Protokol Pengujian dan UAT

Setiap pengujian akan dicatat dengan identitas kasus, kebutuhan terkait, versi aplikasi/model/data, lingkungan, prasyarat, masukan, langkah, hasil yang diharapkan, hasil aktual, status, bukti, serta tindak lanjut. Pada tahap proposal, hasil aktual belum tersedia; lampiran ini menetapkan protokol pencatatan dan bukan lembar kelulusan yang telah ditandatangani.

Tugas UAT Meiske: (1) membuka halaman kata dan mengaktifkan kamera; (2) menyelesaikan satu gerakan baseline; (3) menjelaskan hasil dan keyakinan model; (4) memperbaiki input yang tidak memadai; (5) menemukan hasil pada riwayat; dan (6) membuka kontribusi ketika hasil belum sesuai. Observer mencatat keberhasilan tanpa bantuan, waktu, jenis kesalahan, dan komentar setiap tugas. Model asli digunakan pada tugas pengenalan, sedangkan kondisi error dapat disiapkan secara terkontrol dengan penjelasan kepada peserta.

Status uji dibedakan menjadi lulus, gagal, dan terhambat. Pengujian ulang memakai referensi kasus dan versi perbaikan. Bukti dapat berupa log teredaksi, tangkapan layar, hasil perbandingan manifest, atau rekaman demo dengan izin peserta. Mock dan data nyata diberi penanda berbeda agar pembaca dapat menilai cakupan pembuktian.

<a id="lampiran-d-rencana-dokumentasi-data-dan-artefak"></a>
## Lampiran D. Rencana Dokumentasi Data dan Artefak

Manifest baseline akan memuat ID video, label, hash, path sumber, metadata teknis, pemeraga/sesi samaran, status kelayakan, alasan pengecualian, dan subset evaluasi. Manifest model mencakup versi, class index, label ID, skema fitur, preprocessing, parameter keputusan, konfigurasi pelatihan, serta identitas dataset.

Manifest kandidat/ekspor akan memuat ID kandidat, label usulan dan final yang relevan, persetujuan, sumber peristiwa opsional, pemeraga/sesi samaran, metadata video, hash, status review, serta waktu keputusan. Ekspor tidak menyertakan email atau kredensial pengguna. Nilai metadata yang belum diketahui dinyatakan secara eksplisit dan tidak direka.

Setiap kandidat yang diperiksa menggunakan rubrik: (1) satu gerakan lengkap; (2) label sesuai; (3) bagian tubuh relevan terlihat; (4) gangguan tidak menghalangi penilaian; dan (5) konteks/variasi cukup jelas. Kandidat yang belum dapat dipastikan tidak disetujui secara otomatis. Catatan kurator menjelaskan kekurangan dan tindakan yang dapat dilakukan kontributor.

Setiap versi data dan model akan disertai ringkasan penggunaan yang diperbolehkan, batas representasi pemeraga/label, protokol pembagian data, dan perubahan dari versi sebelumnya. Dokumen tersebut merupakan rencana luaran yang akan dilengkapi berdasarkan pelaksanaan.
