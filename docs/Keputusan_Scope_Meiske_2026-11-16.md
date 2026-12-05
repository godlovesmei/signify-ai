# Keputusan scope dan rencana Meiske sebelum pendaftaran sidang

> Perkembangan setelah keputusan scope ini: lihat
> [implementasi backend dan run GPU 17 November](Implementasi_Backend_Temporal_Meiske_2026-11-17.md).
> Pernyataan kondisi kode di bawah merupakan snapshot sebelum implementasi tersebut.

Target produk Meiske ialah pengenalan otomatis 40 kata dari kamera desktop/mobile, umpan balik visual, dan perpindahan ke kontribusi Bunga ketika diperlukan. Tidak ada tombol Mulai/Selesai untuk setiap kata. Tanggal yang diberikan ialah **pendaftaran sidang 7 Desember 2026**, bukan tanggal pelaksanaan sidang. Dari 16 November tersedia 21 hari kalender atau 15 hari Senin–Jumat sebelum tanggal tersebut. Estimasi audit sebelumnya 33–44 hari kerja tidak muat pada periode ini; plan berikut adalah target minimum yang agresif, bukan janji seluruh risiko model akan terselesaikan.

Keputusan pengguna dan asal keterangannya tersimpan dalam [klarifikasi 16 November](audit-meiske-2026-11-15/clarifications_2026-11-16.json). Kondisi implementasi tetap mengikuti [audit kode](Audit_Revisi_Plan_TA_Meiske_2026-11-15.md): segmentasi dan model temporal belum menjadi fitur yang sudah tersedia.

## Data dan batas evaluasi

Dataset berasal dari [Kaggle BISINDO 40 Kata mp4](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data), akun `anggiyohanespardede`, menurut Meiske. Istilah dataset mandiri pada naskah lama dikoreksi menjadi dataset eksternal. Meiske mengamati satu pemeraga pada 2.000 video. Ini dasar pembatasan evaluasi menjadi **satu pemeraga**, bukan bukti kemampuan pada pemeraga baru. Pencocokan versi unduhan lokal, tanggal download, dan hubungan rekaman induk belum tersedia.

