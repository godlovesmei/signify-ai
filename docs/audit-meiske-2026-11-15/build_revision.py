"""Generate a separate manuscript and an exact original/revision change log."""
import hashlib
import json
from pathlib import Path
import re

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[1]
SOURCE = ROOT / "LaporanProyekAkhir_Meiske_3312401001.md"
TARGET = ROOT / "LaporanProyekAkhir_Meiske_3312401001_Revisi_Audit.md"
original = SOURCE.read_text()
text = original
changes = []


def replace(old, new, chapter, reason):
    global text
    assert text.count(old) == 1, (chapter, old[:100], text.count(old))
    line = original.find(old)
    line = original[:line].count("\n") + 1 if line >= 0 else None
    text = text.replace(old, new)
    changes.append(dict(chapter=chapter, line=line, original=old, revision=new, reason=reason))


def section(start, end, new, chapter, reason):
    a = text.index(f'<a id="{start}"></a>')
    b = text.index(f'<a id="{end}"></a>', a)
    replace(text[a:b].rstrip(), new.strip(), chapter, reason)


replace("Proposal Proyek Akhir", "Draf Laporan Proyek Akhir setelah Audit", "Administratif",
        "Bab I–III menjadi perancangan; Bab IV hasil terverifikasi dan placeholder; Bab V kesimpulan yang dibatasi bukti.")

old = "Tim telah memiliki dataset mandiri berisi 40 label kosakata dengan 50 video per label, sehingga inventaris awal mencakup 2.000 video. Sebagian label merupakan ungkapan, seperti “Apa Kabar” dan “Terima Kasih”, yang diperlakukan sebagai satu kelas. Ketersediaan tersebut menjadi dasar pengembangan pengenalan kata dinamis. Akan tetapi, jumlah berkas belum membuktikan keterwakilan pemeraga, independensi sampel, ketepatan label, maupun kualitas setiap rekaman. Pemeriksaan metadata dan penyusunan protokol evaluasi tetap diperlukan. Inventaris tersebut juga merupakan data awal internal proyek, bukan dataset yang diklaim berasal dari publikasi ilmiah."
replace(old, """Inventaris workspace pada 15 November 2026 mengonfirmasi 40 direktori label, masing-masing 50 video MP4, sehingga tersedia 2.000 berkas dengan 2.000 hash SHA-256 berbeda. Pembacaan OpenCV berhasil memperoleh seluruh 142.023 frame sesuai jumlah sampel video pada header MP4. Dimensi hasil decode seluruh video ialah 400×300 piksel; durasi container yang terbaca dari header berkisar 1,493333–3,84 detik. Bukti tersimpan dalam [inventaris dataset](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [jumlah per kelas](docs/audit-meiske-2026-11-15/class_counts.csv), dan [hasil pembacaan frame](docs/audit-meiske-2026-11-15/decode_summary.json). Pemeriksaan ini merupakan audit teknis berkas, belum membuktikan kebenaran label BISINDO, asal rekaman, izin penggunaan, jumlah pemeraga, atau independensi video. Istilah dataset mandiri tetap memerlukan konfirmasi asal dan proses pengumpulan dari pemilik data.

Sebagian label merupakan ungkapan, misalnya “Apa Kabar” dan “Terima Kasih”, yang diperlakukan sebagai satu kelas. Modul temporal 40 kelas belum ditemukan pada inventaris kode audit; fondasi alfabet dan sebagian modul kontribusi sudah tersedia. Pengembangan yang belum dimulai pada ruang lingkup penulis ialah pipeline pengenal temporal dan integrasinya, bukan keseluruhan aplikasi Signify AI.""", "Bab I §1.1",
        "Mengonfirmasi jumlah dengan pemeriksaan nyata, membatasi klaim dataset mandiri, dan memperjelas status pengembangan.")

replace("3. Input berasal dari kamera web dengan awal–akhir percobaan eksplisit. Durasi awal 3–5 detik akan diperiksa terhadap karakteristik dataset agar gerakan tidak dipotong secara tidak tepat.",
        "3. Input pengenalan berasal dari kamera web dengan awal–akhir percobaan eksplisit dan satu hasil final sesudah gerakan selesai. Durasi baseline tidak dipaksa mengikuti policy recorder kontribusi 3–7 detik. Rancangan capture pengenalan dibatasi maksimum tujuh detik, dengan penghentian lebih awal setelah gerakan lengkap; kelayakan durasi dan kualitas diputuskan melalui pilot, bukan dengan menolak semua video di bawah tiga detik.",
        "Bab I §1.4", "Sebanyak 1.848 baseline memiliki durasi container di bawah tiga detik; policy kontribusi bukan policy impor baseline.")

