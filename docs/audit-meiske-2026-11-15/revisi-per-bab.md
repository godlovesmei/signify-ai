# Revisi per bab laporan Meiske

Naskah asli dipertahankan. Semua lokasi asli merujuk file LaporanProyekAkhir_Meiske_3312401001.md pada snapshot audit. Perubahan administratif daftar isi/tabel mengikuti struktur akhir.

## R01 Administratif

Lokasi naskah asli: baris 3.

**Bagian asli**

````markdown
Proposal Proyek Akhir
````

**Revisi**

Draf Laporan Proyek Akhir setelah Audit

**Alasan:** Bab I–III menjadi perancangan; Bab IV hasil terverifikasi dan placeholder; Bab V kesimpulan yang dibatasi bukti.

## R02 Bab I §1.1

Lokasi naskah asli: baris 121.

**Bagian asli**

````markdown
Tim telah memiliki dataset mandiri berisi 40 label kosakata dengan 50 video per label, sehingga inventaris awal mencakup 2.000 video. Sebagian label merupakan ungkapan, seperti “Apa Kabar” dan “Terima Kasih”, yang diperlakukan sebagai satu kelas. Ketersediaan tersebut menjadi dasar pengembangan pengenalan kata dinamis. Akan tetapi, jumlah berkas belum membuktikan keterwakilan pemeraga, independensi sampel, ketepatan label, maupun kualitas setiap rekaman. Pemeriksaan metadata dan penyusunan protokol evaluasi tetap diperlukan. Inventaris tersebut juga merupakan data awal internal proyek, bukan dataset yang diklaim berasal dari publikasi ilmiah.
````

**Revisi**