Meiske menyebut bagian License berisi **MIT**. Teks pada [tautan MIT yang diberikan](https://www.mit.edu/~amini/LICENSE.md) berhasil dibaca; izin penggunaan disertai kewajiban mempertahankan pemberitahuan hak cipta dan lisensi untuk materi yang dicakup ketika disalin/didistribusikan. Nama pemegang copyright pada contoh teks tersebut tidak dijadikan identitas pembuat video. Catat akun/sumber Kaggle serta pemberitahuan yang menyertai unduhan. Metadata lisensi pada halaman Kaggle belum berhasil dibaca secara independen; status ini berbeda dari keterangan MIT yang telah diberikan Meiske. [Dokumentasi Kaggle](https://www.kaggle.com/docs/datasets) membedakan visibilitas dataset dari lisensinya.

Contoh pengulangan independen: seseorang merekam isyarat Makan, berhenti, lalu memperagakannya kembali pada take lain. Contoh turunan: satu take Makan dipotong menjadi beberapa klip, di-crop, diubah FPS/kecepatan, atau ditranscode menjadi file baru. Hash file berbeda belum membuktikan take berbeda. Semua turunan satu take harus berada di subset yang sama; frame/window bukan unit pembagian data.

Gunakan target sekitar 70/15/15 berdasarkan grup rekaman/duplikasi, dengan jumlah aktual setiap kelas dilaporkan. Jika seluruh 50 video per kelas memang take terpisah, 35/7/8 adalah contoh target bilangan bulat (70/14/16), bukan split yang sudah dibuat. Nomor file tidak diperlakukan sebagai identitas sesi. Jika asal induk tidak dapat dipulihkan sepenuhnya, jelaskan tingkat pemeriksaan dan jangan menyatakan bebas leakage secara mutlak. Test dikunci sebelum tuning; augmentasi hanya dilakukan sesudah split dan mewarisi subset induk.

Bunga tetap menangani kontribusi, kurasi, dan koordinasi pemeriksa/pemeraga tambahan yang akan dibahas bersama. Meiske memakai label sumber sebagai label rujukan eksperimen awal dan tetap melaporkan asal label serta keterbatasannya. Audit linguistik atau klaim kecocokan BISINDO tidak diasumsikan selesai hanya karena folder memiliki nama kelas. Ketersediaan penilai tidak menghalangi prototipe teknis, tetapi hasil prototipe tidak ditingkatkan menjadi bukti validitas linguistik. Jika pemeraga baru belum tersedia, jangan menjanjikan keandalan untuk semua pengguna; desktop/mobile menyatakan jenis perangkat, bukan keberagaman orang.

## Pengertian real time dan rancangan otomatis

Kamera hidup terus setelah izin awal. Sistem mendeteksi gerakan satu kata, membentuk segmen secara otomatis, memprediksi, menampilkan satu hasil, lalu siap menerima kata berikutnya. Kata yang sama boleh diulang. Tahap awal mengusulkan jeda netral singkat antarkata; ini pola interaksi yang perlu diuji, bukan tombol per kata atau klaim pemahaman percakapan bebas tanpa batas kata.

```mermaid
flowchart LR
    A[Kamera dan landmark live] --> B[Menunggu gerakan]
    B --> C[Kumpulkan segmen otomatis]
    C --> D[Deteksi akhir gerakan]
    D --> E[Validasi kualitas dan inferensi]
    E --> F{Keputusan}
    F -->|Dikenali| G[Satu kata dan satu event]
    F -->|Belum dikenali| H[Ulangi atau kontribusi]
    F -->|Input buruk| I[Panduan posisi kamera]
    F -->|Layanan gagal| J[Pesan layanan dan retry]
    G --> K[Tunggu netral dan arm ulang]
    H --> K
    I --> B
    J --> B
    K --> B
    H -->|Pengguna memilih| L[Recorder Bunga dan consent]
    L --> M[Kontribusi tersimpan]
    M -->|Kembali ke pengenalan| B
```

Rancangan teknis awal:

- Ekstraksi landmark bertimestamp dan ring buffer di browser. UI tetap merender kamera; ekstraksi dipisahkan melalui worker bila didukung. Jalankan satu pekerjaan ekstraksi aktif, catat frame terlewat, dan jangan menambah antrean frame tanpa batas. [MediaPipe Web](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web) menyediakan pemrosesan frame video, tetapi bukan segmentasi kata BISINDO.
- Segmenter memakai perubahan landmark tangan/jari yang terlihat, relatif terhadap tubuh, serta hysteresis untuk awal/akhir. Tidak hanya pergerakan pergelangan karena perubahan bentuk jari juga relevan. Threshold gerak dipilih dari data pengembangan; tidak ada nilai optimum yang sudah diketahui.
- Kandidat pilot: pre-buffer 200 ms, deteksi awal pada beberapa observasi berurutan, jeda akhir 300/500 ms, dan maksimum segmen tujuh detik. Nilai ini usulan untuk diuji, bukan latensi atau threshold hasil eksperimen. Coba jeda internal ungkapan, gerakan lambat/cepat, pose diam, tangan bersilang, dan oklusi; jangan memotong ungkapan hanya karena ada jeda singkat.
- Satu segmen lengkap menghasilkan satu keputusan. Setelah commit, `WAIT_NEUTRAL`/re-arm memerlukan bukti jeda/gerakan baru; menahan pose tidak boleh mengulang event. Jangan mengunci berdasarkan label terakhir selamanya karena A→A yang diperagakan dua kali harus menjadi dua event.
- Tangan hilang di tengah gerakan tidak langsung menjadi bukti akhir yang sah. Input buruk dan layanan gagal memiliki state tersendiri. Kamera kosong saat idle tidak dipaksa menjadi salah satu dari 40 kelas. Gunakan contoh idle, transisi, dan gerakan tidak lengkap untuk mengembangkan/menguji segmenter serta rejection.
- Maksimum satu request inferensi aktif dan satu segmen tertunda sebagai batas awal. Segmen tertunda yang tidak dapat diproses harus diberi status yang jelas; jangan membuang kata diam-diam atau menggabungkan dua gerakan. Respons dikaitkan segment/attempt ID serta generasi kamera agar hasil lama tidak menimpa sesi baru.

Ini rekomendasi segmenter heuristik untuk tenggat saat ini; kecukupannya harus diperiksa pada stream nyata. Jika gagal memisahkan kata, jangan mengklaim LSTM classifier sudah menyelesaikan pengenalan otomatis. Model boundary/continuous recognition yang dilatih khusus adalah pekerjaan tambahan yang memerlukan data dan waktu.

Kecepatan diukur sebagai P50/P95 sejak akhir gerakan beranotasi sampai kata tampil. Waktu tunggu segmentasi termasuk di dalamnya. Target rancangan awal tetap P95 ≤1.000 ms pada perangkat/jaringan yang ditetapkan; bukan sekadar mengukur waktu model setelah segmenter menunggu. Laporkan juga FPS ekstraksi aktual, waktu model/backend, antrean, cold start, error rate, dan durasi gerakan. Angka aktual: **[HASIL EKSPERIMEN: akan diisi]**, melalui replay stream beranotasi dan uji kamera dengan log timestamp yang dipetakan pada jam monotonic browser.

## Loop pengenalan dan kontribusi

Loop yang menjadi target sebelum pendaftaran adalah **loop interaksi dan data**: pengenalan → hasil/ketidakpastian → pengguna memilih kontribusi → recorder Bunga → kandidat tersimpan → kembali ke pengenalan. Pada handoff, hentikan kamera/worker/request lama, teruskan `recognition_event_id` yang diverifikasi owner-nya, label yang dipilih pengguna, alasan dan versi model sesuai kontrak. Recorder meminta consent dan merekam ulang; kamera pengenalan tidak diam-diam mengunggah video.

Hasil belum dikenali menawarkan kontribusi yang mudah diakses. UI tidak otomatis berpindah halaman pada setiap skor rendah. Pengguna tetap dapat memilih ulangi dan tetap dapat melaporkan hasil yang salah meskipun confidence tinggi. Tanpa tangan → panduan input; layanan gagal → retry; keduanya tidak langsung disamakan dengan kata baru yang perlu dikontribusikan.

Upload dan approval tidak otomatis membuat model mengenali kata baru. Katalog kontribusi dipisahkan dari 40 class index model aktif. Kurasi, ekspor, retraining, evaluasi dan deployment model baru tetap proses terpisah/manual. Pesan setelah submit menyatakan kontribusi tersimpan/menunggu review, bukan model sudah belajar. Ekspor ZIP Bunga tidak menjadi prasyarat untuk membuktikan handoff Meiske sampai kontribusi tersimpan, kecuali nanti disyaratkan untuk demonstrasi bersama.

## Plan 15 hari kerja menuju 7 Desember

Tanggal berikut target kerja yang agresif. Asumsinya Meiske tersedia pada hari kerja, dependensi dapat dijalankan, dan milestone tidak gagal. Akhir pekan 5–6 Desember adalah buffer kalender yang belum diasumsikan sebagai hari kerja. Tanggal sidang sebenarnya serta batas pengumpulan dokumen belum diketahui.

| Task dan tanggal | Dependensi | Deliverable | Kriteria selesai | Risiko dan kaitan laporan |
|---|---|---|---|---|
| D01 · 16 Nov · 1 hari | Data lokal dan klarifikasi pengguna | Datasheet Kaggle/MIT, batas satu pemeraga, pemeriksaan hubungan klip, split/grup awal dan daftar kebutuhan data negatif/stream | Sumber tercantum; tidak ada klaim antar-pemeraga; split aktual/hash dicatat; kelompok yang diketahui tidak bocor; label sumber dibedakan dari validasi ahli | Asal induk/versi unduhan belum jelas. Isi I, III §3.1–3.2, IV audit data |
| D02 · 17–19 Nov · 3 hari | D01 | Ekstraktor/cache 40 kelas, normalisasi/masks/lengths, ring buffer dan segmenter pilot; irisan kamera→segmen→API dapat diuji | Pilot seluruh kelas; offline–web konsisten; endpoint/mock diberi tanda; stream idle/tahan/ulang kata tidak membuat commit palsu pada kasus pilot | Landmark 400×300 dan batas gerak dapat gagal. Isi III fitur/segmentasi, IV implementasi bila sudah nyata |
| D03 · 20 & 23 Nov · 2 hari | D02 | LSTM-64 dan GRU-64 dengan config awal sama; kontrol mean pooling; log, checkpoint dan label map | Pemilihan memakai holdout kelompok dalam training; test terkunci; sedikitnya satu seed yang ditetapkan per kandidat; tiga seed hanya bila komputasi mencukupi; tidak mengarang simpangan baku dari satu run | Fixed config mengurangi cakupan pencarian; hasil belum boleh disebut terbaik. Isi III training dan IV eksperimen |
| D04 · 24–25 Nov · 2 hari | D02/D03 | API temporal asli, readiness/auth/validasi, event/history dan idempotensi | Satu segmen satu event; kata ungkapan tersimpan utuh; error berbeda dari UNRECOGNIZED; request/pending dibatasi; owner terverifikasi | Integrasi runtime dan memori server belum terukur. Isi III API/DB dan IV |
| D05 · 26–27 Nov · 2 hari | D04 | UI otomatis desktop/mobile: feedback input, hasil, history, re-arm, pembatalan lifecycle | Tidak ada tombol start/stop per kata; kamera tetap live; menahan pose tidak berulang; kata sama dapat diulang setelah batas baru; satu desktop dan satu mobile nyata ditetapkan untuk verifikasi | Dukungan semua browser belum dapat dijanjikan; iOS/Android dibedakan saat pencatatan perangkat. Isi III UI dan IV |
| D06 · 30 Nov · 1 hari | D04/D05; kontrak recorder Bunga | Handoff kontribusi dan kembali ke pengenalan | Event sah, consent/rekam ulang, satu kamera aktif, context tidak hilang, tidak ada upload tanpa tindakan, pesan tidak menjanjikan retraining | Dependensi Bunga dibatasi recorder/upload yang sudah tersedia. Isi I §1.6, III integrasi, IV demonstrasi |
| D07 · 1–2 Des · 2 hari | D03–D06 dan data evaluasi | 1 Des: pilih segmenter/rejection pada development dan freeze; 2 Des: test klip 40 kelas, U-01–U-04 dan stream otomatis | Seluruh kelas masuk; target/threshold tidak diubah dari test; split/versi dikunci; hasil salah/ditolak/error dicatat; stream test bukan stream tuning | Data stream/negatif belum tersedia; bila sampel kecil, tandai pilot dan laporkan batasnya. Isi IV dan V |
| D08 · 3 Des · 1 hari | D07 | Benchmark satu desktop/satu mobile, cold/warm; observasi tugas pengguna | Model asli dan segmenter aktif; waktu akhir gerakan→render termasuk endpointing; FPS/error/duplikasi/miss dicatat; jumlah peserta nyata tidak direka | Satu hari mungkin tidak cukup bila peserta belum tersedia; laporkan verifikasi teknis terpisah dari UAT. Isi IV benchmark/UAT |
| D09 · 4 Des · 1 hari | D07/D08 | Kandidat demo, bukti, laporan Bab IV–V, paket reproduksi dan daftar keterbatasan | Kamera otomatis→40 kelas yang dievaluasi→hasil/penolakan→kontribusi tersimpan→kembali dapat ditelusuri; hasil di bawah target tetap ditulis; artefak/checksum tersedia | Jika gate gagal, status belum selesai dinyatakan; tidak mengganti demo dengan mock sebagai bukti model. Isi IV–V/lampiran |

Pemadatan task audit lama: D01 mencakup T00–T03; D02=T04+bagian segmentasi T08; D03=T06; D04=T07; D05=T08; D06=T09; data T05 disiapkan sejak D01 dan diperlukan D07; D07=T10–T12; D08=T13; D09=T14. Estimasi normal 33–44 hari kerja tetap menjadi pembanding beban, bukan estimasi yang masih dianggap cocok untuk tenggat ini.

Prioritas wajib adalah 40 kelas, pengenalan otomatis berulang, feedback yang benar, pemisahan error/penolakan, event/history, handoff recorder, dan bukti evaluasi. Transformer, perbandingan banyak arsitektur, perluasan label, auto-retraining, dan ekspor ZIP baru tidak ditambahkan ke scope implementasi Meiske sebelum pendaftaran. Fixed-64 dan tiga seed menjadi eksperimen tambahan jika waktu/komputasi cukup; pengecualian dilaporkan, bukan disembunyikan.

Gate 19 November: ekstraksi dan segmenter pilot layak. Gate 23 November: classifier asli 40 kelas dan error per kelas tersedia. Gate 30 November: irisan otomatis sampai kontribusi berjalan. Jika satu gate tertunda, rencana pendaftaran berisiko; penambahan layer atau mengganti nama fitur tidak menutup gap. Plan dapat menghasilkan prototipe terukur, tetapi keandalan pada pemeraga baru tetap bergantung data uji tambahan.

## Bukti tambahan untuk pengenalan otomatis

Test klip terpisah tidak mengukur kesalahan pemotongan atau commit berulang. Siapkan stream development dan stream test berbeda dengan anotasi awal/akhir kata, label, jeda netral dan gangguan. Semua turunan klip mengikuti split induk. Stream sintetis dari klip held-out dapat dipakai untuk tes terkontrol, tetapi diberi label sintetis dan tidak menggantikan pengujian kamera nyata.

Target pengumpulan awal: sedikitnya 20 stream test berisi sekitar lima kata agar semua 40 kelas terwakili, mencakup kata sama berulang, tahan pose, perubahan kecepatan, jeda pendek/panjang, ungkapan, isyarat asing, gerak tidak lengkap, tangan keluar frame dan jeda layanan. Ini rancangan, bukan data yang sudah diperoleh. Distribusi signer mengikuti ketersediaan dan wajib dilaporkan. Jika hanya satu pemeraga sumber dan stream sintetis tersedia, batas klaim tersebut tetap berlaku.

Pasangkan prediksi ke ground truth satu-lawan-satu menggunakan overlap segmen dan label; usulan awal IoU temporal ≥0,5 dikunci sebelum test. Hitung event precision/recall/F1, missed-word rate, duplicate commits per ground-truth word, false commits saat idle, dan latensi akhir gerakan–render. Event ekstra yang tidak terpasangkan menjadi false positive; kata yang tidak mendapat prediksi benar menjadi false negative. Retry API yang menggandakan record merupakan cacat idempotensi berbeda dari dua segmen palsu untuk satu gerakan.

Target awal untuk stream ialah event precision/recall ≥80%, duplikasi ≤5% per jumlah kata rujukan, dan nol false commit pada interval idle yang diuji; target ini perlu dibekukan sebelum test, bukan hasil yang telah tercapai. Target rejection pada audit tetap digunakan dengan set negatif terpisah. Bila jumlah negatif/peserta lebih kecil daripada rencana, laporkan pembilang/penyebut dan ketidakpastiannya; jangan menganggap set kecil membuktikan FAR populasi. Semua hasil: **[HASIL EKSPERIMEN: akan diisi]** melalui replay beranotasi, log event, dan pengujian kamera model asli.

## Informasi yang masih diperlukan

Tanggal/versi unduhan Kaggle dan hubungan take/induk belum diketahui; perangkat/browser desktop-mobile dan perangkat training perlu dipilih; kesiapan Bunga untuk mendampingi penilaian/pemeraga tambahan perlu dibahas; tanggal pelaksanaan sidang dan batas pengumpulan dokumen selain pendaftaran belum diberikan. Jawaban ini tidak mengembalikan tombol per kata, tidak menganggap sumber data mandiri, dan tidak mengasumsikan model belajar otomatis setelah kontribusi.