replace("Rancangan model menggunakan LSTM ringan dan lapisan klasifikasi 40 kelas. Konfigurasi jumlah unit, regularisasi, dan pelatihan akan ditentukan melalui validasi. Tidak diperlukan usulan algoritma baru atau perbandingan banyak arsitektur untuk memenuhi tujuan pengembangan aplikasi.",
        """LSTM ringan menjadi kandidat utama untuk klasifikasi 40 kelas. GRU digunakan sebagai pembanding minimum dengan fitur, split, anggaran pencarian konfigurasi, dan perangkat evaluasi yang sama. Mean pooling landmark diikuti MLP menjadi kontrol yang mengabaikan urutan waktu untuk memeriksa manfaat representasi temporal. Perbandingan unit berulang pada penelitian Chung et al. tidak menentukan pemenang pada BISINDO lokal. Istilah terbaik hanya boleh digunakan dengan batas “di antara konfigurasi yang diuji” setelah hasil tersedia. [Chung et al. (2014)](https://arxiv.org/abs/1412.3555).

1D-CNN/TCN dapat menjadi pembanding tambahan bila baseline tidak memenuhi kebutuhan latensi atau pola kesalahan menunjukkan kebutuhan receptive field berbeda. Transformer tidak menjadi eksperimen wajib pada tahap awal karena manfaat tambahan pada data lokal belum terbukti dan menambah biaya pencarian konfigurasi. Keputusan prioritas ini merupakan pertimbangan rekayasa untuk inventaris 2.000 video dengan keragaman pemeraga yang belum diketahui. Hasil TCN pada tugas lain tidak dipindahkan menjadi klaim akurasi proyek. [Bai et al. (2018)](https://arxiv.org/abs/1803.01271).""",
        "Bab II §2.2.3", "Memberikan pembanding yang terjangkau dan dasar pemilihan model tanpa klaim keunggulan yang belum diuji.")

replace("Sekuens direpresentasikan sebagai matriks X ∈ R^(T×D), dengan T sebagai jumlah langkah waktu dan D sebagai jumlah fitur. Urutan waktu dipertahankan karena perubahan posisi merupakan bagian dari masukan pengenal kata. Mask validitas membedakan koordinat yang hilang dari nilai koordinat nol. Normalisasi dirancang konsisten antara pelatihan dan inferensi.",
        "Sekuens direpresentasikan sebagai X ∈ R^(T×D). Jumlah langkah T mengikuti durasi nyata setelah sampling timestamp. Mask observasi landmark membedakan koordinat hilang dari koordinat nol, sedangkan panjang sekuens dan mask padding membedakan langkah nyata dari tambahan untuk batching. Keduanya memiliki fungsi berbeda. Normalisasi dan urutan fitur harus identik pada training dan inferensi.",
        "Bab II §2.2.2", "Mask titik tidak otomatis menyelesaikan masalah padding atau frame hilang.")

replace("Dalam rancangan ini, confidence digunakan bersama margin dua skor tertinggi dan kualitas input untuk menentukan penerimaan hasil. Ambang ditetapkan memakai validation set. UI menyebutnya “keyakinan model”, sedangkan akurasi diperoleh dari evaluasi berlabel. Tombol pelaporan hasil tidak sesuai tetap tersedia karena penolakan berbasis ambang tidak menjamin semua isyarat di luar kosakata terdeteksi.",
        "Dalam rancangan ini, skor softmax maksimum, margin dua kelas tertinggi, serta kualitas input digunakan sebagai baseline keputusan penerimaan. Threshold dipilih pada data pengembangan yang mencakup contoh negatif. Pendekatan skor softmax merupakan baseline deteksi, bukan jaminan deteksi semua kosakata di luar model. Temperature scaling, bila dipakai, mengkalibrasi confidence pada data berlabel terpisah; kalibrasi tidak dengan sendirinya menjadi detektor isyarat asing atau gerakan tidak lengkap. UI memakai istilah keyakinan model dan menyediakan pelaporan manual. [Hendrycks dan Gimpel (2017)](https://arxiv.org/abs/1610.02136), [Guo et al. (2017)](https://proceedings.mlr.press/v70/guo17a.html).",
        "Bab II §2.2.4", "Memisahkan kalibrasi, klasifikasi selektif, deteksi kosakata asing, dan kualitas input.")

replace("| Dataset baseline mandiri | Inventaris internal: 40 label, masing-masing 50 video; total 2.000 video | Audit isi dan metadata; penyusunan manifest; training, validation, dan test sesuai kelompok sumber |",
        "| Dataset baseline lokal; asal pengumpulan perlu dikonfirmasi | Inventaris terverifikasi 15 November 2026: 40 label × 50 MP4; pembacaan frame OpenCV berhasil pada seluruh berkas | Audit semantik, sumber/izin, identitas pemeraga/sesi/induk, manifest dan split kelompok sebelum training |",
        "Bab III §3.1.1", "Mengganti inventaris yang semula hanya dilaporkan internal dengan bukti berkas; sumber tetap belum diketahui.")