Inventaris workspace pada 15 November 2026 mengonfirmasi 40 direktori label, masing-masing 50 video MP4, sehingga tersedia 2.000 berkas dengan 2.000 hash SHA-256 berbeda. Pembacaan OpenCV berhasil memperoleh seluruh 142.023 frame sesuai jumlah sampel video pada header MP4. Dimensi hasil decode seluruh video ialah 400×300 piksel; durasi container yang terbaca dari header berkisar 1,493333–3,84 detik. Bukti tersimpan dalam [inventaris dataset](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [jumlah per kelas](docs/audit-meiske-2026-11-15/class_counts.csv), dan [hasil pembacaan frame](docs/audit-meiske-2026-11-15/decode_summary.json). Pemeriksaan ini merupakan audit teknis berkas, belum membuktikan kebenaran label BISINDO, asal rekaman, izin penggunaan, jumlah pemeraga, atau independensi video. Istilah dataset mandiri tetap memerlukan konfirmasi asal dan proses pengumpulan dari pemilik data.

Sebagian label merupakan ungkapan, misalnya “Apa Kabar” dan “Terima Kasih”, yang diperlakukan sebagai satu kelas. Modul temporal 40 kelas belum ditemukan pada inventaris kode audit; fondasi alfabet dan sebagian modul kontribusi sudah tersedia. Pengembangan yang belum dimulai pada ruang lingkup penulis ialah pipeline pengenal temporal dan integrasinya, bukan keseluruhan aplikasi Signify AI.

**Alasan:** Mengonfirmasi jumlah dengan pemeriksaan nyata, membatasi klaim dataset mandiri, dan memperjelas status pengembangan.

## R03 Bab I §1.4

Lokasi naskah asli: baris 150.

**Bagian asli**

````markdown
3. Input berasal dari kamera web dengan awal–akhir percobaan eksplisit. Durasi awal 3–5 detik akan diperiksa terhadap karakteristik dataset agar gerakan tidak dipotong secara tidak tepat.
````

**Revisi**

3. Input pengenalan berasal dari kamera web dengan awal–akhir percobaan eksplisit dan satu hasil final sesudah gerakan selesai. Durasi baseline tidak dipaksa mengikuti policy recorder kontribusi 3–7 detik. Rancangan capture pengenalan dibatasi maksimum tujuh detik, dengan penghentian lebih awal setelah gerakan lengkap; kelayakan durasi dan kualitas diputuskan melalui pilot, bukan dengan menolak semua video di bawah tiga detik.

**Alasan:** Sebanyak 1.848 baseline memiliki durasi container di bawah tiga detik; policy kontribusi bukan policy impor baseline.

## R04 Bab II §2.2.3

Lokasi naskah asli: baris 233.

**Bagian asli**

````markdown
Rancangan model menggunakan LSTM ringan dan lapisan klasifikasi 40 kelas. Konfigurasi jumlah unit, regularisasi, dan pelatihan akan ditentukan melalui validasi. Tidak diperlukan usulan algoritma baru atau perbandingan banyak arsitektur untuk memenuhi tujuan pengembangan aplikasi.
````

**Revisi**

LSTM ringan menjadi kandidat utama untuk klasifikasi 40 kelas. GRU digunakan sebagai pembanding minimum dengan fitur, split, anggaran pencarian konfigurasi, dan perangkat evaluasi yang sama. Mean pooling landmark diikuti MLP menjadi kontrol yang mengabaikan urutan waktu untuk memeriksa manfaat representasi temporal. Perbandingan unit berulang pada penelitian Chung et al. tidak menentukan pemenang pada BISINDO lokal. Istilah terbaik hanya boleh digunakan dengan batas “di antara konfigurasi yang diuji” setelah hasil tersedia. [Chung et al. (2014)](https://arxiv.org/abs/1412.3555).

1D-CNN/TCN dapat menjadi pembanding tambahan bila baseline tidak memenuhi kebutuhan latensi atau pola kesalahan menunjukkan kebutuhan receptive field berbeda. Transformer tidak menjadi eksperimen wajib pada tahap awal karena manfaat tambahan pada data lokal belum terbukti dan menambah biaya pencarian konfigurasi. Keputusan prioritas ini merupakan pertimbangan rekayasa untuk inventaris 2.000 video dengan keragaman pemeraga yang belum diketahui. Hasil TCN pada tugas lain tidak dipindahkan menjadi klaim akurasi proyek. [Bai et al. (2018)](https://arxiv.org/abs/1803.01271).

**Alasan:** Memberikan pembanding yang terjangkau dan dasar pemilihan model tanpa klaim keunggulan yang belum diuji.

## R05 Bab II §2.2.2

Lokasi naskah asli: baris 226.

**Bagian asli**

````markdown
Sekuens direpresentasikan sebagai matriks X ∈ R^(T×D), dengan T sebagai jumlah langkah waktu dan D sebagai jumlah fitur. Urutan waktu dipertahankan karena perubahan posisi merupakan bagian dari masukan pengenal kata. Mask validitas membedakan koordinat yang hilang dari nilai koordinat nol. Normalisasi dirancang konsisten antara pelatihan dan inferensi.
````

**Revisi**

Sekuens direpresentasikan sebagai X ∈ R^(T×D). Jumlah langkah T mengikuti durasi nyata setelah sampling timestamp. Mask observasi landmark membedakan koordinat hilang dari koordinat nol, sedangkan panjang sekuens dan mask padding membedakan langkah nyata dari tambahan untuk batching. Keduanya memiliki fungsi berbeda. Normalisasi dan urutan fitur harus identik pada training dan inferensi.

**Alasan:** Mask titik tidak otomatis menyelesaikan masalah padding atau frame hilang.

## R06 Bab II §2.2.4

Lokasi naskah asli: baris 240.

**Bagian asli**

````markdown
Dalam rancangan ini, confidence digunakan bersama margin dua skor tertinggi dan kualitas input untuk menentukan penerimaan hasil. Ambang ditetapkan memakai validation set. UI menyebutnya “keyakinan model”, sedangkan akurasi diperoleh dari evaluasi berlabel. Tombol pelaporan hasil tidak sesuai tetap tersedia karena penolakan berbasis ambang tidak menjamin semua isyarat di luar kosakata terdeteksi.
````

**Revisi**

Dalam rancangan ini, skor softmax maksimum, margin dua kelas tertinggi, serta kualitas input digunakan sebagai baseline keputusan penerimaan. Threshold dipilih pada data pengembangan yang mencakup contoh negatif. Pendekatan skor softmax merupakan baseline deteksi, bukan jaminan deteksi semua kosakata di luar model. Temperature scaling, bila dipakai, mengkalibrasi confidence pada data berlabel terpisah; kalibrasi tidak dengan sendirinya menjadi detektor isyarat asing atau gerakan tidak lengkap. UI memakai istilah keyakinan model dan menyediakan pelaporan manual. [Hendrycks dan Gimpel (2017)](https://arxiv.org/abs/1610.02136), [Guo et al. (2017)](https://proceedings.mlr.press/v70/guo17a.html).

**Alasan:** Memisahkan kalibrasi, klasifikasi selektif, deteksi kosakata asing, dan kualitas input.

## R07 Bab III §3.1.1

Lokasi naskah asli: baris 290.

**Bagian asli**

````markdown
| Dataset baseline mandiri | Inventaris internal: 40 label, masing-masing 50 video; total 2.000 video | Audit isi dan metadata; penyusunan manifest; training, validation, dan test sesuai kelompok sumber |
````

**Revisi**

| Dataset baseline lokal; asal pengumpulan perlu dikonfirmasi | Inventaris terverifikasi 15 November 2026: 40 label × 50 MP4; pembacaan frame OpenCV berhasil pada seluruh berkas | Audit semantik, sumber/izin, identitas pemeraga/sesi/induk, manifest dan split kelompok sebelum training |

**Alasan:** Mengganti inventaris yang semula hanya dilaporkan internal dengan bukti berkas; sumber tetap belum diketahui.

## R08 Bab III §3.1.2

Lokasi naskah asli: baris 312.

**Bagian asli**

````markdown
| Pengumpulan data baru | Belum terdapat alur kandidat video terkurasi | Recorder terpandu, validasi, koleksi pengguna, review, dan ekspor |
````

**Revisi**

| Pengumpulan data baru | Pada snapshot audit telah ada recorder, upload, validasi, koleksi, playback, dan review; endpoint ekspor ZIP belum ditemukan | Gunakan fondasi kontribusi yang tersedia; lengkapi kontrak sumber event dan ekspor pada tanggung jawab bersama/Bunga |

**Alasan:** Menyelaraskan perancangan dengan snapshot kode November tanpa mengklaim kontribusi individu penulis atas kode existing.

## R09 Bab III §3.2.1

Lokasi naskah asli: baris 324.

**Bagian asli**

````markdown
<a id="321-audit-dan-pembagian-dataset-baseline"></a>
### 3.2.1. Audit dan Pembagian Dataset Baseline

Audit akan memeriksa keterbacaan video, ukuran, durasi, resolusi, FPS, label, hash, pemeraga, dan sesi rekam. Manifest mencatat identitas sumber serta alasan apabila suatu video tidak digunakan. Duplikasi identik dideteksi melalui hash; kemiripan isi dan turunan rekaman memerlukan pemeriksaan tambahan karena hash tidak menunjukkan seluruh duplikasi visual.

Pembagian awal direncanakan mendekati 70% training, 15% validation, dan 15% test. Pembagian diprioritaskan per pemeraga; jika tidak memungkinkan, dilakukan per sesi/kelompok sumber dengan batas klaim yang jelas. Semua turunan satu video ditempatkan pada subset yang sama. Proporsi aktual dan keterwakilan seluruh 40 kelas akan dilaporkan. Jika hanya terdapat satu pemeraga, evaluasi tidak disebut sebagai pengujian independen antar-pemeraga.

Training digunakan untuk optimasi model; validation untuk pemilihan konfigurasi dan threshold; test disisihkan sampai konfigurasi dibekukan. Dataset kontribusi yang kemudian diperoleh tidak dimasukkan diam-diam ke test awal. Setiap perubahan versi data memerlukan manifest dan identitas evaluasi baru.
````

**Revisi**

<a id="321-audit-dan-pembagian-dataset-baseline"></a>
### 3.2.1. Audit dan Pembagian Dataset Baseline

Unit sampel ialah satu gerakan lengkap pada satu video sumber, bukan frame. Manifest awal hasil audit berisi path, label direktori, ukuran, hash, metadata header, dan hasil pembacaan frame. Jumlah per kelas tersedia pada [class_counts.csv](docs/audit-meiske-2026-11-15/class_counts.csv); kolom train/validation/test masih UNASSIGNED dan pemeraga masih UNKNOWN. Angka 50 per kelas menyatakan inventaris awal, bukan jumlah yang telah lolos penilaian semantik.

Sebelum training, manifest dilengkapi `video_id`, `canonical_label_id`, `signer_id`, `session_id`, `source_recording_id`, asal/prosedur pengumpulan, izin/consent, versi label, penilai, kelengkapan gerakan, status kelayakan, dan alasan pengecualian. Pemilik data mengonfirmasi apakah 50 berkas merupakan pengulangan independen atau potongan/turunan rekaman. Pemeriksa yang kompeten dalam BISINDO meninjau label dan variasi yang digunakan; konflik label diselesaikan serta dicatat. Setiap kelas memiliki rekap mentah, lolos, dikeluarkan, pemeraga, dan jumlah aktual per subset.

Proporsi sasaran ialah sekitar 70% training, 15% validation, dan 15% test. Ini sasaran distribusi, bukan pembagian 35/7,5/7,5 video per kelas. Kelompok dibangun sebagai komponen keterkaitan pemeraga, rekaman induk, dan duplikasi: semua klip, augmentasi, atau salinan dari pemeraga/induk yang sama tidak boleh melintasi subset pada protokol antar-pemeraga. Hash identik hanya mendeteksi duplikasi byte; kemiripan visual, hasil crop, transcode, dan pengulangan sumber diperiksa terpisah. Penggunaan group split tidak otomatis menjamin stratifikasi kelas maupun proporsi sampel. [Dokumentasi GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html).

Manifest split berversi menyimpan seed, daftar ID, alasan pengelompokan, checksum, dan jumlah per kelas/pemeraga. Pemeriksaan otomatis menegaskan irisan grup, rekaman induk, serta hash antarsubset kosong dan seluruh 40 kelas hadir pada setiap subset. Split dilakukan sebelum membuat window atau augmentasi; semua turunannya mewarisi subset induk. Statistik standardisasi yang dipelajari dihitung dari training saja. Proporsi boleh menyimpang untuk menjaga independensi; jumlah aktual wajib dilaporkan.

Training luar digunakan untuk optimasi. Pemilihan konfigurasi dan early stopping memakai holdout kelompok internal di dalam training; validation luar disimpan untuk kebijakan penolakan. Jika kalibrasi confidence diaktifkan, validation dibagi lagi menurut kelompok menjadi bagian kalibrasi dan pemilihan threshold atau memakai prosedur out-of-fold yang ditetapkan sebelum eksperimen. Test tetap terkunci sampai seluruh keputusan dibekukan.

Apabila identitas pemeraga tidak dapat dipulihkan, hasil tidak boleh disebut signer-independent. Bila hanya satu pemeraga tersedia, gunakan pemisahan sesi/induk sebagai evaluasi pada pemeraga yang tersedia dan kumpulkan pemeraga baru untuk klaim generalisasi. Bila semua kelas tidak dapat terwakili dengan pemisahan yang sah, pengumpulan tambahan menjadi prasyarat; jangan memecah grup hanya untuk memaksakan rasio.

**Alasan:** Menjawab validitas sumber, jumlah aktual per kelas, independensi signer/video, dan pemisahan pemilihan model dari test.

## R10 Bab III §3.2.2

Lokasi naskah asli: baris 333.

**Bagian asli**

````markdown
<a id="322-ekstraksi-serta-normalisasi-fitur-temporal"></a>
### 3.2.2. Ekstraksi serta Normalisasi Fitur Temporal

Rancangan awal menggunakan 21 titik pada masing-masing tangan dan tujuh titik tubuh bagian atas, yaitu hidung, kedua bahu, kedua siku, dan kedua pergelangan. Setiap titik diwakili koordinat x, y, dan mask validitas, sehingga terdapat 49 titik atau 147 nilai per frame. Jumlah serta susunan tersebut merupakan konfigurasi usulan proyek yang akan dikaji melalui uji pendahuluan.

Koordinat mempertahankan posisi relatif tangan terhadap tubuh. Normalisasi memperhitungkan rasio aspek citra, pusat bahu, dan skala bahu yang stabil dalam satu percobaan. Slot tangan kiri/kanan mengikuti identitas anatomis yang konsisten, bukan urutan keluaran detektor. Efek mirror pada preview tidak mengubah orientasi data tanpa transformasi yang sama pada training. Tangan yang hilang diberi mask; sistem tidak otomatis menolak isyarat yang memang menggunakan satu tangan.

Target awal sampling adalah 15 frame per detik dan representasi akhir 64 langkah waktu. Resampling menggunakan timestamp dengan mempertahankan urutan. Interpolasi hanya dilakukan pada interval observasi yang masih memadai; celah panjang ditandai sebagai input tidak layak. Video sumber tetap disimpan terpisah dari fitur hasil transformasi. Konfigurasi preprocessing, versi ekstraktor, dan urutan fitur dicatat bersama model.

Sebelum kontrak dibekukan, kelayakan fitur 2D akan diperiksa untuk label yang mengandalkan kedalaman, hubungan antartangan, atau ekspresi wajah. Jika diperlukan revisi, perubahan harus diterapkan konsisten pada training dan inferensi serta dievaluasi pada semua label. Tidak ada label sulit yang dikeluarkan tanpa pelaporan.
````

**Revisi**

<a id="322-ekstraksi-serta-normalisasi-fitur-temporal"></a>
### 3.2.2. Ekstraksi serta Normalisasi Fitur Temporal

Rancangan pertama memakai 21 landmark setiap tangan dan tujuh titik tubuh: hidung, bahu kiri/kanan, siku kiri/kanan, serta pergelangan kiri/kanan. Masing-masing titik memiliki x, y, dan mask observasi sehingga D=147. Ini skema usulan; kode ekstraktor dan bobot temporal belum tersedia pada snapshot audit. Model MediaPipe, runtime, urutan titik, threshold deteksi/tracking, dan aturan handedness dipin serta diberi checksum. MediaPipe menyediakan landmark dan handedness; pengenalan kosakata tetap menjadi tugas model temporal. [Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Python), [Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Python).

Ekstraksi offline dan kamera memakai aset serta konfigurasi yang sama. Jalur batch lokal di browser/headless diutamakan untuk mengurangi perbedaan runtime; bila Python digunakan untuk training, kesetaraan terhadap keluaran ekstraktor web harus diuji pada fixture video yang sama. State tracker direset pada setiap video/percobaan. Citra input mempertahankan rasio aspek; preview mirror tidak mengubah piksel masukan. Slot kiri/kanan memakai identitas anatomis dengan uji pada tangan bersilang, kehilangan deteksi, dan mirror. Rekaman kontribusi yang secara fisik di-mirror memerlukan metadata orientasi sebelum dipakai sebagai data training.

Koordinat ternormalisasi citra dikonversi ke piksel dengan u=(xW,yH), menggunakan dimensi frame asli W,H. Pusat c ialah median titik tengah kedua bahu pada frame dengan bahu valid; skala s ialah median jarak antara kedua bahu pada frame tersebut. Untuk setiap titik, p=(u−c)/max(s,ε), dengan ε hanya pelindung numerik yang berversi. Apabila jumlah bahu valid atau skalanya tidak memadai, input dinyatakan tidak layak. Pusat/skala tetap sepanjang satu klip agar lintasan tangan terhadap tubuh tidak dihapus oleh pemusatan per tangan/per frame. Statistik lintas sampel, jika ditambahkan, hanya dipelajari dari training.

Sampling usulan ialah grid timestamp 15 Hz pada durasi nyata, maksimum tujuh detik. Tidak dilakukan pemanjangan semua gerakan menjadi 64 langkah. Jumlah T bervariasi; batch memakai padding hingga T_max=112 dan `lengths`/mask waktu terpisah. LSTM/GRU harus mengabaikan padding, misalnya melalui packed sequence; mask observasi titik saja tidak melakukan hal ini. Konfigurasi resampling tetap 64 langkah dijadikan ablation terbatas untuk menguji apakah pemadatan waktu membantu pada data lokal. [PyTorch 2.12 packed sequence](https://docs.pytorch.org/docs/2.12/generated/torch.nn.utils.rnn.pack_padded_sequence.html).

Frame kamera yang terlewat dan landmark yang gagal dideteksi dicatat terpisah menggunakan timestamp. Interpolasi hanya untuk celah pendek dengan kedua ujung teramati pada identitas titik yang sama; usulan batas awal 200 ms diuji pada pilot. Mask observasi tetap nol pada titik hasil imputasi dan jejak imputasi disimpan. Celah panjang tidak diisi ulang dengan frame terakhir; koordinat hilang diberi nol dan mask nol. Kualitas dihitung dari observasi asli agar interpolasi tidak menyamarkan kegagalan ekstraksi. Tidak ada syarat kedua tangan harus selalu terlihat karena sebagian isyarat menggunakan satu tangan.

Kandidat gate awal untuk pilot: bahu valid pada sedikitnya 80% waktu sampling dan sedikitnya satu tangan teramati pada 70% langkah percobaan, tanpa gap semua tangan lebih dari 200 ms di interval gerak. Angka ini usulan operasional, belum threshold teruji; pengaruhnya pada isyarat sah yang mengandung oklusi wajib diperiksa. Gate kualitas tidak membuktikan gerakan lengkap secara semantik. Pemeriksaan ahli pada seluruh 40 kelas menentukan apakah fitur 2D dan titik wajah yang terbatas mencukupi. Jika kedalaman, bentuk wajah, atau hubungan antartangan diperlukan, revisi representasi diuji konsisten; fitur z dari tangan dan pose tidak digabung seolah memiliki origin/skala global yang sama.

Baseline 400×300 dan video singkat tidak ditolak hanya karena tidak memenuhi policy kontribusi baru. Pembesaran citra tidak dinyatakan memulihkan detail yang hilang. Pilot harus mencatat kegagalan landmark per kelas dan per sumber resolusi; apabila detail tidak mencukupi, pengumpulan ulang lebih tepat daripada mengklaim kualitas meningkat melalui upscale.

**Alasan:** Mendefinisikan kontrak fitur, rumus normalisasi, timestamp, padding, dan penanganan observasi hilang berdasarkan karakteristik baseline yang nyata.

## R11 Bab III §3.2.3

Lokasi naskah asli: baris 347.

**Bagian asli**

````markdown
Recorder menggunakan countdown tiga detik dan target rekaman empat detik dalam rentang 3–5 detik. Pengguna melihat playback, dapat mengulang, dan mengirim hanya setelah menyetujui pemanfaatan data. Format awal yang direncanakan ialah MP4 atau WebM sesuai kemampuan browser dan decoder yang diuji.
````

**Revisi**

Recorder kontribusi yang ada menggunakan countdown tiga detik, preview/playback, rekam ulang, serta persetujuan sebelum upload. Migrasi 12 November 2026 membatasi policy aktif menjadi 3–7 detik. Nilai resolusi, ukuran, MIME, dan versi policy dibaca dari konfigurasi aktif; keberadaan migrasi tidak membuktikan penerapannya pada layanan remote. Aturan impor baseline dan capture pengenalan ditetapkan terpisah dari recorder kontribusi.

**Alasan:** Menyelaraskan durasi dengan migrasi dan memisahkan policy data lama dari kontribusi baru.

## R12 Bab III §3.3.1

Lokasi naskah asli: baris 358.

**Bagian asli**

````markdown
<a id="331-perancangan-model-pengenalan"></a>
### 3.3.1. Perancangan Model Pengenalan

Model menerima tensor `[batch, 64, 147]` sesuai skema awal. LSTM mengolah sekuens dan lapisan klasifikasi menghasilkan 40 skor kelas. Usulan konfigurasi percobaan meliputi satu lapisan LSTM dengan 64 atau 128 unit, regularisasi pada keluaran, serta optimasi *cross-entropy*. Pengujian konfigurasi dibatasi pada pilihan yang realistis untuk perangkat target. Jumlah epoch, learning rate, batch size, dan mekanisme penghentian dini ditetapkan berdasarkan pilot dan dicatat pada setiap eksperimen.

Checkpoint terpilih ditentukan berdasarkan validation set, dengan mempertimbangkan macro-F1 dan biaya inferensi. Artefak mencakup bobot, urutan kelas, versi preprocessing, seed, identitas split, threshold, dan laporan metrik. Pemanggilan model untuk inferensi menggunakan mode evaluasi. Penerapan pertama tetap mencakup 40 label baseline.

Penggunaan LSTM di sini merupakan penerapan metode yang tersedia. Perbaikan produk akan dibuktikan melalui kemampuan memproses gerakan kata dalam aplikasi dan menyediakan tindak lanjut yang berfungsi, bukan melalui klaim kebaruan arsitektur.
````

**Revisi**

<a id="331-perancangan-model-pengenalan"></a>
### 3.3.1. Perancangan Model Pengenalan

Kandidat utama menerima `[batch,T,147]` beserta panjang sekuens, dengan T≤112. Satu lapisan LSTM diikuti Dropout eksplisit pada hidden state final dan linear 40 kelas menjadi konfigurasi awal. GRU menggunakan pipeline, head, dan anggaran pencarian yang sebanding. Karena hanya satu lapisan berulang, regularisasi tidak diasumsikan aktif hanya dengan mengisi argumen dropout internal LSTM. Kontrol mean pooling bertopeng + MLP menggunakan fitur yang sama tanpa urutan waktu.

**Tabel 3.8. Rancangan parameter eksperimen awal**

| Parameter | Rancangan awal dan alasan |
|---|---|
| Hidden units | 64 dan 128 per arsitektur; kapasitas ringan yang masih perlu diuji |
| Learning rate | 0,001 dan 0,0003; anggaran pencarian sama untuk LSTM/GRU |
| Optimizer/loss | AdamW, weight decay 0,0001, cross-entropy; bobot kelas hanya bila ketimpangan setelah audit memerlukannya, dihitung dari training |
| Batch/epoch | Batch 16, maksimum 100 epoch; early stopping patience 10 menurut macro-F1 pada holdout kelompok internal training |
| Regularisasi | Dropout head 0,3 dan gradient clipping norm 1,0 sebagai titik awal |
| Seed | Pencarian awal seed 17; konfigurasi terpilih setiap arsitektur diulang pada seed 17, 42, 73 |
| Augmentasi | Hanya training dan transformasi yang mempertahankan makna; mirror tidak digunakan sebagai augmentasi otomatis tanpa validasi BISINDO |
| Pemilihan | Macro-F1 validasi internal, jumlah parameter, dan latensi pada perangkat target; test tidak dipakai untuk memilih |

Delapan konfigurasi awal berasal dari dua arsitektur × dua hidden size × dua learning rate. Setelah konfigurasi dipilih, pengulangan tiga seed menunjukkan variasi optimasi, bukan tiga dataset independen. Urutan konfigurasi, budget, kriteria berhenti, seed rilis, dan identitas split disimpan sebelum test. Bila memakai seluruh training luar untuk fit akhir, jumlah epoch ditetapkan dari eksperimen internal sebelumnya; validation luar tetap untuk kebijakan penolakan. Mean pooling + MLP memakai pemisahan dan seed yang sama.

Ablation preprocessing dibatasi pada durasi asli dengan padding versus resampling 64 langkah; eksperimen tambahan dipicu oleh kesalahan kelas atau kegagalan ekstraksi, bukan pencarian tanpa batas. Pelatihan baru dibuka setelah seluruh 40 label terwakili dalam split yang sah. Semua metrik saat ini: [HASIL EKSPERIMEN: akan diisi]. Cara memperoleh: jalankan training/evaluasi berkonfigurasi tetap, simpan log per epoch, prediksi per sampel, confusion matrix, macro-F1, jumlah parameter, serta waktu inferensi.

Model rilis dipilih dari kandidat yang memenuhi batas layanan pada perangkat target. Bila perbedaan macro-F1 ≤0,01, preferensi pada model dengan biaya inferensi lebih rendah hanya digunakan setelah biaya tersebut diukur. Aturan ini dibekukan sebelum evaluasi akhir. Keputusan LSTM/GRU tetap belum memiliki pemenang empiris. Artefak rilis mencakup checkpoint, label map 40 kelas, skema/versi preprocessing, hash aset ekstraktor, seed, manifest split, threshold, serta versi dependensi; inferensi memakai mode evaluasi dan tanpa gradien.

**Alasan:** Menjabarkan strategi pelatihan, alasan parameter, baseline pembanding, dan prosedur pemilihan yang tidak memakai test.

## R13 Bab III §3.3.2

Lokasi naskah asli: baris 367.

**Bagian asli**

````markdown
<a id="332-keputusan-hasil-dan-penanganan-ketidakpastian"></a>
### 3.3.2. Keputusan Hasil dan Penanganan Ketidakpastian

Untuk input yang memadai, hasil akhir diterima apabila skor tertinggi p1 memenuhi ambang τ dan selisih terhadap skor kedua p2 memenuhi margin δ. Bentuk aturan usulan ialah:

`diterima = kualitas_memadai AND sekuens_selesai AND (p1 ≥ τ) AND (p1 − p2 ≥ δ)`.

Nilai τ dan δ akan dipilih pada validation set. Angka contoh τ=0,80 dan δ=0,15 hanya titik awal, bukan hasil kalibrasi. Keputusan dibedakan menjadi `RECOGNIZED`, `UNRECOGNIZED`, dan `INVALID_INPUT`; gangguan jaringan atau model menggunakan error layanan tersendiri. Istilah `UNRECOGNIZED` berarti belum dapat dikenali secara memadai, bukan kepastian bahwa kata berada di luar baseline.

Pengguna dapat memilih “hasil tidak sesuai” atau “kata belum tersedia” meskipun confidence tinggi. Hubungan antara confidence dan kebenaran perlu diperiksa secara empiris, sesuai persoalan kalibrasi yang dibahas Guo et al. (2017). [Guo et al. (2017)](https://proceedings.mlr.press/v70/guo17a.html).
````

**Revisi**

<a id="332-keputusan-hasil-dan-penanganan-ketidakpastian"></a>
### 3.3.2. Keputusan Hasil dan Penanganan Ketidakpastian

Urutan keputusan ialah validasi kontrak, pemeriksaan kualitas, kesiapan layanan, lalu klasifikasi sekuens lengkap. Input yang gagal kualitas menghasilkan INVALID_INPUT. Layanan gagal menghasilkan error operasional tersendiri, bukan UNRECOGNIZED. Untuk input layak, `RECOGNIZED = final AND p1≥τ AND (p1−p2)≥δ`; selain itu UNRECOGNIZED. Status tersebut berarti belum dapat dikenali memadai, bukan pembuktian bahwa isyarat berada di luar 40 kelas.

Kandidat threshold awal untuk validasi: τ dalam {0,50;0,60;0,70;0,80;0,90;0,95;0,98;0,99}, δ dalam {0;0,05;0,10;0,15;0,20;0,30}. Nilai akhir τ dan δ: [HASIL EKSPERIMEN: akan diisi]. Cara memperoleh: hitung keputusan pada validation baseline dan negatif terpisah, pilih pasangan yang memaksimalkan baseline diterima-benar dengan syarat FAR luar kosakata ≤10%, penolakan gerakan tidak lengkap ≥90%, FRR baseline valid ≤15%, dan precision hasil diterima ≥90%. Syarat ini merupakan target operasional usulan, bukan hasil atau standar universal.

Jika tidak ada pasangan yang memenuhi syarat, laporkan ketidaklayakan baseline penolakan. Perbaiki data dan/atau uji head penolakan/kelengkapan dengan negatif training yang terpisah; jangan menyesuaikan threshold pada test. Satu kelas tambahan bernama unknown tidak dianggap mewakili seluruh isyarat asing. Gerakan terpotong yang berkualitas visual baik dapat tetap menghasilkan skor tinggi; keberhasilan deteksinya harus dibuktikan pada skenario khusus.

UI menyediakan feedback kualitas dan progres selama capture, kemudian satu keputusan final. Prediksi kelas dari prefiks gerakan tidak dirilis pada tahap awal karena model dilatih pada gerakan lengkap. Jika prediksi prefiks kemudian diperlukan, model dan evaluasi prefix harus dirancang tersendiri. Pengguna dapat melaporkan hasil tidak sesuai pada semua tingkat confidence. Gangguan layanan tidak otomatis mendorong kontribusi video seolah menjadi masalah kosakata.

**Alasan:** Membuat threshold dapat dipilih secara empiris serta memisahkan empat jenis keadaan dan risiko prefiks.

## R14 Bab III §3.4.1

Lokasi naskah asli: baris 414.

**Bagian asli**

````markdown
Satu percobaan kamera memiliki batas awal–akhir eksplisit. Prediksi sementara dapat diminta secara berkala, tetapi hanya hasil final yang disimpan. Maksimum satu request aktif per percobaan mencegah antrean berlebih. Respons disertai identitas percobaan dan nomor urut agar respons lama tidak menimpa tampilan terbaru.
````

**Revisi**

Satu percobaan memiliki batas awal–akhir eksplisit. Tahap awal hanya mengirim satu sekuens final; preview landmark dan kualitas diperbarui selama capture. Maksimum satu request aktif, timeout, pembatalan, dan nomor generasi percobaan membatasi pekerjaan tertunda. Hasil dari generasi lama diabaikan sebelum pembaruan UI atau penyimpanan event. Layanan temporal ditempatkan pada entrypoint tersendiri agar tidak memicu startup YOLO pada main.py lama; integrasi deployment dan batas konkurensi harus diukur.

**Alasan:** Menghindari ketidakcocokan prefiks, commit terlambat, dan ketergantungan startup YOLO yang ada.

## R15 Bab III §3.4.2

Lokasi naskah asli: baris 428.

**Bagian asli**

````markdown
| KF-05 | Pengguna merekam 3–5 detik dengan panduan, melihat preview, mengulang, dan mengirim | Bunga |
````

**Revisi**

| KF-05 | Pengguna merekam kontribusi sesuai policy aktif 3–7 detik, melihat preview, mengulang, dan mengirim | Bunga |

**Alasan:** Menyelaraskan kebutuhan recorder dengan migrasi terbaru.

## R16 Bab III §3.4.3

Lokasi naskah asli: baris 444.

**Bagian asli**

````markdown
Kurator menggunakan hak `admin` untuk memeriksa kandidat dan mengekspor dataset; role ditetapkan oleh pengelola tepercaya.
````

**Revisi**

Pada skema terbaru kurator menggunakan `profiles.role='curator'`, yang ditetapkan operator tepercaya. Hak admin aplikasi tidak otomatis memberi hak kurasi. Penugasan ini merupakan otorisasi aplikasi, bukan bukti kompetensi BISINDO; kompetensi pemeriksa ditetapkan dalam protokol penelitian. Endpoint ekspor masih perlu dikembangkan.

**Alasan:** Migrasi curator_profile_role mengganti model izin lama; otorisasi berbeda dari validitas penilaian bahasa.

## R17 Bab III §3.4.5

Lokasi naskah asli: baris 518.

**Bagian asli**

````markdown
Kontrak temporal mengirim landmark mentah `[N,49,2]`, mask `[N,49]`, timestamp naik ketat, ukuran frame, serta identitas skema/model. Backend melakukan normalisasi dan resampling sesuai kontrak training. Rancangan awal membatasi 150 frame dan body 512 KiB; final yang diulang menggunakan identitas percobaan yang sama sehingga tidak menambah event baru.
````

**Revisi**

Kontrak temporal usulan mengirim landmark mentah `[N,49,2]`, mask observasi `[N,49]`, timestamp relatif naik ketat, ukuran frame asli, orientasi, extractor/feature/model version, attempt_id, dan penanda final. Rancangan awal membatasi N≤150 dan body 512 KiB, lalu backend melakukan normalisasi serta sampling 15 Hz hingga T≤112. Nilai nonfinite, dimensi salah, timestamp mundur, versi tidak cocok, dan payload melebihi batas ditolak sebelum model. Idempotensi menggunakan UNIQUE(user_id,attempt_id), hash payload, dan konflik 409 bila ID sama berisi input berbeda. Retry identik menghasilkan event yang sama. Server mengambil user_id dari JWT, bukan body.

**Alasan:** Membuat dimensi mentah berbeda jelas dari tensor model dan mengikat idempotensi pada identitas pengguna/payload.

## R18 Bab III §3.4.5 tabel API

Lokasi naskah asli: baris 506.

**Bagian asli**

````markdown
| Layanan | Endpoint usulan | Masukan/keluaran pokok |
|---|---|---|
| Konfigurasi kata | `GET /api/v1/words/config` | Label model aktif, versi fitur/model, parameter, dan readiness |
| Prediksi temporal | `POST /api/v1/words/predict` | Identitas percobaan, timestamp, landmark, mask, penanda final → keputusan, label opsional, confidence, timing, event |
| Riwayat kata | `GET /api/v1/words/events` | Pagination → hasil final milik pengguna |
| Kontribusi | `POST /api/v1/contributions` | Multipart video, label, consent, konteks opsional → kandidat `PENDING` |
| Koleksi/detail | `GET /api/v1/contributions` dan `GET /api/v1/contributions/{id}` | Metadata milik pengguna dan akses playback sementara bagi pihak berhak |
| Penghapusan | `DELETE /api/v1/contributions/{id}` dan `POST /api/v1/contributions/bulk-delete` | ID milik pengguna → status penghapusan/cleanup |
| Antrean kurasi | `GET /api/v1/curation/candidates` | Filter status/label → kandidat yang dapat ditinjau kurator |
| Keputusan kurasi | `PATCH /api/v1/curation/candidates/{id}/review` | Keputusan, label final, catatan, versi yang diharapkan → status baru |
| Ekspor | `POST /api/v1/dataset-exports` dan `GET /api/v1/dataset-exports/{id}` | Daftar kandidat approved → identitas/status ekspor, manifest, dan unduhan privat |
````

**Revisi**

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

**Alasan:** Membedakan endpoint yang benar-benar tersedia dari rancangan, termasuk nama route review dan playback aktual.

## R19 Bab III §3.4.5

Lokasi naskah asli: baris 520.

**Bagian asli**

````markdown
Kontrak kontribusi menggunakan idempotency key untuk mencegah upload ganda akibat retry.
````

**Revisi**

Kontrak kontribusi existing menggunakan `recognition_event_id`, sedangkan istilah `source_event_id` pada rancangan harus dipetakan secara eksplisit ke field tersebut. Pada snapshot audit schema menerima UUID opsional tetapi belum memeriksa keberadaan/kepemilikan event temporal; recorder saat ini hanya mengirim label dan consent. Integrasi harus memverifikasi event milik pengguna di server, menyelaraskan versi model/alasan pada kontrak, dan menambah relasi setelah tabel event tersedia. Kontribusi mandiri tetap memakai nilai NULL. Kontrak kontribusi menggunakan idempotency key untuk mencegah upload ganda akibat retry.

**Alasan:** Menutup celah antara narasi sumber event, field API yang sudah ada, dan integrasi yang belum dibuat.

## R20 Bab III §3.4.6

Lokasi naskah asli: baris 530.

**Bagian asli**

````markdown
| `vocabulary_labels` | ID, nama kanonis, normalized key, penanda baseline | Digunakan model map dan kandidat; label baru tidak otomatis masuk model aktif |
````

**Revisi**

| `dataset_labels` existing dan label map model | ID, nama kanonis, normalized key, penanda baseline | Katalog existing digunakan ulang melalui pemetaan 40 class index; tidak membuat katalog vocabulary_labels duplikat tanpa kebutuhan yang terbukti |

**Alasan:** Skema aktual menggunakan dataset_labels; identitas katalog perlu dipetakan, bukan disamakan dengan class index.

## R21 Bab III §3.4.6

Lokasi naskah asli: baris 533.

**Bagian asli**

````markdown
| `dataset_candidates` | Pemilik, label usulan/final, objek, hash, metadata, consent, pemeraga/sesi samaran, status, reviewer/catatan, version, deleted_at | Merujuk event secara opsional; perubahan review dibatasi pada status `PENDING` |
````

**Revisi**

| `dataset_contributions` existing | Pemilik, label, objek, hash, metadata, consent, signer_pseudonym, recording_session_id, status, revision, deleted_at | recognition_event_id opsional; migrasi existing menyediakan audit review. Workflow review ulang harus mengikuti RPC/revisi aktual, bukan diasumsikan hanya PENDING |

**Alasan:** Menyelaraskan nama entitas/field dan aturan review dengan skema yang sudah diimplementasikan.

## R22 Bab III §3.5–3.6

Lokasi naskah asli: baris 550.

**Bagian asli**

````markdown
<a id="35-evaluasi-hasil"></a>
## 3.5. Evaluasi Hasil

Evaluasi sistem bersama mencakup fungsi aplikasi, mutu model, integritas dataset, dan pengalaman pengguna. Keempat aspek dipisahkan agar kelulusan sebuah jenis pengujian tidak menggantikan pembuktian aspek lain.

<a id="tabel-3-7"></a>
**Tabel 3.7. Kerangka evaluasi sistem bersama**

| Aspek | Metode dan objek | Bukti yang disiapkan |
|---|---|---|
| Kualitas model | Test set berlabel, seluruh 40 kelas, dan set negatif terpisah | Accuracy, macro-F1, confusion matrix, coverage, false acceptance/rejection |
| Fungsi pengenalan | Uji state, API, lifecycle kamera, retry, riwayat, dan fallback | Kasus uji dan log respons UI–API–database |
| Kualitas layanan data | Uji batas video, CRUD, role, konflik review, storage, dan ekspor | Hasil uji validasi, konsistensi metadata–objek, serta pemeriksaan ZIP/manifest |
| Latensi | Pengukuran sejak akhir capture sampai render hasil; waktu model dipisah | P50/P95, kondisi perangkat, jaringan, dan konkurensi |
| Penerimaan pengguna | Observasi tugas pengenalan/kontribusi dan review oleh calon kurator | Keberhasilan tugas, waktu, bantuan, kesalahan, dan komentar |
| Integrasi | Belum dikenali → rekam → validasi → review → ekspor → loader | Satu skenario E2E dengan data nyata dan sumber terlacak |

Uji fungsi dapat memakai respons model terkontrol untuk memastikan state dan kontrak. Evaluasi kualitas model harus memakai model asli serta data berlabel yang terpisah. Uji kamera nyata diperlukan agar demonstrasi tidak hanya membuktikan antarmuka simulasi. Pengujian regresi akan mencakup autentikasi, fungsi alfabet lama, dan akses halaman terkait.

> **Penekanan kontribusi penulis:** Meiske memperinci evaluasi model 40 kelas, keputusan penolakan, latensi, lifecycle kamera, dan pemicu kontribusi pada Bab IV. Pengujian ekspor diikuti pada batas keterbacaan data untuk pipeline temporal.
````

**Revisi**

<a id="35-evaluasi-hasil"></a>
## 3.5. Rancangan Evaluasi

Evaluasi menguji kualitas pengklasifikasi, kebijakan penolakan, layanan, dan kegunaan secara terpisah. Model, preprocessing, split, label map, seed rilis, dan threshold dibekukan sebelum test. Semua hasil saat ini memakai [HASIL EKSPERIMEN: akan diisi]. Mock hanya membuktikan perilaku perangkat lunak; akurasi memakai model asli dan label yang telah diverifikasi.

<a id="tabel-3-7"></a>
**Tabel 3.7. Metrik dan target operasional awal**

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
| Latensi | P95 akhir capture–render, jam monotonic browser yang sama | ≤1.000 ms pada perangkat/jaringan yang dicatat |

Pada baseline valid, RECOGNIZED, UNRECOGNIZED, false INVALID_INPUT, dan SERVICE_ERROR dilaporkan dengan penyebut tetap. Dengan demikian FRR tidak disamakan otomatis dengan 1−coverage bila ada kegagalan gate/layanan. Untuk negatif, error layanan dan kegagalan gate dicatat sebagai outcome tersendiri; keduanya tidak dihitung sebagai keberhasilan penolakan semantik. Confusion matrix 40×40 dilengkapi tabel outcome aplikasi; confusion matrix saja dapat menyembunyikan penolakan atau gagal ekstraksi.

**Tabel 3.9. Skenario uji isyarat tidak teridentifikasi dan gangguan**

| ID | Skenario/data test yang direncanakan | Keputusan dan pemeriksaan |
|---|---|---|
| U-01 | Sedikitnya 100 percobaan isyarat di luar 40 kelas dari ≥5 label dan, bila tersedia, ≥5 pemeraga; sertakan yang mirip baseline | UNRECOGNIZED; FAR ≤10%, penolakan semantik ≥90%; label negatif validation dan test berbeda |
| U-02 | Sedikitnya 100 gerakan tidak lengkap: berhenti dini, awalan/akhiran hilang; rujukan diverifikasi pemeriksa BISINDO | Penolakan semantik ≥90%, false acceptance ≤10%; potongan yang sah sebagai kata lain tidak dipaksa berlabel negatif |
| U-03 | Sedikitnya 100 percobaan kamera kosong, tangan di luar frame, tertutup total, atau tidak terdeteksi | INVALID_INPUT ≥95%, false RECOGNIZED target 0%; isyarat satu tangan sah menjadi kontrol positif |
| U-04 | Sedikitnya 20 pengulangan per jenis: offline/putus jaringan, timeout, 503/model belum siap, respons rusak, token kedaluwarsa, respons terlambat setelah cancel | Error tepat 100%, tidak ada kata sukses palsu, retry tidak membuat event ganda; tiap jenis dilaporkan terpisah |

Validation negatif dikumpulkan terpisah dari test negatif; untuk U-01 diperlukan ≥5 label lain pada validation sehingga target keseluruhan sedikitnya sepuluh label asing. Sumber, pemeraga, dan induk rekaman tidak melintasi subset. Potongan U-02 harus tetap mengikuti subset rekaman induk; beberapa potongan dari induk yang sama bukan percobaan independen. Jumlah di tabel merupakan rencana pengumpulan, bukan data yang telah tersedia. Gerakan non-isyarat diuji sebagai kelompok tambahan dan tidak digabung untuk memperbesar penolakan isyarat asing.

Semua proporsi dilaporkan sebagai pembilang/penyebut, nilai titik, dan interval kepercayaan. Gunakan Wilson 95% untuk unit independen; bila banyak klip berasal dari pemeraga/induk yang sama, bootstrap pada tingkat kelompok serta laporkan jumlah kelompok dan keterbatasannya. Tiga seed bukan tiga populasi pemeraga. Target FAR ≤10% menyatakan target nilai titik pada set uji; klaim batas populasi memerlukan interval yang mendukungnya. Set awal 30 video asing pada proposal hanya memadai sebagai pilot kasar.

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

Benchmark memisahkan durasi gerakan, waktu ekstraksi, preprocessing/model/backend, jaringan, dan capture–render; inference_ms existing tidak dianggap sebagai latensi E2E. Jalankan sedikitnya 100 percobaan warm untuk masing-masing beban satu dan dua pengguna, catat cold start terpisah, P50/P95, error rate, payload, CPU/GPU/RAM, browser, dan jaringan. FPS kamera, FPS ekstraksi, serta frekuensi hasil final adalah ukuran berbeda. Tidak mengurangkan jam server dari jam browser.

UAT direncanakan pada 5–8 calon pengguna dengan pengalaman BISINDO tercatat. Target awal ≥80% tugas inti selesai tanpa bantuan; laporkan penyebut tugas/peserta dan kegagalan. Tugas mencakup capture, membaca hasil/keyakinan, memperbaiki input, riwayat, dan kontribusi. UAT tidak membuktikan generalisasi pengenal. Demonstrasi memakai model asli; mock hanya untuk gangguan yang dikendalikan. Pengujian regresi mencakup alfabet, autentikasi, kontribusi, dan kontrak ekspor/loader bila telah tersedia.

<a id="36-rencana-implementasi-dan-pembekuan"></a>
## 3.6. Rencana Implementasi dan Pembekuan

Urutan pelaksanaan ialah validasi sumber/pemeraga → manifest dan split → ekstraktor serta pilot 40 kelas → eksperimen LSTM/GRU/kontrol → kontrak API dan event → UI temporal → integrasi kontribusi → pemilihan threshold → pembekuan → test model/penolakan/layanan → benchmark dan UAT → penulisan hasil. Task, dependensi, estimasi, deliverable, risiko, dan kriteria selesai tersedia pada [plan eksekusi final](docs/Audit_Revisi_Plan_TA_Meiske_2026-11-15.md#5-plan-eksekusi-final).

Sasaran delapan minggu pada proposal dikaji ulang setelah metadata pemeraga dan akses penilai dikonfirmasi. Kekurangan pemeraga atau ketidaklayakan label menjadi alasan pengumpulan tambahan yang eksplisit. Test akhir tidak dipakai untuk tuning ulang. Jika model diubah sesudah test, rilis baru memerlukan protokol dan test yang tetap independen.

**Alasan:** Memindahkan seluruh rancangan evaluasi, pengujian penolakan, jadwal, dan target dari Bab IV ke Bab III.

## R23 Bab IV dan Bab V

Lokasi naskah asli: baris 571.

**Bagian asli**

````markdown
<a id="bab-iv-rencana-implementasi-dan-pengujian-modul-pengenalan-kata"></a>
# BAB IV RENCANA IMPLEMENTASI DAN PENGUJIAN MODUL PENGENALAN KATA

<a id="41-rencana-implementasi-dan-luaran-individu"></a>
## 4.1. Rencana Implementasi dan Luaran Individu

Bab ini menjabarkan pekerjaan serta evaluasi yang akan dilaksanakan oleh Meiske. Uraian merupakan rencana proposal, bukan laporan hasil implementasi atau pengukuran yang telah selesai.

<a id="tabel-4-1"></a>
**Tabel 4.1. Rencana implementasi modul pengenalan kata**

| Tahap | Kegiatan Meiske | Luaran yang diperiksa |
|---|---|---|
| Penyiapan | Audit 2.000 video, label, pemeraga/sesi, duplikasi, serta split | Manifest data dan alasan pemilihan/pengeluaran sampel |
| Model | Ekstraksi fitur, pilot konfigurasi, training, validation, dan pembekuan model | Checkpoint, pemetaan 40 kelas, preprocessing version, threshold, serta log eksperimen |
| Frontend | Kamera temporal, progres, hasil kata, confidence, riwayat, dan dialog tindak lanjut | Alur yang dapat dijalankan pengguna dengan status dan penanganan kesalahan yang jelas |
| Backend | API konfigurasi/prediksi/riwayat, validasi sekuens, readiness, dan idempotensi | Kontrak API dan event final yang konsisten |
| Integrasi | Penerusan sumber percobaan ke recorder Bunga | Konteks sah, kamera lama berhenti, dan pengguna dapat melanjutkan kontribusi |
| Evaluasi | Test akhir model, benchmark, uji E2E, dan penerimaan pengguna | Bukti metrik, log, kasus uji, video demo, dan batas kemampuan |

Implementasi akan memisahkan state kamera, proses pengambilan sekuens, request prediksi, dan keputusan final. Prediksi sementara tidak dimasukkan ke riwayat. Request final menyertakan identitas percobaan; pengulangan request tidak boleh menggandakan hasil. Respons yang berasal dari percobaan lama diabaikan setelah reset, perpindahan halaman, atau pembatalan.

<a id="42-rancangan-evaluasi-model"></a>
## 4.2. Rancangan Evaluasi Model

<a id="421-data-dan-prosedur-pengujian"></a>
### 4.2.1. Data dan Prosedur Pengujian

Test akhir mencakup seluruh 40 kelas baseline sesuai pembagian pada Bab III. Sebelum pengujian, model, preprocessing, urutan label, threshold, dan daftar sampel dibekukan. Setiap sampel diuji menggunakan konfigurasi yang sama. Hasil berupa label rujukan, prediksi top-1, confidence, keputusan diterima/ditolak, waktu proses, dan alasan input tidak valid disimpan untuk analisis.

Selain test baseline, disiapkan set negatif yang memuat isyarat di luar kosakata, gerakan non-isyarat, serta masukan berkualitas buruk. Ketiganya dilaporkan terpisah. Rencana awal sedikitnya 30 contoh isyarat di luar baseline dari sedikitnya lima label, 20 contoh gerakan non-isyarat, dan 20 contoh kondisi input buruk; jumlah aktual, pemeraga, serta sumber akan dicatat. Contoh negatif untuk memilih threshold harus berbeda dari contoh negatif test akhir.

Jika jumlah pemeraga independen terbatas, hasil dilaporkan sebagai evaluasi pada populasi dan kondisi yang tersedia. Percobaan tambahan pada orang baru direncanakan bila memungkinkan; keberadaan 2.000 file tidak dijadikan alasan menganggap generalisasi telah terpenuhi.

<a id="422-metrik-dan-interpretasi"></a>
### 4.2.2. Metrik dan Interpretasi

Metrik utama pengklasifikasi ialah accuracy top-1, precision/recall/F1 per kelas, macro-F1, dan confusion matrix. Untuk kelas k, digunakan `precision_k = TP_k/(TP_k+FP_k)`, `recall_k = TP_k/(TP_k+FN_k)`, dan `F1_k = 2×precision_k×recall_k/(precision_k+recall_k)`. Macro-F1 merupakan rata-rata F1 seluruh 40 kelas; konvensi nilai nol pada penyebut nol dicatat dalam implementasi evaluasi.

Evaluasi keputusan aplikasi menambahkan:

- **Acceptance coverage:** jumlah percobaan baseline valid yang diterima dibagi seluruh percobaan baseline valid.
- **Akurasi pada hasil diterima:** jumlah hasil diterima yang benar dibagi seluruh hasil diterima; bila tidak ada hasil diterima, nilainya dinyatakan tidak tersedia.
- **Keberhasilan final:** jumlah baseline valid yang diterima dan benar dibagi seluruh baseline valid. Penolakan tidak dikeluarkan dari penyebut.
- **False acceptance luar kosakata:** jumlah contoh isyarat di luar baseline yang diterima sebagai kelas baseline dibagi seluruh contoh isyarat di luar baseline.
- **False rejection baseline:** jumlah contoh baseline valid yang ditolak dibagi seluruh contoh baseline valid.

Prediksi top-1 dihitung pada input layak sebelum keputusan threshold. Jumlah input tidak layak tetap dilaporkan terhadap keseluruhan percobaan sehingga kegagalan ekstraksi tidak tersembunyi. Diagram reliabilitas atau ringkasan akurasi menurut rentang confidence dapat ditambahkan untuk memeriksa interpretasi skor, tanpa mengasumsikan skor sudah terkalibrasi.

<a id="tabel-4-2"></a>
**Tabel 4.2. Target awal dan bukti evaluasi pengenalan**

| Indikator | Target awal proposal | Bukti dan batas interpretasi |
|---|---|---|
| Top-1 accuracy | ≥80% | Test set yang dibekukan; jumlah sampel serta kesalahan per kelas dilaporkan |
| Macro-F1 | ≥0,75 | Semua 40 kelas disertakan, termasuk kelas yang kinerjanya rendah |
| Keberhasilan final | ≥75% | Penyebut seluruh baseline valid, termasuk hasil ditolak |
| False acceptance luar kosakata | ≤10% | Khusus set isyarat luar baseline, tidak dicampur dengan input kamera kosong |
| Latensi setelah capture | P95 ≤1.000 ms | Konfigurasi perangkat/jaringan tertentu; terpisah dari durasi gerakan |
| Fungsi kritis dan integrasi | Seluruh kasus kritis yang ditetapkan lulus | Hasil uji aktual, termasuk perbaikan dan pengujian ulang |

Target tersebut akan dikaji pada pilot dan dibekukan sebelum test akhir. Target tidak merupakan hasil penelitian terdahulu, standar universal, atau hasil yang sudah dicapai. Jika hasil akhir di bawah target, laporan tetap menyajikan hasil sebenarnya beserta analisis penyebab; konfigurasi tidak dipilih ulang dengan memanfaatkan test yang sama tanpa menyatakan perubahan protokol.

<a id="43-rancangan-pengujian-fungsional-dan-latensi"></a>
## 4.3. Rancangan Pengujian Fungsional dan Latensi

<a id="tabel-4-3"></a>
**Tabel 4.3. Matriks pengujian modul pengenalan kata**

| ID uji | Kebutuhan | Skenario | Hasil yang diharapkan |
|---|---|---|---|
| M-01 | KF-01 | Kamera diizinkan, ditolak, atau tidak tersedia | State dan bantuan sesuai kondisi; tidak ada deteksi palsu |
| M-02 | KF-01, KF-02 | Sekuens normal dan prediksi final | Kata/keputusan, confidence, versi model, serta event konsisten |
| M-03 | KF-02 | Timestamp mundur, dimensi salah, NaN, frame/body berlebih | Backend menolak input dengan respons yang terdokumentasi |
| M-04 | KF-03 | Skor tepat di bawah/sama/di atas τ dan margin δ | Keputusan server serta pesan UI sesuai aturan |
| M-05 | KF-03 | Input buruk, belum dikenali, atau service timeout | Tiga kondisi tidak disamakan; pengguna mendapat tindakan yang sesuai |
| M-06 | KNF-03 | Respons terlambat/tidak berurutan dan retry final | Hasil lama tidak menimpa yang baru; event tidak ganda |
| M-07 | KF-01 | Pause, reset, flip, logout, tab tersembunyi | Buffer dan pekerjaan dibersihkan; tidak ada commit setelah pembatalan |
| M-08 | KF-02 | Label ungkapan dan riwayat beberapa hasil | Label tetap satu token dan tersimpan pada kontrak kata |
| M-09 | KF-04 | Fallback otomatis dan laporan manual hasil tidak sesuai | Recorder menerima konteks milik pengguna; label model tidak menjadi label rujukan otomatis |
| M-10 | KNF-01 | Token kedaluwarsa atau permintaan data pengguna lain | API menolak dan riwayat tetap terisolasi |
| M-11 | KNF-02 | Minimal 100 percobaan setelah warmup | P50/P95 terukur dengan konfigurasi dan error rate dilaporkan |
| M-12 | KNF-04 | Keyboard, fokus dialog, dan pembaca layar | Kontrol serta status utama dapat diakses tanpa suara |

Latensi diukur dalam empat komponen: waktu model, waktu pemrosesan backend, waktu sejak akhir capture sampai hasil dirender, dan waktu total sejak percobaan dimulai. Pengukuran akhir capture–render memakai jam monotonic browser yang sama, sehingga tidak mengurangkan timestamp server dan browser yang mungkin tidak sinkron. Cold start dilaporkan terpisah dari pengukuran setelah warmup.

Pengujian dijalankan pada satu dan dua pengguna bersamaan dengan mencatat perangkat kamera, browser, CPU/GPU/RAM backend, jaringan, ukuran payload, dan versi model. Interval pemanggilan API tidak dianggap sebagai FPS aktual. Pengukuran juga memeriksa apakah tombol tetap responsif dan antrean request tidak tumbuh selama penggunaan.

<a id="44-rencana-penerimaan-pengguna-dan-demonstrasi"></a>
## 4.4. Rencana Penerimaan Pengguna dan Demonstrasi

Uji penerimaan direncanakan melibatkan 5–8 calon pengguna dengan pengalaman BISINDO yang dicatat. Peserta melakukan tugas mengaktifkan kamera, memperagakan kata, memahami confidence, mengulang input buruk, dan meneruskan hasil yang tidak sesuai ke kontribusi. Target awal ialah sedikitnya 80% tugas inti selesai tanpa bantuan; jumlah serta jenis tugas menjadi penyebut yang dilaporkan. Catatan kualitatif digunakan untuk menjelaskan kegagalan yang tidak terlihat pada metrik model.

Demonstrasi individu memperlihatkan model dan daftar 40 label, dua atau tiga percobaan kata nyata termasuk ungkapan, riwayat hasil, serta perbedaan input tidak memadai dan hasil belum dikenali. Demonstrasi integrasi dilanjutkan dengan pemicu kontribusi ke recorder Bunga. Jika kata di luar baseline justru diterima salah, perilaku tersebut ditampilkan secara jujur dan pengguna memakai pelaporan manual. Simulasi respons hanya digunakan untuk uji fungsi terkontrol, bukan bukti akurasi live.

<a id="45-jadwal-luaran-dan-kriteria-penyelesaian"></a>
## 4.5. Jadwal, Luaran, dan Kriteria Penyelesaian

<a id="tabel-4-4"></a>
**Tabel 4.4. Rencana waktu pelaksanaan Meiske**

| Minggu relatif | Kegiatan utama | Luaran |
|---|---|---|
| 1 | Audit baseline dan kesepakatan kontrak | Manifest awal, protokol split, serta rencana pilot |
| 2–3 | Fitur, training awal, dan irisan E2E kamera–API | Model awal dan UI pengenalan yang dapat dijalankan |
| 4–5 | Keputusan hasil, riwayat, lifecycle, dan fallback | Modul terintegrasi beserta tes fungsi |
| 6 | Validasi konfigurasi serta benchmark pendahuluan | Artefak dan parameter dibekukan |
| 7 | Test akhir model, kamera nyata, dan UAT | Laporan hasil aktual serta keterbatasan |
| 8 | Dokumentasi dan persiapan demonstrasi | Paket produk, panduan, dan bukti kontribusi individu |

Jadwal bersifat estimasi delapan minggu efektif dan akan diselaraskan dengan kalender TA 2026–2027. Modul dinyatakan selesai secara fungsional apabila kamera–API–hasil–riwayat–fallback dapat dijalankan, semua 40 label dievaluasi, kasus kritis lulus, dan bukti model/latensi tersedia. Pencapaian target mutu dilaporkan terpisah dari kelengkapan fungsi. Luaran akhir mencakup model, manifest, kode modul, laporan pengujian, serta petunjuk reproduksi.
````

**Revisi**

<a id="bab-iv-hasil-implementasi-dan-pengujian"></a>
# BAB IV HASIL IMPLEMENTASI DAN PENGUJIAN

<a id="41-kondisi-implementasi-terverifikasi"></a>
## 4.1. Kondisi Implementasi Terverifikasi

Snapshot kode audit ialah commit `f5def5cbcad029c35cace81794c8319b0010972b`, diperiksa pada 15 November 2026. Modul baru pengenal temporal 40 kelas belum ditemukan pada inventaris kode dan artefak audit. Status existing dijelaskan agar penggunaan kembali tidak diklaim sebagai hasil pengembangan temporal penulis. Pemeriksaan repository tidak membuktikan deployment produksi atau penerapan migrasi remote.

**Tabel 4.1. Implementasi yang tersedia dan batas pembuktiannya**

| Komponen | Bukti | Status |
|---|---|---|
| Alfabet 26 kelas YOLO11n ONNX | `apps/frontend/public/models/bisindo-yolo11n/manifest.json`; `lib/translateApi.ts`, `lib/yoloSession.ts` | Ada di kode; checksum artefak lokal sesuai manifest; bukan model 40 kata |
| Capture frame, akumulasi huruf, history alfabet | `lib/imagePreprocess.ts`, `lib/translateState.ts`, `lib/userData.ts`; migrasi RPC alfabet | Ada di kode; kontraknya belum mendukung event kata temporal |
| API gambar lama | `apps/backend/app/api/v1/endpoints/translation.py`; `ml_service.py` | Ada; citra tunggal dan YOLO, bukan API sekuens |
| Recorder, upload, validasi media, playback, koleksi, review | `components/features/dataset/ContributionRecorder.tsx`, `hooks/useDatasetRecorder.ts`; `dataset.py`, `dataset_service.py`, `dataset_media.py` | Ada di kode sebagai fondasi modul kontribusi; integrasi event temporal belum selesai |
| Policy kontribusi dan role | Migrasi `20261112110000_recording_duration_3_7_seconds.sql` dan `20261112090000_curator_profile_role.sql` | Ada di migrasi; durasi aktif 3–7 detik dan role curator; penerapan remote belum diperiksa |
| Ekspor ZIP | Skema `dataset_exports` dan `dataset_export_items` pada migrasi fondasi | Skema ada; endpoint/worker pengemasan ZIP belum ditemukan |
| Landmark, training, checkpoint 40 kata, API words, word events | `docs/audit-meiske-2026-11-15/source_inventory.txt` dan router/migrasi yang diinspeksi | Belum ditemukan; belum menjadi hasil implementasi |

<a id="42-hasil-audit-dataset"></a>
## 4.2. Hasil Audit Teknis Dataset

**Tabel 4.2. Hasil pemeriksaan berkas yang telah dijalankan**

| Pemeriksaan | Hasil | Bukti |
|---|---|---|
| Jumlah dan distribusi awal | 2.000 MP4; 40 direktori × 50 video | `class_counts.csv`, `summary.json` |
| Hash byte | 2.000 SHA-256 berbeda | `dataset_inventory.csv` |
| Durasi container header | 1,493333–3,84 detik; 1.848 berkas di bawah tiga detik | `dataset_inventory.csv`; ini durasi container, bukan anotasi gerakan |
| Pembacaan frame | 2.000/2.000 terbaca; 142.023 frame sesuai jumlah sampel header | `decode_inventory.csv`, `decode_summary.json`; OpenCV 4.13.0 |
| Dimensi decode | Seluruh berkas 400×300 piksel | `decode_summary.json` |
| Identitas dan validitas semantik | Pemeraga/sesi/induk, asal/izin, dan kebenaran isyarat belum terverifikasi | Kolom UNKNOWN pada inventaris; memerlukan konfirmasi pemilik dan pemeriksa BISINDO |
| Train/validation/test | Belum ditetapkan | Kolom UNASSIGNED pada `class_counts.csv` |

Seluruh bukti pada tabel tersimpan di [direktori audit](docs/audit-meiske-2026-11-15/). Pembacaan OpenCV tidak menggantikan audit bahasa, duplikasi visual, ataupun pemeriksaan decoder FFmpeg dengan mode error ketat. Hash unik tidak membuktikan independensi video atau keragaman pemeraga. Kesesuaian landmark pada resolusi ini belum diukur.

<a id="43-hasil-pengujian-tersedia"></a>
## 4.3. Hasil Pengujian yang Tersedia

Audit menjalankan enam berkas tes frontend: `translateApi`, `translateState`, `yoloPreprocess`, `yoloPostprocess`, `useDatasetRecorder`, dan `dataset/api`; hasilnya 62 tes lulus. Tes facade inferensi memakai mock, sehingga angka ini tidak membuktikan akurasi YOLO maupun model temporal. Rekap perintah dan batas verifikasi tersedia pada [catatan verifikasi](docs/audit-meiske-2026-11-15/verification.md).

<a id="44-hasil-model-temporal-dan-integrasi"></a>
## 4.4. Hasil Model Temporal dan Integrasi

**Tabel 4.3. Hasil yang belum tersedia**

| Luaran | Hasil | Cara mengisi |
|---|---|---|
| Split sah dan validitas semantik per kelas | [HASIL EKSPERIMEN: akan diisi] | Jalankan audit sumber, review ahli, deduplikasi visual, dan pemeriksaan grup; sertakan manifest serta rekap per kelas |
| Kualitas ekstraksi dan ablation sekuens | [HASIL EKSPERIMEN: akan diisi] | Ekstraksi semua subset memakai konfigurasi terkunci; hitung observasi hilang per kelas, bandingkan padding durasi asli dengan 64 langkah pada data pengembangan |
| LSTM vs GRU vs kontrol tanpa urutan | [HASIL EKSPERIMEN: akan diisi] | Simpan konfigurasi, log training, metrik tiga seed, jumlah parameter, dan biaya inferensi pada split yang sama |
| Test 40 kelas dan keputusan aplikasi | [HASIL EKSPERIMEN: akan diisi] | Evaluasi sekali setelah freeze; sajikan prediksi per sampel, macro-F1, confusion matrix, coverage, dan keberhasilan dengan seluruh percobaan sebagai penyebut |
| τ, δ, dan penolakan U-01/U-02/U-03 | [HASIL EKSPERIMEN: akan diisi] | Pilih pada validation terpisah; laporkan hasil test setiap skenario, pembilang/penyebut, dan interval |
| Kegagalan layanan U-04 dan fungsi M-01–M-08 | [HASIL EKSPERIMEN: akan diisi] | Jalankan fault injection dan uji state/API/DB; sertakan log, hasil aktual, dan regresi |
| Latensi kamera–API–render | [HASIL EKSPERIMEN: akan diisi] | Benchmark model asli, cold/warm terpisah, satu/dua pengguna, ≥100 percobaan per beban |
| Riwayat kata dan pemicu kontribusi dengan event sah | [HASIL EKSPERIMEN: akan diisi] | Demonstrasikan label ungkapan, idempotensi, validasi owner event, serta pelepasan kamera |
| UAT dan integrasi sampai ekspor/loader | [HASIL EKSPERIMEN: akan diisi] | Observasi tugas peserta dan telusuri video sampai batch yang benar-benar dapat dibaca loader |

<a id="bab-v-kesimpulan-dan-saran"></a>
# BAB V KESIMPULAN DAN SARAN

<a id="51-kesimpulan-berdasarkan-bukti"></a>
## 5.1. Kesimpulan Berdasarkan Bukti

Pada snapshot audit, Signify AI telah menyediakan fondasi alfabet dan sebagian alur kontribusi dataset. Inventaris lokal 40 kelas × 50 video terkonfirmasi secara teknis, tetapi validitas semantik, asal, keragaman pemeraga, serta split independen belum ditetapkan. Pipeline temporal dan hasil evaluasi 40 kosakata belum tersedia sehingga tujuan pengembangan dan target akurasi, penolakan, serta latensi belum dapat dinyatakan tercapai. Bukti kondisi ini disajikan pada Bab IV §4.1–4.4.

Kesimpulan akhir untuk tujuan pertama, pipeline temporal: [HASIL EKSPERIMEN: akan diisi], berdasarkan artefak implementasi dan evaluasi §4.4. Kesimpulan tujuan kedua, integrasi umpan balik/riwayat/kontribusi: [HASIL EKSPERIMEN: akan diisi], berdasarkan pengujian fungsi dan demonstrasi. Kesimpulan tujuan ketiga, mutu dan keterbatasan: [HASIL EKSPERIMEN: akan diisi], berdasarkan test 40 kelas, skenario penolakan, benchmark, dan UAT. Pernyataan terbaik hanya dapat digunakan dengan batas kandidat/protokol yang benar-benar diuji.

<a id="52-saran-dan-batas-generalisasi"></a>
## 5.2. Saran dan Batas Generalisasi

Prioritas berikutnya ialah pemulihan metadata sumber/pemeraga, penilaian BISINDO, pilot keterbacaan landmark seluruh 40 kelas, dan eksperimen terkendali LSTM–GRU. Bila data hanya mencakup satu pemeraga atau representasi 2D tidak membedakan sebagian label, tambahkan data atau revisi fitur dan batasi klaim sesuai hasil. Penolakan berbasis skor tidak boleh dinyatakan sebagai deteksi universal isyarat asing. Saran akhir yang diturunkan dari kesalahan model dan pengalaman pengguna: [HASIL EKSPERIMEN: akan diisi], dengan merujuk analisis hasil pada Bab IV.

**Alasan:** Bab IV hanya memuat implementasi/audit yang terverifikasi dan placeholder; Bab V baru ditambahkan tanpa menyimpulkan target tercapai.

## R24 Lampiran B

Lokasi naskah asli: baris 745.

**Bagian asli**

````markdown
| OBS-02 | [Endpoint FastAPI lama](apps/backend/app/api/v1/endpoints/translation.py) | API lama menerima citra tunggal; API temporal dan kandidat merupakan usulan baru |
````

**Revisi**

| OBS-02 | [Endpoint gambar](apps/backend/app/api/v1/endpoints/translation.py), [endpoint dataset](apps/backend/app/api/v1/endpoints/dataset.py) | API gambar ada; API kandidat sudah ada pada snapshot November; API temporal belum ditemukan |

**Alasan:** Observasi September diperbarui dengan kondisi November dan batas produksi tetap eksplisit.

## R25 Lampiran B

Lokasi naskah asli: baris 747.

**Bagian asli**

````markdown
| OBS-04 | [Direktori video baseline](data/bisindo_kata/raw_video) | Inventaris 40 label × 50 video; kualitas isi serta metadata pemeraga masih memerlukan audit |
````

**Revisi**

| OBS-04 | [Direktori baseline](data/bisindo_kata/raw_video), [manifest audit](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [decode audit](docs/audit-meiske-2026-11-15/decode_summary.json) | Inventaris dan pembacaan frame terverifikasi; asal, pemeraga, semantik, dan split belum terverifikasi |

**Alasan:** Menautkan bukti yang dapat diperiksa ulang.

## R26 Lampiran B

Lokasi naskah asli: baris 750.

**Bagian asli**

````markdown
Tanggal observasi: 19 September 2026. Informasi implementasi pada lampiran ini berasal dari workspace lokal, bukan pemeriksaan layanan produksi.
````

**Revisi**

Observasi awal dilakukan 19 September 2026 dan diperbarui melalui audit workspace 15 November 2026. Informasi implementasi pada lampiran ini berasal dari workspace lokal, bukan pemeriksaan layanan produksi.

**Alasan:** Mempertahankan tanggal historis dan mencatat tanggal snapshot audit terbaru.

## R27 Bab III §3.2.3 validasi konten

Lokasi naskah asli: baris 349.

**Bagian asli**

````markdown
Validasi backend mencakup ukuran maksimum 20 MiB, kesesuaian ekstensi–MIME–container, keterbacaan stream, durasi hasil decode, dan resolusi. Batas awal resolusi ialah sisi pendek minimal 480 piksel dan sisi panjang maksimal 1.920 piksel setelah memperhitungkan rotasi. FPS dan timestamp diperiksa sebagai metadata sekuens; sumber dengan frame rate berubah tidak langsung dianggap rusak. Konfigurasi final ditetapkan setelah pilot dan digunakan konsisten pada UI, API, serta kasus uji.
````

**Revisi**

Backend existing menentukan container dan MIME dari isi media melalui probe, kemudian memeriksa whitelist policy, resolusi/rotasi, serta durasi dan timestamp hasil decoding. Ekstensi atau MIME browser tidak dijadikan bukti kebenaran konten; file bernama menyesatkan tetap dinilai berdasarkan isinya. Usulan awal policy kontribusi adalah maksimum 20 MiB, sisi pendek minimal 480 piksel, dan sisi panjang maksimal 1.920 piksel. Angka ukuran/resolusi tersebut merupakan rancangan yang perlu dikonfirmasi terhadap policy aktif, bukan nilai produksi yang telah diperiksa dalam audit. Format variabel frame rate tidak otomatis dianggap rusak; metadata hasil decode menentukan kelayakan. Policy impor baseline tetap terpisah.

**Alasan:** Kode menilai isi media dan policy, bukan kecocokan ekstensi pengguna; angka konfigurasi remote belum diverifikasi.

## R28 Bab III §3.4.5 kode error

Lokasi naskah asli: baris 520.

**Bagian asli**

````markdown
Kesalahan dibedakan antara ukuran berlebih (413), format tidak didukung (415), data tidak valid (422), konflik versi (409), dan layanan tidak siap (503). Batas durasi final ditetapkan dalam konfigurasi bersama.
````

**Revisi**

Kode error dibedakan per layanan dan kontraknya diuji. API dataset existing memakai 413 untuk ukuran, 422 untuk konten/container/resolusi/durasi tidak valid, 409 untuk konflik, dan 503 untuk layanan tidak tersedia. API temporal baru menetapkan error schema/versi sesuai kontrak; status 415 tidak diklaim sudah dipakai API dataset. Policy kontribusi aktif berversi, sedangkan durasi capture pengenalan ditetapkan terpisah.

**Alasan:** Menyelaraskan error yang sudah ada dengan implementasi dan tidak menganggap status usulan telah tersedia.

## R29 Bab I §1.1 sumber Kaggle

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Inventaris workspace pada 15 November 2026 mengonfirmasi 40 direktori label, masing-masing 50 video MP4, sehingga tersedia 2.000 berkas dengan 2.000 hash SHA-256 berbeda. Pembacaan OpenCV berhasil memperoleh seluruh 142.023 frame sesuai jumlah sampel video pada header MP4. Dimensi hasil decode seluruh video ialah 400×300 piksel; durasi container yang terbaca dari header berkisar 1,493333–3,84 detik. Bukti tersimpan dalam [inventaris dataset](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [jumlah per kelas](docs/audit-meiske-2026-11-15/class_counts.csv), dan [hasil pembacaan frame](docs/audit-meiske-2026-11-15/decode_summary.json). Pemeriksaan ini merupakan audit teknis berkas, belum membuktikan kebenaran label BISINDO, asal rekaman, izin penggunaan, jumlah pemeraga, atau independensi video. Istilah dataset mandiri tetap memerlukan konfirmasi asal dan proses pengumpulan dari pemilik data.
````

**Revisi**

Dataset baseline merupakan dataset eksternal dari [Kaggle BISINDO 40 Kata mp4](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data), akun `anggiyohanespardede`, berdasarkan klarifikasi Meiske pada 16 November 2026. Meiske mengamati satu pemeraga pada 2.000 video dan melaporkan lisensi MIT pada halaman dataset. Metadata lisensi Kaggle belum berhasil dibaca secara independen; [tautan teks MIT](https://www.mit.edu/~amini/LICENSE.md) yang diberikan pengguna telah dibaca. Dataset tidak lagi disebut hasil pengumpulan mandiri tim. Versi/tanggal unduhan serta hubungan take/rekaman induk masih perlu dicatat.

Audit teknis workspace mengonfirmasi 40 direktori × 50 MP4, 2.000 SHA-256 berbeda, dan seluruh 142.023 frame terbaca melalui OpenCV. Dimensi hasil decode seluruh video 400×300 piksel; durasi container pada header 1,493333–3,84 detik. Bukti tersedia pada [inventaris](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [jumlah per kelas](docs/audit-meiske-2026-11-15/class_counts.csv), dan [hasil pembacaan frame](docs/audit-meiske-2026-11-15/decode_summary.json). Jumlah berkas serta pembacaan frame tidak membuktikan validitas linguistik atau generalisasi ke pemeraga lain. Informasi satu pemeraga berasal dari pengamatan pengguna, bukan identifikasi orang oleh sistem audit.

**Alasan:** Klarifikasi pengguna mengganti klaim dataset mandiri dan memberi sumber, satu pemeraga, serta MIT dengan asal bukti yang jelas.

## R30 Bab I §1.4 sumber dan unit

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
1. Objek pengenalan dibatasi pada 40 label baseline mandiri, dengan satu kata/ungkapan dan satu pemeraga dalam satu percobaan.
````

**Revisi**

1. Objek pengenalan dibatasi pada 40 label dataset eksternal Kaggle, dengan satu pemeraga terlihat pada baseline menurut pengamatan Meiske. Kamera mengenali kata/ungkapan berulang secara otomatis dengan satu kata pada setiap segmen; ini bukan penerjemahan percakapan bebas.

**Alasan:** Mengikuti sumber eksternal dan kebutuhan otomatis berulang tanpa menaikkan klaim menjadi pengenalan seluruh percakapan.

## R31 Bab I §1.4 otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
3. Input pengenalan berasal dari kamera web dengan awal–akhir percobaan eksplisit dan satu hasil final sesudah gerakan selesai. Durasi baseline tidak dipaksa mengikuti policy recorder kontribusi 3–7 detik. Rancangan capture pengenalan dibatasi maksimum tujuh detik, dengan penghentian lebih awal setelah gerakan lengkap; kelayakan durasi dan kualitas diputuskan melalui pilot, bukan dengan menolak semua video di bawah tiga detik.
````

**Revisi**

3. Input berasal dari kamera web live dengan segmentasi awal–akhir isyarat secara otomatis, tanpa tombol Mulai/Selesai per kata. Pengguna dapat mengaktifkan/menonaktifkan kamera; hasil kata berulang diterbitkan satu kali per segmen setelah akhir gerakan terdeteksi. Jeda netral singkat antarkata merupakan rancangan interaksi yang harus diuji. Maksimum segmen awal tujuh detik; policy baseline berbeda dari recorder kontribusi 3–7 detik.

**Alasan:** Pengguna secara eksplisit memilih pengenalan otomatis kata berulang, bukan kontrol manual per kata.

## R32 Bab I §1.4 generalisasi

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
5. Pembagian data mempertimbangkan pemeraga/sesi. Generalisasi ke pemeraga baru hanya dapat dinyatakan apabila tersedia data uji yang mendukungnya.
````

**Revisi**

5. Evaluasi utama baseline dibatasi pada satu pemeraga. Split menjaga kelompok rekaman/duplikasi yang dapat ditelusuri; tidak diklaim signer-independent. Pemeraga baru untuk uji tambahan belum tersedia dan akan dibahas dengan Bunga. Klaim generalisasi baru dibuat jika ada pengujian independen yang mendukungnya.

**Alasan:** Satu signer tidak dapat dibagi menjadi train/validation/test yang signer-disjoint.

## R33 Bab I §1.4 perangkat dan waktu

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
8. Evaluasi dibatasi pada perangkat, browser, dan kondisi jaringan yang dicatat; tidak ada janji akurasi atau latensi yang berlaku untuk seluruh kondisi penggunaan.
````

**Revisi**

8. Produk menargetkan desktop dan mobile. Perangkat/browser konkret serta jaringan dicatat saat pengujian; dukungan semua perangkat dan keandalan pada semua pemeraga tidak diasumsikan. Target siap sebelum pendaftaran 7 Desember 2026 dibedakan dari tanggal sidang yang belum diberikan.

**Alasan:** Mengintegrasikan desktop/mobile dan batas pendaftaran tanpa mengarang tanggal pelaksanaan sidang.

## R34 Bab II §2.2.1 real time otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Dalam proyek ini, satu percobaan memuat satu kata atau ungkapan dari daftar yang ditetapkan. Istilah *real-time* mengacu pada pengambilan kamera dan umpan balik selama percobaan, diikuti hasil akhir dengan latensi terukur. Sistem tidak mengklaim menerjemahkan percakapan bebas atau memahami seluruh struktur bahasa BISINDO.
````

**Revisi**

Dalam proyek ini, kamera mengenali kata/ungkapan berulang tanpa tombol per kata. Sistem menyegmentasi awal–akhir satu gerakan, memberi feedback live, menerbitkan satu hasil final, lalu arm ulang untuk kata berikutnya. Real-time dinilai dari akhir gerakan beranotasi sampai hasil dirender, termasuk waktu tunggu segmentasi; FPS ekstraksi dan waktu model dilaporkan terpisah. Jeda netral antarkata masih merupakan rancangan yang diuji. Sistem tidak mengklaim menerjemahkan percakapan bebas atau memahami seluruh struktur BISINDO.

**Alasan:** Kecepatan tidak cukup didefinisikan sebagai secepat mungkin atau waktu inferensi model saja.

## R35 Bab III §3.1.1 sumber

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
| Dataset baseline lokal; asal pengumpulan perlu dikonfirmasi | Inventaris terverifikasi 15 November 2026: 40 label × 50 MP4; pembacaan frame OpenCV berhasil pada seluruh berkas | Audit semantik, sumber/izin, identitas pemeraga/sesi/induk, manifest dan split kelompok sebelum training |
````

**Revisi**

| Dataset eksternal Kaggle `anggiyohanespardede/bisindo-40-kata-mp4` | 40×50 MP4 terverifikasi teknis; satu pemeraga dan MIT menurut keterangan Meiske 16 November 2026 | Catat versi unduhan dan lisensi/atribusi; audit hubungan take/induk, label rujukan, dan split pada satu pemeraga |

**Alasan:** Memperbarui sumber dan jumlah pemeraga tanpa menulis metadata yang belum dibaca sebagai hasil verifikasi independen.

## R36 Bab III §3.1.1 batas peran

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Inventaris belum menetapkan jumlah pemeraga, sesi rekam, validitas semantik, durasi seluruh video, atau independensi sampel. Data tersebut akan diperiksa sebelum pembagian subset. Informasi yang belum diketahui tidak akan dilengkapi dengan asumsi identitas pemeraga. Label dan variasi gerakan akan ditinjau bersama pemeriksa yang memahami isyarat terkait.
````

**Revisi**

Meiske melaporkan satu pemeraga pada 2.000 video; identitas pribadi tidak diperlukan untuk laporan ini. Tanggal/versi unduhan, hubungan rekaman induk, dan kebenaran linguistik setiap label belum diverifikasi. Label Kaggle dipakai sebagai label rujukan eksperimen awal. Bunga menangani modul kurasi/kontribusi dan pembahasan pemeriksa serta pemeraga tambahan; Meiske tetap mendokumentasikan dasar label dan batas evaluasi modelnya. Prototipe teknis dapat dikerjakan tanpa menganggap kurasi linguistik telah selesai.

**Alasan:** Memisahkan kepemilikan modul Bunga dari tanggung jawab ilmiah eksperimen Meiske.

## R37 Bab III §3.2.1 satu pemeraga

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
<a id="321-audit-dan-pembagian-dataset-baseline"></a>
### 3.2.1. Audit dan Pembagian Dataset Baseline

Unit sampel ialah satu gerakan lengkap pada satu video sumber, bukan frame. Manifest awal hasil audit berisi path, label direktori, ukuran, hash, metadata header, dan hasil pembacaan frame. Jumlah per kelas tersedia pada [class_counts.csv](docs/audit-meiske-2026-11-15/class_counts.csv); kolom train/validation/test masih UNASSIGNED dan pemeraga masih UNKNOWN. Angka 50 per kelas menyatakan inventaris awal, bukan jumlah yang telah lolos penilaian semantik.

Sebelum training, manifest dilengkapi `video_id`, `canonical_label_id`, `signer_id`, `session_id`, `source_recording_id`, asal/prosedur pengumpulan, izin/consent, versi label, penilai, kelengkapan gerakan, status kelayakan, dan alasan pengecualian. Pemilik data mengonfirmasi apakah 50 berkas merupakan pengulangan independen atau potongan/turunan rekaman. Pemeriksa yang kompeten dalam BISINDO meninjau label dan variasi yang digunakan; konflik label diselesaikan serta dicatat. Setiap kelas memiliki rekap mentah, lolos, dikeluarkan, pemeraga, dan jumlah aktual per subset.

Proporsi sasaran ialah sekitar 70% training, 15% validation, dan 15% test. Ini sasaran distribusi, bukan pembagian 35/7,5/7,5 video per kelas. Kelompok dibangun sebagai komponen keterkaitan pemeraga, rekaman induk, dan duplikasi: semua klip, augmentasi, atau salinan dari pemeraga/induk yang sama tidak boleh melintasi subset pada protokol antar-pemeraga. Hash identik hanya mendeteksi duplikasi byte; kemiripan visual, hasil crop, transcode, dan pengulangan sumber diperiksa terpisah. Penggunaan group split tidak otomatis menjamin stratifikasi kelas maupun proporsi sampel. [Dokumentasi GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html).

Manifest split berversi menyimpan seed, daftar ID, alasan pengelompokan, checksum, dan jumlah per kelas/pemeraga. Pemeriksaan otomatis menegaskan irisan grup, rekaman induk, serta hash antarsubset kosong dan seluruh 40 kelas hadir pada setiap subset. Split dilakukan sebelum membuat window atau augmentasi; semua turunannya mewarisi subset induk. Statistik standardisasi yang dipelajari dihitung dari training saja. Proporsi boleh menyimpang untuk menjaga independensi; jumlah aktual wajib dilaporkan.

Training luar digunakan untuk optimasi. Pemilihan konfigurasi dan early stopping memakai holdout kelompok internal di dalam training; validation luar disimpan untuk kebijakan penolakan. Jika kalibrasi confidence diaktifkan, validation dibagi lagi menurut kelompok menjadi bagian kalibrasi dan pemilihan threshold atau memakai prosedur out-of-fold yang ditetapkan sebelum eksperimen. Test tetap terkunci sampai seluruh keputusan dibekukan.

Apabila identitas pemeraga tidak dapat dipulihkan, hasil tidak boleh disebut signer-independent. Bila hanya satu pemeraga tersedia, gunakan pemisahan sesi/induk sebagai evaluasi pada pemeraga yang tersedia dan kumpulkan pemeraga baru untuk klaim generalisasi. Bila semua kelas tidak dapat terwakili dengan pemisahan yang sah, pengumpulan tambahan menjadi prasyarat; jangan memecah grup hanya untuk memaksakan rasio.
````

**Revisi**

<a id="321-audit-dan-pembagian-dataset-baseline"></a>
### 3.2.1. Audit dan Pembagian Dataset Baseline

Unit sampel ialah satu take/peragaan utuh, bukan frame. Sumber eksternal Kaggle dan satu pemeraga dicatat berdasarkan [klarifikasi Meiske](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json). CSV audit awal tetap menyimpan UNKNOWN/UNASSIGNED sebagai keadaan pemeriksaan sebelum klarifikasi; split belum dijalankan. Metadata dataset saat ini membedakan asal keterangan pengguna dari pemeriksaan teknis file.

Pengulangan independen berarti pemeraga melakukan gerakan kembali pada take berbeda. Turunan berarti satu take dipotong, di-crop, diubah FPS/kecepatan, atau dikodekan ulang. Hash berbeda tidak memastikan take berbeda. Manifest memuat label sumber/kanonis, video ID, hash, grup rekaman induk/kemiripan, status kelayakan, alasan pengecualian, versi/tanggal sumber, dan subset. Sesi yang tidak diketahui tidak ditebak dari nomor file. Pemeriksaan visual/kemiripan melengkapi hash identik; hasil pemeriksaan serta ketidakpastiannya dilaporkan.

Protokol utama adalah evaluasi pada satu pemeraga dengan target sekitar 70/15/15. Split mengutamakan grup rekaman/duplikasi yang dapat ditelusuri. Semua turunan satu video mewarisi subset induk; window dan augmentasi dibuat sesudah split. Jika seluruh take terbukti terpisah, 35/7/8 video per kelas merupakan contoh target bilangan bulat (70/14/16), bukan jumlah split yang telah diperoleh. Jumlah aktual mentah/lolos/keluar dan train/validation/test setiap 40 kelas wajib dilaporkan.

Pemeriksaan otomatis menegaskan tidak ada overlap video ID, hash, dan grup induk yang diketahui; semua kelas terwakili. Dengan satu pemeraga, identitas pemeraga memang sama di seluruh subset sehingga tidak diberi assertion signer-disjoint atau klaim signer-independent. Jika hubungan take/induk tidak dapat dipulihkan sepenuhnya, keterbatasan independensi sumber ditulis; jangan menyebut bebas leakage secara mutlak. Kekurangan grup yang sah memerlukan revisi data/protokol, bukan pemecahan satu take agar rasio terpenuhi.

Pemilihan konfigurasi dan early stopping memakai holdout grup internal training. Validation luar dipakai untuk segmenter dan kebijakan penolakan; test tetap terkunci. Statistik yang dipelajari hanya memakai training. Jika temperature scaling ditambahkan, pisahkan data/fold kalibrasi dari pemilihan threshold sesuai kecukupan grup. Label sumber Kaggle menjadi rujukan awal, sedangkan audit BISINDO oleh penilai tidak dianggap sudah dilakukan.

Pemeraga tambahan untuk uji penggunaan akan dibahas dengan Bunga. Jika tersedia, rekaman orang baru dipisahkan dari training dan tuning sebagai evaluasi eksternal; jika tidak tersedia, hasil dibatasi pada pemeraga sumber dan data stream yang benar-benar diuji. Desktop/mobile tidak menggantikan kebutuhan evaluasi orang baru. [GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html) membantu pemisahan grup, tetapi tidak menciptakan variasi pemeraga yang tidak ada.

**Alasan:** Mengganti protokol signer-disjoint yang mustahil pada satu signer dengan pemisahan take/grup dan batas generalisasi yang jujur.

## R38 Bab III §3.2.4 segmentasi

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
<a id="33-penerapan-metode-ai"></a>
````

**Revisi**

<a id="324-segmentasi-kata-otomatis"></a>
### 3.2.4. Segmentasi Kata Otomatis

Rancangan segmenter memakai ring buffer landmark bertimestamp, perubahan tangan/jari yang terlihat relatif tubuh, dan hysteresis awal/akhir. State utama: WAITING → COLLECTING → FINALIZING → WAIT_NEUTRAL → WAITING. Tidak ada tombol mulai/selesai setiap kata. Nilai awal untuk pilot ialah pre-buffer 200 ms dan kandidat jeda akhir 300/500 ms; threshold gerak, durasi, dan re-arm dipilih pada development, belum dianggap optimum.

Satu segmen lengkap menghasilkan satu keputusan dan satu event. Menahan pose tidak boleh membuat event berulang. Kata yang sama boleh diprediksi lagi setelah batas gerakan baru; deduplikasi tidak hanya memakai label terakhir. Uji meliputi idle, transisi, ungkapan berjeda internal, gerakan cepat/lambat, pengulangan kata sama, serta tangan hilang di tengah gerakan. Frame tanpa tangan pada idle tidak dipaksa menjadi kelas kata. Maksimum satu inferensi aktif dan satu segmen tertunda menjadi batas awal; overload dilaporkan, bukan dibuang diam-diam.

Segmen test harus memiliki anotasi awal/akhir dan label. Classifier yang baik pada klip terisolasi belum membuktikan segmenter kamera benar. Stream sintetis dari held-out clips diberi penanda dan tidak menggantikan kamera nyata. Detail state, handoff, metrik event, dan milestone otomatis tersedia pada [keputusan scope 16 November](docs/Keputusan_Scope_Meiske_2026-11-16.md).

<a id="33-penerapan-metode-ai"></a>

**Alasan:** Kebutuhan otomatis menambahkan tugas pemotongan stream dan pencegahan duplikasi di luar classifier klip.

## R39 Bab III §3.3.1 eksperimen tenggat

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
<a id="331-perancangan-model-pengenalan"></a>
### 3.3.1. Perancangan Model Pengenalan

Kandidat utama menerima `[batch,T,147]` beserta panjang sekuens, dengan T≤112. Satu lapisan LSTM diikuti Dropout eksplisit pada hidden state final dan linear 40 kelas menjadi konfigurasi awal. GRU menggunakan pipeline, head, dan anggaran pencarian yang sebanding. Karena hanya satu lapisan berulang, regularisasi tidak diasumsikan aktif hanya dengan mengisi argumen dropout internal LSTM. Kontrol mean pooling bertopeng + MLP menggunakan fitur yang sama tanpa urutan waktu.

**Tabel 3.8. Rancangan parameter eksperimen awal**

| Parameter | Rancangan awal dan alasan |
|---|---|
| Hidden units | 64 dan 128 per arsitektur; kapasitas ringan yang masih perlu diuji |
| Learning rate | 0,001 dan 0,0003; anggaran pencarian sama untuk LSTM/GRU |
| Optimizer/loss | AdamW, weight decay 0,0001, cross-entropy; bobot kelas hanya bila ketimpangan setelah audit memerlukannya, dihitung dari training |
| Batch/epoch | Batch 16, maksimum 100 epoch; early stopping patience 10 menurut macro-F1 pada holdout kelompok internal training |
| Regularisasi | Dropout head 0,3 dan gradient clipping norm 1,0 sebagai titik awal |
| Seed | Pencarian awal seed 17; konfigurasi terpilih setiap arsitektur diulang pada seed 17, 42, 73 |
| Augmentasi | Hanya training dan transformasi yang mempertahankan makna; mirror tidak digunakan sebagai augmentasi otomatis tanpa validasi BISINDO |
| Pemilihan | Macro-F1 validasi internal, jumlah parameter, dan latensi pada perangkat target; test tidak dipakai untuk memilih |

Delapan konfigurasi awal berasal dari dua arsitektur × dua hidden size × dua learning rate. Setelah konfigurasi dipilih, pengulangan tiga seed menunjukkan variasi optimasi, bukan tiga dataset independen. Urutan konfigurasi, budget, kriteria berhenti, seed rilis, dan identitas split disimpan sebelum test. Bila memakai seluruh training luar untuk fit akhir, jumlah epoch ditetapkan dari eksperimen internal sebelumnya; validation luar tetap untuk kebijakan penolakan. Mean pooling + MLP memakai pemisahan dan seed yang sama.

Ablation preprocessing dibatasi pada durasi asli dengan padding versus resampling 64 langkah; eksperimen tambahan dipicu oleh kesalahan kelas atau kegagalan ekstraksi, bukan pencarian tanpa batas. Pelatihan baru dibuka setelah seluruh 40 label terwakili dalam split yang sah. Semua metrik saat ini: [HASIL EKSPERIMEN: akan diisi]. Cara memperoleh: jalankan training/evaluasi berkonfigurasi tetap, simpan log per epoch, prediksi per sampel, confusion matrix, macro-F1, jumlah parameter, serta waktu inferensi.

Model rilis dipilih dari kandidat yang memenuhi batas layanan pada perangkat target. Bila perbedaan macro-F1 ≤0,01, preferensi pada model dengan biaya inferensi lebih rendah hanya digunakan setelah biaya tersebut diukur. Aturan ini dibekukan sebelum evaluasi akhir. Keputusan LSTM/GRU tetap belum memiliki pemenang empiris. Artefak rilis mencakup checkpoint, label map 40 kelas, skema/versi preprocessing, hash aset ekstraktor, seed, manifest split, threshold, serta versi dependensi; inferensi memakai mode evaluasi dan tanpa gradien.
````

**Revisi**

<a id="331-perancangan-model-pengenalan"></a>
### 3.3.1. Perancangan Model Pengenalan

Kandidat menerima `[batch,T,147]` beserta panjang sekuens, T≤112. LSTM dan GRU satu lapisan menjadi pembanding minimum dengan fitur/split yang sama; head memakai Dropout eksplisit dan linear 40 kelas. Kontrol mean pooling + MLP memeriksa manfaat urutan waktu. Segmenter otomatis memotong stream sebelum classifier; model tidak diminta menganggap setiap frame atau prefiks sebagai kata lengkap.

**Tabel 3.8. Parameter awal eksperimen dalam tenggat pendaftaran**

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

**Alasan:** Menyesuaikan eksperimen dengan 15 hari kerja tanpa mengklaim satu model terbaik atau hasil yang belum dijalankan.

## R40 Bab III §3.3.2 keputusan otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
UI menyediakan feedback kualitas dan progres selama capture, kemudian satu keputusan final. Prediksi kelas dari prefiks gerakan tidak dirilis pada tahap awal karena model dilatih pada gerakan lengkap. Jika prediksi prefiks kemudian diperlukan, model dan evaluasi prefix harus dirancang tersendiri. Pengguna dapat melaporkan hasil tidak sesuai pada semua tingkat confidence. Gangguan layanan tidak otomatis mendorong kontribusi video seolah menjadi masalah kosakata.
````

**Revisi**

UI menyediakan kualitas/progres live sementara segmenter mengumpulkan gerakan otomatis. Sesudah akhir gerakan terdeteksi, sistem menerbitkan satu keputusan final dan arm ulang setelah batas netral/gerakan baru. Menahan pose dan mengulang kata yang sama diuji terpisah. Classifier klip lengkap tidak langsung dipakai untuk menerbitkan prefiks berkala tanpa evaluasi. Pengguna selalu dapat melaporkan hasil tidak sesuai, termasuk pada confidence tinggi; error layanan mengarah ke retry, bukan otomatis ke kontribusi.

**Alasan:** Menjaga feedback live dan hasil berulang otomatis tanpa membiarkan commit setiap window/prefiks.

## R41 Bab III §3.4.1 arsitektur otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Satu percobaan memiliki batas awal–akhir eksplisit. Tahap awal hanya mengirim satu sekuens final; preview landmark dan kualitas diperbarui selama capture. Maksimum satu request aktif, timeout, pembatalan, dan nomor generasi percobaan membatasi pekerjaan tertunda. Hasil dari generasi lama diabaikan sebelum pembaruan UI atau penyimpanan event. Layanan temporal ditempatkan pada entrypoint tersendiri agar tidak memicu startup YOLO pada main.py lama; integrasi deployment dan batas konkurensi harus diukur.
````

**Revisi**

Kamera tetap live dan segmenter menetapkan batas awal–akhir kata otomatis. Setiap segmen memiliki attempt ID dan hanya satu keputusan final. Maksimum satu request aktif dan satu segmen tertunda menjadi batas awal; tidak ada antrean tak terbatas. Timeout, pembatalan dan nomor generasi kamera mencegah respons lama memperbarui sesi baru. Layanan temporal memakai entrypoint tersendiri agar startup tidak memuat YOLO legacy. Boundary waiting, antrean, inferensi dan render masuk pengukuran latensi pengguna.

**Alasan:** Mengganti mode percobaan manual dengan stream, segmentasi, dan bounded backlog.

## R42 Bab III KF-01

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
| KF-01 | Pengguna memulai/mengakhiri percobaan kamera dan memperoleh feedback kualitas serta progres temporal | Meiske |
````

**Revisi**

| KF-01 | Kamera mengenali kata berulang dengan segmentasi otomatis tanpa tombol per kata; feedback kualitas/progres, arm ulang dan kontrol kamera tersedia | Meiske |

**Alasan:** Kebutuhan fungsional harus mencerminkan pilihan otomatis pengguna.

## R43 Bab III UC-01

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
**Skenario UC-01:** prasyarat berupa sesi akun valid, kamera tersedia, dan model siap. Pengguna memulai percobaan, sistem mengumpulkan landmark, lalu pengguna mengakhiri gerakan atau mencapai batas waktu. Backend memvalidasi sekuens, menghasilkan keputusan, dan mengembalikan hasil final. Alternatifnya adalah penolakan izin, input tidak memadai, atau error layanan. Percobaan yang dibatalkan tidak boleh menghasilkan hasil baru pada UI.
````

**Revisi**

**Skenario UC-01:** pengguna mempunyai sesi valid, mengizinkan kamera, dan model siap. Kamera mengumpulkan landmark; sistem mendeteksi awal/akhir satu gerakan, mengirim segmen final, menampilkan keputusan dan menyimpan event sesuai kontrak. Sesudah jeda netral/gerakan baru, sistem otomatis siap untuk kata berikutnya termasuk label yang sama. Pose ditahan tidak menambah event. Alternatif ialah input buruk, izin/perangkat gagal, layanan gagal, atau backlog; masing-masing diberi feedback. Reset/navigasi membatalkan generasi agar respons lama tidak menambah hasil.

**Alasan:** Skenario end-to-end kini mencakup segmentasi dan pengulangan otomatis.

## R44 Bab III §3.4.4 UI otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Halaman pengenalan kata memuat preview kamera, panduan posisi, progres, kontrol mulai/selesai, hasil, serta pilihan ulangi atau kontribusi. Penampil kata mendukung label beberapa kata tanpa memecahnya menjadi karakter. State kamera, inferensi, dan error dibuat eksplisit agar pengguna tidak mengartikan error jaringan sebagai kegagalan makna isyarat.
````

**Revisi**

Halaman pengenalan memuat preview kamera live, panduan posisi/jeda, progres pengumpulan segmen, status pemrosesan, kata final, riwayat dan pilihan ulangi/kontribusi. Tidak ada tombol Mulai/Selesai setiap kata; kontrol kamera tetap tersedia. Kata beberapa suku/ungkapan menjadi satu token. Hasil UNRECOGNIZED menampilkan CTA kontribusi tanpa memindahkan halaman otomatis pada setiap skor rendah; tombol hasil tidak sesuai tetap ada pada prediksi diterima.

**Alasan:** Kebutuhan tanpa tombol per kata tidak menghapus kendali kamera atau pilihan pengguna saat handoff.

## R45 Bab I §1.6 loop dan peran

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Hubungan kedua modul menggunakan identitas peristiwa pengenalan, alasan kontribusi, dan versi model. Video kontribusi direkam secara khusus setelah persetujuan pengguna. Modul kontribusi juga dapat digunakan melalui menu mandiri sehingga tetap berfungsi ketika model temporal belum siap. Data yang disetujui tidak langsung mengubah kosakata model aktif; pelatihan dan penerapan model berikutnya dilakukan secara manual.
````

**Revisi**

Hubungan modul memakai identitas event, alasan kontribusi dan versi model. Pengguna memilih kontribusi dari hasil belum dikenali atau hasil tidak sesuai; kamera/worker pengenalan dihentikan dan recorder Bunga meminta consent serta rekaman baru. Setelah kandidat tersimpan, pengguna dapat kembali ke pengenalan. Kontribusi/approval tidak otomatis memperbarui bobot atau class index; retraining/evaluasi/rilis tetap manual. Ini loop interaksi dan data, bukan pembelajaran otomatis. Bunga tetap menangani modul kontribusi/kurasi dan pembahasan penilai/pemeraga tambahan; Meiske mendokumentasikan dasar label dan validitas evaluasi pengenal miliknya.

**Alasan:** Memenuhi harapan perpindahan fitur yang mulus tanpa klaim model langsung belajar setelah upload.

## R46 Bab III §3.5 evaluasi stream

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
<a id="36-rencana-implementasi-dan-pembekuan"></a>
````

**Revisi**

### Evaluasi pengenalan otomatis pada stream

Selain test klip 40 kelas, siapkan stream development dan stream test berbeda dengan anotasi awal/akhir kata dan jeda. Target awal sedikitnya 20 stream test sekitar lima kata, mencakup seluruh 40 kelas, pengulangan kata sama, tahan pose, idle, transisi, ungkapan, variasi tempo serta U-01–U-04. Angka ini rencana pengumpulan, bukan hasil. Stream sintetis berbasis held-out clips ditandai terpisah dari kamera nyata; semua turunan mewarisi split sumber.

Hitung event precision/recall/F1, missed-word rate, duplicate commits per jumlah kata rujukan, false commits saat idle, dan P50/P95 dari akhir gerakan beranotasi sampai render. Matching prediksi–rujukan satu-lawan-satu memakai label dan overlap segmen; kandidat IoU temporal ≥0,5 dibekukan sebelum test. Prediksi ekstra menjadi FP, kata tanpa prediksi benar menjadi FN. Target awal event precision/recall ≥80%, duplikasi ≤5% dan nol false commit pada interval idle yang diuji; ini target, bukan hasil atau jaminan nol risiko.

Latensi utama memasukkan waktu tunggu segmentasi/endpointing, bukan hanya saat API dipanggil. Target P95 ≤1.000 ms pada desktop/mobile yang dicatat tetap harus diuji. Semua hasil: [HASIL EKSPERIMEN: akan diisi], melalui replay beranotasi dan log kamera/event yang dipetakan pada jam monotonic browser. Tidak ada klaim generalisasi antar-pemeraga tanpa data orang baru.

<a id="36-rencana-implementasi-dan-pembekuan"></a>

**Alasan:** Akurasi klip tidak mengukur kesalahan boundary, duplikasi, kata terlewat atau latensi otomatis.

## R47 Bab III §3.6 tenggat

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Sasaran delapan minggu pada proposal dikaji ulang setelah metadata pemeraga dan akses penilai dikonfirmasi. Kekurangan pemeraga atau ketidaklayakan label menjadi alasan pengumpulan tambahan yang eksplisit. Test akhir tidak dipakai untuk tuning ulang. Jika model diubah sesudah test, rilis baru memerlukan protokol dan test yang tetap independen.
````

**Revisi**

Pendaftaran sidang diberikan pada 7 Desember 2026; tanggal pelaksanaan sidang belum diketahui. Dari 16 November tersedia 21 hari kalender atau 15 hari Senin–Jumat sebelum pendaftaran. Estimasi normal 33–44 hari kerja tidak muat. Target agresif kandidat produk 4 Desember, milestone dan risiko tersedia pada [plan 15 hari kerja](docs/Keputusan_Scope_Meiske_2026-11-16.md#plan-15-hari-kerja-menuju-7-desember). Transformer, auto-retraining, ekspor ZIP baru dan eksperimen luas tidak ditambahkan ke scope Meiske; segmentasi otomatis dan pengujian stream tetap wajib karena diminta pengguna. Jika milestone data/fitur/model/integrasi gagal, status dan risiko jadwal dinyatakan apa adanya.

**Alasan:** Tanggal pendaftaran pengguna menggantikan estimasi delapan minggu tanpa menjanjikan pekerjaan 33–44 hari selesai dalam 15 hari.

## R48 Bab IV §4.1 segmenter belum ada

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
| Landmark, training, checkpoint 40 kata, API words, word events |
````

**Revisi**

| Landmark, segmenter otomatis, training, checkpoint 40 kata, API words, word events |

**Alasan:** Penambahan kebutuhan bukan bukti bahwa fiturnya telah diimplementasikan.

## R49 Bab IV §4.2 klarifikasi data

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
| Identitas dan validitas semantik | Pemeraga/sesi/induk, asal/izin, dan kebenaran isyarat belum terverifikasi | Kolom UNKNOWN pada inventaris; memerlukan konfirmasi pemilik dan pemeriksa BISINDO |
````

**Revisi**

| Sumber, pemeraga dan label | Kaggle, satu pemeraga dan MIT menurut Meiske; versi unduhan/induk dan validitas linguistik belum diverifikasi | Klarifikasi pengguna 16 November; inventaris teknis awal tetap menyimpan UNKNOWN, bukan metadata yang dibuat-buat |

**Alasan:** Memisahkan audit teknis awal dari keterangan baru pengguna.

## R50 Bab IV §4.4 seed aktual

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
| LSTM vs GRU vs kontrol tanpa urutan | [HASIL EKSPERIMEN: akan diisi] | Simpan konfigurasi, log training, metrik tiga seed, jumlah parameter, dan biaya inferensi pada split yang sama |
````

**Revisi**

| LSTM vs GRU vs kontrol tanpa urutan | [HASIL EKSPERIMEN: akan diisi] | Simpan konfigurasi, log, jumlah seed yang benar-benar dijalankan, parameter dan biaya inferensi pada split yang sama |

**Alasan:** Tiga seed tidak diasumsikan selesai ketika cakupan eksperimen dipadatkan.

## R51 Bab IV §4.4 hasil otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
| Latensi kamera–API–render | [HASIL EKSPERIMEN: akan diisi] | Benchmark model asli, cold/warm terpisah, satu/dua pengguna, ≥100 percobaan per beban |
````

**Revisi**

| Segmentasi otomatis dan latensi akhir gerakan–render | [HASIL EKSPERIMEN: akan diisi] | Uji stream/kamera asli, kata sama berulang, pose ditahan, idle, event precision/recall, miss/duplikasi, endpointing dan desktop/mobile cold/warm |

**Alasan:** Menambahkan bukti yang diperlukan oleh kebutuhan otomatis berulang.

## R52 Bab V §5.1 sumber dan hasil

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Pada snapshot audit, Signify AI telah menyediakan fondasi alfabet dan sebagian alur kontribusi dataset. Inventaris lokal 40 kelas × 50 video terkonfirmasi secara teknis, tetapi validitas semantik, asal, keragaman pemeraga, serta split independen belum ditetapkan. Pipeline temporal dan hasil evaluasi 40 kosakata belum tersedia sehingga tujuan pengembangan dan target akurasi, penolakan, serta latensi belum dapat dinyatakan tercapai. Bukti kondisi ini disajikan pada Bab IV §4.1–4.4.
````

**Revisi**

Pada snapshot audit, Signify AI telah menyediakan fondasi alfabet dan sebagian alur kontribusi. Inventaris 40×50 video terkonfirmasi teknis. Klarifikasi Meiske menyatakan sumber Kaggle, MIT dan satu pemeraga; validitas linguistik, hubungan take/induk, split dan generalisasi ke orang baru belum dibuktikan. Model temporal, segmenter otomatis, serta hasil pengenalan 40 kelas/stream belum tersedia sehingga tujuan dan target akurasi, penolakan serta latensi belum dapat dinyatakan tercapai. Bukti pada Bab IV membedakan kode existing, hasil audit teknis dan keterangan pengguna.

**Alasan:** Kesimpulan diperbarui tanpa mengubah rancangan menjadi hasil implementasi.

## R53 Bab V §5.2 tindak lanjut

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Prioritas berikutnya ialah pemulihan metadata sumber/pemeraga, penilaian BISINDO, pilot keterbacaan landmark seluruh 40 kelas, dan eksperimen terkendali LSTM–GRU. Bila data hanya mencakup satu pemeraga atau representasi 2D tidak membedakan sebagian label, tambahkan data atau revisi fitur dan batasi klaim sesuai hasil. Penolakan berbasis skor tidak boleh dinyatakan sebagai deteksi universal isyarat asing. Saran akhir yang diturunkan dari kesalahan model dan pengalaman pengguna: [HASIL EKSPERIMEN: akan diisi], dengan merujuk analisis hasil pada Bab IV.
````

**Revisi**

Prioritas berikutnya ialah pencatatan versi/sumber Kaggle, hubungan take, split pada satu pemeraga, pilot landmark/segmenter, serta LSTM–GRU dan integrasi fallback. Penilaian linguistik dan kemungkinan pemeraga tambahan dibahas dengan Bunga; bila belum tersedia, laporan membatasi hasil pada data yang benar-benar diuji. Saran akhir dari kesalahan boundary, model, penolakan, latensi dan pengguna: [HASIL EKSPERIMEN: akan diisi], berdasarkan hasil Bab IV. Tidak ada kesimpulan bahwa model langsung belajar dari kontribusi.

**Alasan:** Menyesuaikan prioritas dengan sumber, scope dan tenggat terbaru.

## R54 Lampiran B pembaruan sumber

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
| OBS-04 | [Direktori baseline](data/bisindo_kata/raw_video), [manifest audit](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [decode audit](docs/audit-meiske-2026-11-15/decode_summary.json) | Inventaris dan pembacaan frame terverifikasi; asal, pemeraga, semantik, dan split belum terverifikasi |
````

**Revisi**

| OBS-04 | [Dataset Kaggle](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data), [inventaris](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [klarifikasi](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json) | Inventaris/decode terverifikasi; sumber Kaggle, satu pemeraga dan MIT berdasarkan keterangan Meiske; hubungan take/split dan linguistik belum diverifikasi |

**Alasan:** Menambahkan jejak bukti pengguna tanpa menimpa hasil pemeriksaan awal.

## R55 Abstrak sumber dan otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Signify AI merupakan aplikasi pengenalan alfabet BISINDO yang akan dikembangkan untuk memproses kosakata dinamis. Sistem awal belum menyediakan pengelolaan sekuens gerakan, hasil kata, serta tindak lanjut yang terintegrasi ketika gerakan belum dapat dikenali. Proyek Akhir ini bertujuan mengembangkan modul pengenalan 40 kosakata BISINDO dari kamera web sampai keluaran antarmuka melalui layanan inferensi temporal. Dataset awal berupa 2.000 video dalam 40 label akan diaudit dan dibagi berdasarkan kelompok sumber untuk mengurangi kebocoran data. Pendekatan yang direncanakan menggunakan landmark tangan dan tubuh bagian atas, normalisasi temporal, serta model Long Short-Term Memory. Pengembangan aplikasi meliputi pengelolaan kamera dan state percobaan, API sekuens, penampil kata dan keyakinan model, riwayat hasil, serta pemicu kontribusi data. Evaluasi akan mencakup akurasi, macro-F1, kesalahan per kelas, penerimaan dan penolakan prediksi, latensi akhir pengambilan gerakan hingga tampilan hasil, serta pengujian fungsional dan penerimaan pengguna. Luaran yang diharapkan adalah modul pengenalan kata yang dapat digunakan secara menyeluruh dan mengarahkan pengguna ke alur kontribusi saat diperlukan. Ruang lingkup dibatasi pada satu kata atau ungkapan per percobaan dan tidak mencakup penerjemahan percakapan bebas maupun pelatihan ulang otomatis.
````

**Revisi**

Signify AI merupakan aplikasi alfabet yang akan dikembangkan untuk pengenalan otomatis 40 kosakata BISINDO dari kamera desktop/mobile. Baseline eksternal Kaggle memuat 2.000 video pada 40 label dan satu pemeraga menurut pengamatan Meiske. Proyek merancang landmark tangan/tubuh, normalisasi, model temporal dengan pembanding LSTM–GRU, segmentasi otomatis dan pencegahan commit berulang tanpa tombol per kata. UI menyediakan feedback live, hasil/riwayat dan handoff atas pilihan pengguna ke recorder kontribusi Bunga. Evaluasi membedakan klasifikasi klip, penolakan isyarat asing/tidak lengkap, input buruk, error layanan, event pada stream serta latensi akhir gerakan–render. Hasil pengembangan temporal masih [HASIL EKSPERIMEN: akan diisi], diperoleh setelah implementasi dan pengujian pada data/perangkat yang dicatat. Klaim generalisasi antar-pemeraga menunggu data orang baru. Upload/kurasi kontribusi tidak otomatis melatih ulang model dan sistem tidak mengklaim menerjemahkan percakapan bebas.

**Alasan:** Menyelaraskan ringkasan dengan kebutuhan terbaru dan status hasil yang sebenarnya.

## R56 Bab III §3.5 sumber negatif

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Validation negatif dikumpulkan terpisah dari test negatif; untuk U-01 diperlukan ≥5 label lain pada validation sehingga target keseluruhan sedikitnya sepuluh label asing. Sumber, pemeraga, dan induk rekaman tidak melintasi subset. Potongan U-02 harus tetap mengikuti subset rekaman induk; beberapa potongan dari induk yang sama bukan percobaan independen. Jumlah di tabel merupakan rencana pengumpulan, bukan data yang telah tersedia. Gerakan non-isyarat diuji sebagai kelompok tambahan dan tidak digabung untuk memperbesar penolakan isyarat asing.
````

**Revisi**

Validation negatif dipisahkan dari test negatif; target U-01 memakai ≥5 label lain pada validation sehingga keseluruhan rencana mencakup sedikitnya sepuluh label asing. Take/induk dan turunannya tidak melintasi subset. Pemisahan pemeraga untuk negatif dilakukan hanya jika tersedia pemeraga berbeda; bila pemeraga sama, batas satu pemeraga tetap dilaporkan dan tidak dianggap signer-independent. Potongan U-02 mengikuti subset induk; beberapa potongan satu take bukan sampel independen. Jumlah aktual, sumber, pemeraga dan penilai dicatat; rencana pengumpulan tidak dianggap telah tersedia. Gerakan non-isyarat dilaporkan terpisah dari isyarat asing.

**Alasan:** Menghapus persyaratan signer-disjoint tersirat yang bertentangan dengan kondisi satu pemeraga dan ketersediaan orang baru yang belum dipastikan.

## R57 Bab III §3.5 dasar ground truth

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Evaluasi menguji kualitas pengklasifikasi, kebijakan penolakan, layanan, dan kegunaan secara terpisah. Model, preprocessing, split, label map, seed rilis, dan threshold dibekukan sebelum test. Semua hasil saat ini memakai [HASIL EKSPERIMEN: akan diisi]. Mock hanya membuktikan perilaku perangkat lunak; akurasi memakai model asli dan label yang telah diverifikasi.
````

**Revisi**

Evaluasi menguji pengklasifikasi, segmenter otomatis, rejection, layanan dan kegunaan secara terpisah. Model, fitur, split, seed rilis, parameter boundary/re-arm dan threshold dibekukan sebelum test. Hasil memakai [HASIL EKSPERIMEN: akan diisi]. Mock hanya membuktikan fungsi; evaluasi model memakai model asli dan label rujukan yang asalnya didokumentasikan. Pada baseline, label rujukan awal ialah label Kaggle; audit linguistik tidak dianggap selesai. Label stream nyata/gerakan tidak lengkap perlu penilai atau batas ketidakpastian yang dinyatakan eksplisit.

**Alasan:** Tidak menyatakan label telah diverifikasi secara linguistik ketika pemeriksa belum tersedia.

## R58 Bab III §3.5 benchmark otomatis

Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json

**Bagian asli**

````markdown
Benchmark memisahkan durasi gerakan, waktu ekstraksi, preprocessing/model/backend, jaringan, dan capture–render; inference_ms existing tidak dianggap sebagai latensi E2E. Jalankan sedikitnya 100 percobaan warm untuk masing-masing beban satu dan dua pengguna, catat cold start terpisah, P50/P95, error rate, payload, CPU/GPU/RAM, browser, dan jaringan. FPS kamera, FPS ekstraksi, serta frekuensi hasil final adalah ukuran berbeda. Tidak mengurangkan jam server dari jam browser.
````

**Revisi**

Benchmark utama mengukur akhir gerakan beranotasi sampai hasil dirender, termasuk endpointing, antrean, ekstraksi tersisa, preprocessing, model/backend dan jaringan. Komponen serta cold start dilaporkan terpisah; inference_ms existing bukan latensi E2E. Rencana sedikitnya 100 hasil kata warm pada tiap beban satu dan dua pengguna dijalankan pada perangkat desktop/mobile yang dicatat; jumlah aktual, P50/P95, error rate, payload, CPU/GPU/RAM dan browser dilaporkan. FPS kamera/ekstraksi dan frekuensi hasil kata berbeda. Timestamp anotasi/PTS dipetakan ke jam monotonic browser; jangan mengurangkan jam server dan browser yang tidak sinkron.

**Alasan:** Waktu menunggu akhir gerakan tidak boleh dikeluarkan dari metrik kecepatan otomatis.