replace("| Pengumpulan data baru | Belum terdapat alur kandidat video terkurasi | Recorder terpandu, validasi, koleksi pengguna, review, dan ekspor |",
        "| Pengumpulan data baru | Pada snapshot audit telah ada recorder, upload, validasi, koleksi, playback, dan review; endpoint ekspor ZIP belum ditemukan | Gunakan fondasi kontribusi yang tersedia; lengkapi kontrak sumber event dan ekspor pada tanggung jawab bersama/Bunga |",
        "Bab III §3.1.2", "Menyelaraskan perancangan dengan snapshot kode November tanpa mengklaim kontribusi individu penulis atas kode existing.")

section("321-audit-dan-pembagian-dataset-baseline", "322-ekstraksi-serta-normalisasi-fitur-temporal", """
<a id="321-audit-dan-pembagian-dataset-baseline"></a>
### 3.2.1. Audit dan Pembagian Dataset Baseline

Unit sampel ialah satu gerakan lengkap pada satu video sumber, bukan frame. Manifest awal hasil audit berisi path, label direktori, ukuran, hash, metadata header, dan hasil pembacaan frame. Jumlah per kelas tersedia pada [class_counts.csv](docs/audit-meiske-2026-11-15/class_counts.csv); kolom train/validation/test masih UNASSIGNED dan pemeraga masih UNKNOWN. Angka 50 per kelas menyatakan inventaris awal, bukan jumlah yang telah lolos penilaian semantik.

Sebelum training, manifest dilengkapi `video_id`, `canonical_label_id`, `signer_id`, `session_id`, `source_recording_id`, asal/prosedur pengumpulan, izin/consent, versi label, penilai, kelengkapan gerakan, status kelayakan, dan alasan pengecualian. Pemilik data mengonfirmasi apakah 50 berkas merupakan pengulangan independen atau potongan/turunan rekaman. Pemeriksa yang kompeten dalam BISINDO meninjau label dan variasi yang digunakan; konflik label diselesaikan serta dicatat. Setiap kelas memiliki rekap mentah, lolos, dikeluarkan, pemeraga, dan jumlah aktual per subset.

Proporsi sasaran ialah sekitar 70% training, 15% validation, dan 15% test. Ini sasaran distribusi, bukan pembagian 35/7,5/7,5 video per kelas. Kelompok dibangun sebagai komponen keterkaitan pemeraga, rekaman induk, dan duplikasi: semua klip, augmentasi, atau salinan dari pemeraga/induk yang sama tidak boleh melintasi subset pada protokol antar-pemeraga. Hash identik hanya mendeteksi duplikasi byte; kemiripan visual, hasil crop, transcode, dan pengulangan sumber diperiksa terpisah. Penggunaan group split tidak otomatis menjamin stratifikasi kelas maupun proporsi sampel. [Dokumentasi GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html).

Manifest split berversi menyimpan seed, daftar ID, alasan pengelompokan, checksum, dan jumlah per kelas/pemeraga. Pemeriksaan otomatis menegaskan irisan grup, rekaman induk, serta hash antarsubset kosong dan seluruh 40 kelas hadir pada setiap subset. Split dilakukan sebelum membuat window atau augmentasi; semua turunannya mewarisi subset induk. Statistik standardisasi yang dipelajari dihitung dari training saja. Proporsi boleh menyimpang untuk menjaga independensi; jumlah aktual wajib dilaporkan.

Training luar digunakan untuk optimasi. Pemilihan konfigurasi dan early stopping memakai holdout kelompok internal di dalam training; validation luar disimpan untuk kebijakan penolakan. Jika kalibrasi confidence diaktifkan, validation dibagi lagi menurut kelompok menjadi bagian kalibrasi dan pemilihan threshold atau memakai prosedur out-of-fold yang ditetapkan sebelum eksperimen. Test tetap terkunci sampai seluruh keputusan dibekukan.

Apabila identitas pemeraga tidak dapat dipulihkan, hasil tidak boleh disebut signer-independent. Bila hanya satu pemeraga tersedia, gunakan pemisahan sesi/induk sebagai evaluasi pada pemeraga yang tersedia dan kumpulkan pemeraga baru untuk klaim generalisasi. Bila semua kelas tidak dapat terwakili dengan pemisahan yang sah, pengumpulan tambahan menjadi prasyarat; jangan memecah grup hanya untuk memaksakan rasio.
""", "Bab III §3.2.1", "Menjawab validitas sumber, jumlah aktual per kelas, independensi signer/video, dan pemisahan pemilihan model dari test.")

section("322-ekstraksi-serta-normalisasi-fitur-temporal", "323-validasi-dan-penyiapan-kandidat-ekspansi", """
<a id="322-ekstraksi-serta-normalisasi-fitur-temporal"></a>
### 3.2.2. Ekstraksi serta Normalisasi Fitur Temporal

Rancangan pertama memakai 21 landmark setiap tangan dan tujuh titik tubuh: hidung, bahu kiri/kanan, siku kiri/kanan, serta pergelangan kiri/kanan. Masing-masing titik memiliki x, y, dan mask observasi sehingga D=147. Ini skema usulan; kode ekstraktor dan bobot temporal belum tersedia pada snapshot audit. Model MediaPipe, runtime, urutan titik, threshold deteksi/tracking, dan aturan handedness dipin serta diberi checksum. MediaPipe menyediakan landmark dan handedness; pengenalan kosakata tetap menjadi tugas model temporal. [Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Python), [Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Python).

Ekstraksi offline dan kamera memakai aset serta konfigurasi yang sama. Jalur batch lokal di browser/headless diutamakan untuk mengurangi perbedaan runtime; bila Python digunakan untuk training, kesetaraan terhadap keluaran ekstraktor web harus diuji pada fixture video yang sama. State tracker direset pada setiap video/percobaan. Citra input mempertahankan rasio aspek; preview mirror tidak mengubah piksel masukan. Slot kiri/kanan memakai identitas anatomis dengan uji pada tangan bersilang, kehilangan deteksi, dan mirror. Rekaman kontribusi yang secara fisik di-mirror memerlukan metadata orientasi sebelum dipakai sebagai data training.

Koordinat ternormalisasi citra dikonversi ke piksel dengan u=(xW,yH), menggunakan dimensi frame asli W,H. Pusat c ialah median titik tengah kedua bahu pada frame dengan bahu valid; skala s ialah median jarak antara kedua bahu pada frame tersebut. Untuk setiap titik, p=(u−c)/max(s,ε), dengan ε hanya pelindung numerik yang berversi. Apabila jumlah bahu valid atau skalanya tidak memadai, input dinyatakan tidak layak. Pusat/skala tetap sepanjang satu klip agar lintasan tangan terhadap tubuh tidak dihapus oleh pemusatan per tangan/per frame. Statistik lintas sampel, jika ditambahkan, hanya dipelajari dari training.

Sampling usulan ialah grid timestamp 15 Hz pada durasi nyata, maksimum tujuh detik. Tidak dilakukan pemanjangan semua gerakan menjadi 64 langkah. Jumlah T bervariasi; batch memakai padding hingga T_max=112 dan `lengths`/mask waktu terpisah. LSTM/GRU harus mengabaikan padding, misalnya melalui packed sequence; mask observasi titik saja tidak melakukan hal ini. Konfigurasi resampling tetap 64 langkah dijadikan ablation terbatas untuk menguji apakah pemadatan waktu membantu pada data lokal. [PyTorch 2.12 packed sequence](https://docs.pytorch.org/docs/2.12/generated/torch.nn.utils.rnn.pack_padded_sequence.html).

Frame kamera yang terlewat dan landmark yang gagal dideteksi dicatat terpisah menggunakan timestamp. Interpolasi hanya untuk celah pendek dengan kedua ujung teramati pada identitas titik yang sama; usulan batas awal 200 ms diuji pada pilot. Mask observasi tetap nol pada titik hasil imputasi dan jejak imputasi disimpan. Celah panjang tidak diisi ulang dengan frame terakhir; koordinat hilang diberi nol dan mask nol. Kualitas dihitung dari observasi asli agar interpolasi tidak menyamarkan kegagalan ekstraksi. Tidak ada syarat kedua tangan harus selalu terlihat karena sebagian isyarat menggunakan satu tangan.

Kandidat gate awal untuk pilot: bahu valid pada sedikitnya 80% waktu sampling dan sedikitnya satu tangan teramati pada 70% langkah percobaan, tanpa gap semua tangan lebih dari 200 ms di interval gerak. Angka ini usulan operasional, belum threshold teruji; pengaruhnya pada isyarat sah yang mengandung oklusi wajib diperiksa. Gate kualitas tidak membuktikan gerakan lengkap secara semantik. Pemeriksaan ahli pada seluruh 40 kelas menentukan apakah fitur 2D dan titik wajah yang terbatas mencukupi. Jika kedalaman, bentuk wajah, atau hubungan antartangan diperlukan, revisi representasi diuji konsisten; fitur z dari tangan dan pose tidak digabung seolah memiliki origin/skala global yang sama.

Baseline 400×300 dan video singkat tidak ditolak hanya karena tidak memenuhi policy kontribusi baru. Pembesaran citra tidak dinyatakan memulihkan detail yang hilang. Pilot harus mencatat kegagalan landmark per kelas dan per sumber resolusi; apabila detail tidak mencukupi, pengumpulan ulang lebih tepat daripada mengklaim kualitas meningkat melalui upscale.
""", "Bab III §3.2.2", "Mendefinisikan kontrak fitur, rumus normalisasi, timestamp, padding, dan penanganan observasi hilang berdasarkan karakteristik baseline yang nyata.")

replace("Recorder menggunakan countdown tiga detik dan target rekaman empat detik dalam rentang 3–5 detik. Pengguna melihat playback, dapat mengulang, dan mengirim hanya setelah menyetujui pemanfaatan data. Format awal yang direncanakan ialah MP4 atau WebM sesuai kemampuan browser dan decoder yang diuji.",
        "Recorder kontribusi yang ada menggunakan countdown tiga detik, preview/playback, rekam ulang, serta persetujuan sebelum upload. Migrasi 12 November 2026 membatasi policy aktif menjadi 3–7 detik. Nilai resolusi, ukuran, MIME, dan versi policy dibaca dari konfigurasi aktif; keberadaan migrasi tidak membuktikan penerapannya pada layanan remote. Aturan impor baseline dan capture pengenalan ditetapkan terpisah dari recorder kontribusi.",
        "Bab III §3.2.3", "Menyelaraskan durasi dengan migrasi dan memisahkan policy data lama dari kontribusi baru.")

section("331-perancangan-model-pengenalan", "332-keputusan-hasil-dan-penanganan-ketidakpastian", """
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
""", "Bab III §3.3.1", "Menjabarkan strategi pelatihan, alasan parameter, baseline pembanding, dan prosedur pemilihan yang tidak memakai test.")

section("332-keputusan-hasil-dan-penanganan-ketidakpastian", "333-hubungan-model-dengan-dataset-ekspansi", """
<a id="332-keputusan-hasil-dan-penanganan-ketidakpastian"></a>
### 3.3.2. Keputusan Hasil dan Penanganan Ketidakpastian

Urutan keputusan ialah validasi kontrak, pemeriksaan kualitas, kesiapan layanan, lalu klasifikasi sekuens lengkap. Input yang gagal kualitas menghasilkan INVALID_INPUT. Layanan gagal menghasilkan error operasional tersendiri, bukan UNRECOGNIZED. Untuk input layak, `RECOGNIZED = final AND p1≥τ AND (p1−p2)≥δ`; selain itu UNRECOGNIZED. Status tersebut berarti belum dapat dikenali memadai, bukan pembuktian bahwa isyarat berada di luar 40 kelas.

Kandidat threshold awal untuk validasi: τ dalam {0,50;0,60;0,70;0,80;0,90;0,95;0,98;0,99}, δ dalam {0;0,05;0,10;0,15;0,20;0,30}. Nilai akhir τ dan δ: [HASIL EKSPERIMEN: akan diisi]. Cara memperoleh: hitung keputusan pada validation baseline dan negatif terpisah, pilih pasangan yang memaksimalkan baseline diterima-benar dengan syarat FAR luar kosakata ≤10%, penolakan gerakan tidak lengkap ≥90%, FRR baseline valid ≤15%, dan precision hasil diterima ≥90%. Syarat ini merupakan target operasional usulan, bukan hasil atau standar universal.

Jika tidak ada pasangan yang memenuhi syarat, laporkan ketidaklayakan baseline penolakan. Perbaiki data dan/atau uji head penolakan/kelengkapan dengan negatif training yang terpisah; jangan menyesuaikan threshold pada test. Satu kelas tambahan bernama unknown tidak dianggap mewakili seluruh isyarat asing. Gerakan terpotong yang berkualitas visual baik dapat tetap menghasilkan skor tinggi; keberhasilan deteksinya harus dibuktikan pada skenario khusus.

UI menyediakan feedback kualitas dan progres selama capture, kemudian satu keputusan final. Prediksi kelas dari prefiks gerakan tidak dirilis pada tahap awal karena model dilatih pada gerakan lengkap. Jika prediksi prefiks kemudian diperlukan, model dan evaluasi prefix harus dirancang tersendiri. Pengguna dapat melaporkan hasil tidak sesuai pada semua tingkat confidence. Gangguan layanan tidak otomatis mendorong kontribusi video seolah menjadi masalah kosakata.
""", "Bab III §3.3.2", "Membuat threshold dapat dipilih secara empiris serta memisahkan empat jenis keadaan dan risiko prefiks.")

replace("Satu percobaan kamera memiliki batas awal–akhir eksplisit. Prediksi sementara dapat diminta secara berkala, tetapi hanya hasil final yang disimpan. Maksimum satu request aktif per percobaan mencegah antrean berlebih. Respons disertai identitas percobaan dan nomor urut agar respons lama tidak menimpa tampilan terbaru.",
        "Satu percobaan memiliki batas awal–akhir eksplisit. Tahap awal hanya mengirim satu sekuens final; preview landmark dan kualitas diperbarui selama capture. Maksimum satu request aktif, timeout, pembatalan, dan nomor generasi percobaan membatasi pekerjaan tertunda. Hasil dari generasi lama diabaikan sebelum pembaruan UI atau penyimpanan event. Layanan temporal ditempatkan pada entrypoint tersendiri agar tidak memicu startup YOLO pada main.py lama; integrasi deployment dan batas konkurensi harus diukur.",
        "Bab III §3.4.1", "Menghindari ketidakcocokan prefiks, commit terlambat, dan ketergantungan startup YOLO yang ada.")

replace("| KF-05 | Pengguna merekam 3–5 detik dengan panduan, melihat preview, mengulang, dan mengirim | Bunga |",
        "| KF-05 | Pengguna merekam kontribusi sesuai policy aktif 3–7 detik, melihat preview, mengulang, dan mengirim | Bunga |",
        "Bab III §3.4.2", "Menyelaraskan kebutuhan recorder dengan migrasi terbaru.")
replace("Kurator menggunakan hak `admin` untuk memeriksa kandidat dan mengekspor dataset; role ditetapkan oleh pengelola tepercaya.",
        "Pada skema terbaru kurator menggunakan `profiles.role='curator'`, yang ditetapkan operator tepercaya. Hak admin aplikasi tidak otomatis memberi hak kurasi. Penugasan ini merupakan otorisasi aplikasi, bukan bukti kompetensi BISINDO; kompetensi pemeriksa ditetapkan dalam protokol penelitian. Endpoint ekspor masih perlu dikembangkan.",
        "Bab III §3.4.3", "Migrasi curator_profile_role mengganti model izin lama; otorisasi berbeda dari validitas penilaian bahasa.")

replace("Kontrak temporal mengirim landmark mentah `[N,49,2]`, mask `[N,49]`, timestamp naik ketat, ukuran frame, serta identitas skema/model. Backend melakukan normalisasi dan resampling sesuai kontrak training. Rancangan awal membatasi 150 frame dan body 512 KiB; final yang diulang menggunakan identitas percobaan yang sama sehingga tidak menambah event baru.",
        "Kontrak temporal usulan mengirim landmark mentah `[N,49,2]`, mask observasi `[N,49]`, timestamp relatif naik ketat, ukuran frame asli, orientasi, extractor/feature/model version, attempt_id, dan penanda final. Rancangan awal membatasi N≤150 dan body 512 KiB, lalu backend melakukan normalisasi serta sampling 15 Hz hingga T≤112. Nilai nonfinite, dimensi salah, timestamp mundur, versi tidak cocok, dan payload melebihi batas ditolak sebelum model. Idempotensi menggunakan UNIQUE(user_id,attempt_id), hash payload, dan konflik 409 bila ID sama berisi input berbeda. Retry identik menghasilkan event yang sama. Server mengambil user_id dari JWT, bukan body.",
        "Bab III §3.4.5", "Membuat dimensi mentah berbeda jelas dari tensor model dan mengikat idempotensi pada identitas pengguna/payload.")

api_start = text.index("| Layanan | Endpoint usulan | Masukan/keluaran pokok |")
api_end = text.index("\n\nKontrak temporal usulan", api_start)
replace(text[api_start:api_end], """| Layanan | Endpoint dan status pada snapshot | Masukan/keluaran pokok |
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
| Ekspor | Usulan `POST /api/v1/dataset-exports` dan `GET /api/v1/dataset-exports/{id}` | Skema metadata ada; worker ZIP/manifest dan endpoint belum ditemukan |""",
        "Bab III §3.4.5 tabel API", "Membedakan endpoint yang benar-benar tersedia dari rancangan, termasuk nama route review dan playback aktual.")

replace("Kontrak kontribusi menggunakan idempotency key untuk mencegah upload ganda akibat retry.",
        "Kontrak kontribusi existing menggunakan `recognition_event_id`, sedangkan istilah `source_event_id` pada rancangan harus dipetakan secara eksplisit ke field tersebut. Pada snapshot audit schema menerima UUID opsional tetapi belum memeriksa keberadaan/kepemilikan event temporal; recorder saat ini hanya mengirim label dan consent. Integrasi harus memverifikasi event milik pengguna di server, menyelaraskan versi model/alasan pada kontrak, dan menambah relasi setelah tabel event tersedia. Kontribusi mandiri tetap memakai nilai NULL. Kontrak kontribusi menggunakan idempotency key untuk mencegah upload ganda akibat retry.",
        "Bab III §3.4.5", "Menutup celah antara narasi sumber event, field API yang sudah ada, dan integrasi yang belum dibuat.")

replace("| `vocabulary_labels` | ID, nama kanonis, normalized key, penanda baseline | Digunakan model map dan kandidat; label baru tidak otomatis masuk model aktif |",
        "| `dataset_labels` existing dan label map model | ID, nama kanonis, normalized key, penanda baseline | Katalog existing digunakan ulang melalui pemetaan 40 class index; tidak membuat katalog vocabulary_labels duplikat tanpa kebutuhan yang terbukti |",
        "Bab III §3.4.6", "Skema aktual menggunakan dataset_labels; identitas katalog perlu dipetakan, bukan disamakan dengan class index.")
replace("| `dataset_candidates` | Pemilik, label usulan/final, objek, hash, metadata, consent, pemeraga/sesi samaran, status, reviewer/catatan, version, deleted_at | Merujuk event secara opsional; perubahan review dibatasi pada status `PENDING` |",
        "| `dataset_contributions` existing | Pemilik, label, objek, hash, metadata, consent, signer_pseudonym, recording_session_id, status, revision, deleted_at | recognition_event_id opsional; migrasi existing menyediakan audit review. Workflow review ulang harus mengikuti RPC/revisi aktual, bukan diasumsikan hanya PENDING |",
        "Bab III §3.4.6", "Menyelaraskan nama entitas/field dan aturan review dengan skema yang sudah diimplementasikan.")

section("35-evaluasi-hasil", "bab-iv-rencana-implementasi-dan-pengujian-modul-pengenalan-kata", """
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
""", "Bab III §3.5–3.6", "Memindahkan seluruh rancangan evaluasi, pengujian penolakan, jadwal, dan target dari Bab IV ke Bab III.")

section("bab-iv-rencana-implementasi-dan-pengujian-modul-pengenalan-kata", "daftar-pustaka", """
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
""", "Bab IV dan Bab V", "Bab IV hanya memuat implementasi/audit yang terverifikasi dan placeholder; Bab V baru ditambahkan tanpa menyimpulkan target tercapai.")

replace("| OBS-02 | [Endpoint FastAPI lama](apps/backend/app/api/v1/endpoints/translation.py) | API lama menerima citra tunggal; API temporal dan kandidat merupakan usulan baru |",
        "| OBS-02 | [Endpoint gambar](apps/backend/app/api/v1/endpoints/translation.py), [endpoint dataset](apps/backend/app/api/v1/endpoints/dataset.py) | API gambar ada; API kandidat sudah ada pada snapshot November; API temporal belum ditemukan |",
        "Lampiran B", "Observasi September diperbarui dengan kondisi November dan batas produksi tetap eksplisit.")
replace("| OBS-04 | [Direktori video baseline](data/bisindo_kata/raw_video) | Inventaris 40 label × 50 video; kualitas isi serta metadata pemeraga masih memerlukan audit |",
        "| OBS-04 | [Direktori baseline](data/bisindo_kata/raw_video), [manifest audit](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [decode audit](docs/audit-meiske-2026-11-15/decode_summary.json) | Inventaris dan pembacaan frame terverifikasi; asal, pemeraga, semantik, dan split belum terverifikasi |",
        "Lampiran B", "Menautkan bukti yang dapat diperiksa ulang.")
replace("Tanggal observasi: 19 September 2026. Informasi implementasi pada lampiran ini berasal dari workspace lokal, bukan pemeriksaan layanan produksi.",
        "Observasi awal dilakukan 19 September 2026 dan diperbarui melalui audit workspace 15 November 2026. Informasi implementasi pada lampiran ini berasal dari workspace lokal, bukan pemeriksaan layanan produksi.",
        "Lampiran B", "Mempertahankan tanggal historis dan mencatat tanggal snapshot audit terbaru.")

replace("Validasi backend mencakup ukuran maksimum 20 MiB, kesesuaian ekstensi–MIME–container, keterbacaan stream, durasi hasil decode, dan resolusi. Batas awal resolusi ialah sisi pendek minimal 480 piksel dan sisi panjang maksimal 1.920 piksel setelah memperhitungkan rotasi. FPS dan timestamp diperiksa sebagai metadata sekuens; sumber dengan frame rate berubah tidak langsung dianggap rusak. Konfigurasi final ditetapkan setelah pilot dan digunakan konsisten pada UI, API, serta kasus uji.",
        "Backend existing menentukan container dan MIME dari isi media melalui probe, kemudian memeriksa whitelist policy, resolusi/rotasi, serta durasi dan timestamp hasil decoding. Ekstensi atau MIME browser tidak dijadikan bukti kebenaran konten; file bernama menyesatkan tetap dinilai berdasarkan isinya. Usulan awal policy kontribusi adalah maksimum 20 MiB, sisi pendek minimal 480 piksel, dan sisi panjang maksimal 1.920 piksel. Angka ukuran/resolusi tersebut merupakan rancangan yang perlu dikonfirmasi terhadap policy aktif, bukan nilai produksi yang telah diperiksa dalam audit. Format variabel frame rate tidak otomatis dianggap rusak; metadata hasil decode menentukan kelayakan. Policy impor baseline tetap terpisah.",
        "Bab III §3.2.3 validasi konten", "Kode menilai isi media dan policy, bukan kecocokan ekstensi pengguna; angka konfigurasi remote belum diverifikasi.")
replace("Kesalahan dibedakan antara ukuran berlebih (413), format tidak didukung (415), data tidak valid (422), konflik versi (409), dan layanan tidak siap (503). Batas durasi final ditetapkan dalam konfigurasi bersama.",
        "Kode error dibedakan per layanan dan kontraknya diuji. API dataset existing memakai 413 untuk ukuran, 422 untuk konten/container/resolusi/durasi tidak valid, 409 untuk konflik, dan 503 untuk layanan tidak tersedia. API temporal baru menetapkan error schema/versi sesuai kontrak; status 415 tidak diklaim sudah dipakai API dataset. Policy kontribusi aktif berversi, sedangkan durasi capture pengenalan ditetapkan terpisah.",
        "Bab III §3.4.5 kode error", "Menyelaraskan error yang sudah ada dengan implementasi dan tidak menganggap status usulan telah tersedia.")

# Incorporate the user's explicit data, deadline and automatic-recognition requirements.
from clarification_revision import apply_clarifications
text, clarified_changes = apply_clarifications(text)
changes.extend(clarified_changes)

# Add new primary references without altering the existing bibliography entries.
at = '<a id="lampiran"></a>'
refs = """Chung, J., Gulcehre, C., Cho, K., & Bengio, Y. (2014). *Empirical evaluation of gated recurrent neural networks on sequence modeling*. [Naskah penulis](https://arxiv.org/abs/1412.3555).

Bai, S., Kolter, J. Z., & Koltun, V. (2018). *An empirical evaluation of generic convolutional and recurrent networks for sequence modeling*. [Naskah penulis](https://arxiv.org/abs/1803.01271).

Hendrycks, D., & Gimpel, K. (2017). *A baseline for detecting misclassified and out-of-distribution examples in neural networks*. ICLR. [Naskah penulis](https://arxiv.org/abs/1610.02136).

Dokumentasi implementasi yang diakses 15 November 2026: [MediaPipe Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Python), [MediaPipe Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Python), [PyTorch 2.12 packed sequence](https://docs.pytorch.org/docs/2.12/generated/torch.nn.utils.rnn.pack_padded_sequence.html), dan [scikit-learn GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html). Versi runtime yang benar-benar dipakai akan dicatat pada manifest model.

"""
text = text.replace(at, refs + at)

# Number tables in their final order, including the new training design table.
text = re.sub(r'<a id="tabel-\d+-\d+"></a>\n', "", text)
table_counters = {}
def number_table(match):
    chapter, title = match.group(1), match.group(3)
    table_counters[chapter] = table_counters.get(chapter, 0) + 1
    number = table_counters[chapter]
    return f'<a id="tabel-{chapter}-{number}"></a>\n**Tabel {chapter}.{number}. {title}**'
text = re.sub(r'\*\*Tabel (\d+)\.(\d+)\. ([^\n]+?)\*\*', number_table, text)

# Regenerate navigational matter from the final manuscript rather than keeping
# references to the former proposal-only Chapter IV tables.
toc = []
for anchor, heading in re.findall(r'<a id="([^"]+)"></a>\n(#{1,2} [^\n]+)', text):
    title = heading.lstrip("# ")
    if title == "DAFTAR ISI":
        continue
    toc.append(("  " if heading.startswith("## ") else "") + f"- [{title}](#{anchor})")
a = text.index('<a id="daftar-isi"></a>')
b = text.index('<a id="daftar-tabel"></a>', a)
text = text[:a] + '<a id="daftar-isi"></a>\n# DAFTAR ISI\n\n' + "\n".join(toc) + "\n\n" + text[b:]
a = text.index('<a id="daftar-tabel"></a>')
b = text.index('<a id="daftar-gambar"></a>', a)
captions = re.findall(r'\*\*(Tabel \d+\.\d+\. [^\n]+?)\*\*', text[b:])
tables = []
for caption in captions:
    number = re.search(r'Tabel (\d+)\.(\d+)\.', caption)
    tables.append(f'- {caption}')
text = text[:a] + '<a id="daftar-tabel"></a>\n# DAFTAR TABEL\n\n' + "\n".join(tables) + "\n\n" + text[b:]

text = text.replace("penekanan tanggung jawab, rencana implementasi, serta bukti pengujian", "penekanan tanggung jawab, perancangan, serta bukti pengujian")
text = re.sub(r" +\n", "\n\n", text)
TARGET.write_text(text)
(OUT / "changes.json").write_text(json.dumps(changes, ensure_ascii=False, indent=2) + "\n")
log = ["# Revisi per bab laporan Meiske", "", "Naskah asli dipertahankan. Semua lokasi asli merujuk file LaporanProyekAkhir_Meiske_3312401001.md pada snapshot audit. Perubahan administratif daftar isi/tabel mengikuti struktur akhir.", ""]
for i, c in enumerate(changes, 1):
    location = c.get("source") or f'Lokasi naskah asli: baris {c["line"] or "struktur baru"}.'
    log.extend([f'## R{i:02d} {c["chapter"]}', "", location, "", "**Bagian asli**", "", "````markdown", c["original"], "````", "", "**Revisi**", "", c["revision"], "", "**Alasan:** " + c["reason"], ""])
(OUT / "revisi-per-bab.md").write_text("\n".join(log))
assert hashlib.sha256(SOURCE.read_bytes()).hexdigest() == "7b9a382869e04a455848768d2e2a2cb9330a15787fc096901be1f64167d17040"
print(f"Created {TARGET.name}; {len(changes)} documented changes; original unchanged")
