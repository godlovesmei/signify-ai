"""Apply the user's 16 November clarifications to the proposed manuscript."""


def apply_clarifications(text):
    records = []

    def replace(old, new, chapter, reason):
        nonlocal text
        assert text.count(old) == 1, (chapter, old[:100], text.count(old))
        text = text.replace(old, new)
        records.append(dict(chapter=chapter, line=None, original=old, revision=new,
                            reason=reason, source="Naskah revisi audit sebelum klarifikasi Meiske 16 November 2026; bukti klarifikasi pada clarifications_2026-11-16.json"))

    def paragraph(prefix, new, chapter, reason):
        start = text.index(prefix)
        end = text.index("\n\n", start)
        replace(text[start:end], new, chapter, reason)

    def line(prefix, new, chapter, reason):
        start = text.index(prefix)
        end = text.index("\n", start)
        replace(text[start:end], new, chapter, reason)

    def section(start_id, end_id, new, chapter, reason):
        start = text.index(f'<a id="{start_id}"></a>')
        end = text.index(f'<a id="{end_id}"></a>', start)
        replace(text[start:end].rstrip(), new.strip(), chapter, reason)

    paragraph("Inventaris workspace pada 15 November 2026", """Dataset baseline merupakan dataset eksternal dari [Kaggle BISINDO 40 Kata mp4](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data), akun `anggiyohanespardede`, berdasarkan klarifikasi Meiske pada 16 November 2026. Meiske mengamati satu pemeraga pada 2.000 video dan melaporkan lisensi MIT pada halaman dataset. Metadata lisensi Kaggle belum berhasil dibaca secara independen; [tautan teks MIT](https://www.mit.edu/~amini/LICENSE.md) yang diberikan pengguna telah dibaca. Dataset tidak lagi disebut hasil pengumpulan mandiri tim. Versi/tanggal unduhan serta hubungan take/rekaman induk masih perlu dicatat.

Audit teknis workspace mengonfirmasi 40 direktori × 50 MP4, 2.000 SHA-256 berbeda, dan seluruh 142.023 frame terbaca melalui OpenCV. Dimensi hasil decode seluruh video 400×300 piksel; durasi container pada header 1,493333–3,84 detik. Bukti tersedia pada [inventaris](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [jumlah per kelas](docs/audit-meiske-2026-11-15/class_counts.csv), dan [hasil pembacaan frame](docs/audit-meiske-2026-11-15/decode_summary.json). Jumlah berkas serta pembacaan frame tidak membuktikan validitas linguistik atau generalisasi ke pemeraga lain. Informasi satu pemeraga berasal dari pengamatan pengguna, bukan identifikasi orang oleh sistem audit.""",
              "Bab I §1.1 sumber Kaggle", "Klarifikasi pengguna mengganti klaim dataset mandiri dan memberi sumber, satu pemeraga, serta MIT dengan asal bukti yang jelas.")

    replace("1. Objek pengenalan dibatasi pada 40 label baseline mandiri, dengan satu kata/ungkapan dan satu pemeraga dalam satu percobaan.",
            "1. Objek pengenalan dibatasi pada 40 label dataset eksternal Kaggle, dengan satu pemeraga terlihat pada baseline menurut pengamatan Meiske. Kamera mengenali kata/ungkapan berulang secara otomatis dengan satu kata pada setiap segmen; ini bukan penerjemahan percakapan bebas.",
            "Bab I §1.4 sumber dan unit", "Mengikuti sumber eksternal dan kebutuhan otomatis berulang tanpa menaikkan klaim menjadi pengenalan seluruh percakapan.")
    line("3. Input pengenalan berasal dari kamera web dengan awal–akhir percobaan eksplisit", "3. Input berasal dari kamera web live dengan segmentasi awal–akhir isyarat secara otomatis, tanpa tombol Mulai/Selesai per kata. Pengguna dapat mengaktifkan/menonaktifkan kamera; hasil kata berulang diterbitkan satu kali per segmen setelah akhir gerakan terdeteksi. Jeda netral singkat antarkata merupakan rancangan interaksi yang harus diuji. Maksimum segmen awal tujuh detik; policy baseline berbeda dari recorder kontribusi 3–7 detik.",
              "Bab I §1.4 otomatis", "Pengguna secara eksplisit memilih pengenalan otomatis kata berulang, bukan kontrol manual per kata.")
    replace("5. Pembagian data mempertimbangkan pemeraga/sesi. Generalisasi ke pemeraga baru hanya dapat dinyatakan apabila tersedia data uji yang mendukungnya.",
            "5. Evaluasi utama baseline dibatasi pada satu pemeraga. Split menjaga kelompok rekaman/duplikasi yang dapat ditelusuri; tidak diklaim signer-independent. Pemeraga baru untuk uji tambahan belum tersedia dan akan dibahas dengan Bunga. Klaim generalisasi baru dibuat jika ada pengujian independen yang mendukungnya.",
            "Bab I §1.4 generalisasi", "Satu signer tidak dapat dibagi menjadi train/validation/test yang signer-disjoint.")
    replace("8. Evaluasi dibatasi pada perangkat, browser, dan kondisi jaringan yang dicatat; tidak ada janji akurasi atau latensi yang berlaku untuk seluruh kondisi penggunaan.",
            "8. Produk menargetkan desktop dan mobile. Perangkat/browser konkret serta jaringan dicatat saat pengujian; dukungan semua perangkat dan keandalan pada semua pemeraga tidak diasumsikan. Target siap sebelum pendaftaran 7 Desember 2026 dibedakan dari tanggal sidang yang belum diberikan.",
            "Bab I §1.4 perangkat dan waktu", "Mengintegrasikan desktop/mobile dan batas pendaftaran tanpa mengarang tanggal pelaksanaan sidang.")

    paragraph("Dalam proyek ini, satu percobaan memuat satu kata", "Dalam proyek ini, kamera mengenali kata/ungkapan berulang tanpa tombol per kata. Sistem menyegmentasi awal–akhir satu gerakan, memberi feedback live, menerbitkan satu hasil final, lalu arm ulang untuk kata berikutnya. Real-time dinilai dari akhir gerakan beranotasi sampai hasil dirender, termasuk waktu tunggu segmentasi; FPS ekstraksi dan waktu model dilaporkan terpisah. Jeda netral antarkata masih merupakan rancangan yang diuji. Sistem tidak mengklaim menerjemahkan percakapan bebas atau memahami seluruh struktur BISINDO.",
              "Bab II §2.2.1 real time otomatis", "Kecepatan tidak cukup didefinisikan sebagai secepat mungkin atau waktu inferensi model saja.")

    replace("| Dataset baseline lokal; asal pengumpulan perlu dikonfirmasi | Inventaris terverifikasi 15 November 2026: 40 label × 50 MP4; pembacaan frame OpenCV berhasil pada seluruh berkas | Audit semantik, sumber/izin, identitas pemeraga/sesi/induk, manifest dan split kelompok sebelum training |",
            "| Dataset eksternal Kaggle `anggiyohanespardede/bisindo-40-kata-mp4` | 40×50 MP4 terverifikasi teknis; satu pemeraga dan MIT menurut keterangan Meiske 16 November 2026 | Catat versi unduhan dan lisensi/atribusi; audit hubungan take/induk, label rujukan, dan split pada satu pemeraga |",
            "Bab III §3.1.1 sumber", "Memperbarui sumber dan jumlah pemeraga tanpa menulis metadata yang belum dibaca sebagai hasil verifikasi independen.")
    paragraph("Inventaris belum menetapkan jumlah pemeraga", "Meiske melaporkan satu pemeraga pada 2.000 video; identitas pribadi tidak diperlukan untuk laporan ini. Tanggal/versi unduhan, hubungan rekaman induk, dan kebenaran linguistik setiap label belum diverifikasi. Label Kaggle dipakai sebagai label rujukan eksperimen awal. Bunga menangani modul kurasi/kontribusi dan pembahasan pemeriksa serta pemeraga tambahan; Meiske tetap mendokumentasikan dasar label dan batas evaluasi modelnya. Prototipe teknis dapat dikerjakan tanpa menganggap kurasi linguistik telah selesai.",
              "Bab III §3.1.1 batas peran", "Memisahkan kepemilikan modul Bunga dari tanggung jawab ilmiah eksperimen Meiske.")

    section("321-audit-dan-pembagian-dataset-baseline", "322-ekstraksi-serta-normalisasi-fitur-temporal", """
<a id="321-audit-dan-pembagian-dataset-baseline"></a>
### 3.2.1. Audit dan Pembagian Dataset Baseline

Unit sampel ialah satu take/peragaan utuh, bukan frame. Sumber eksternal Kaggle dan satu pemeraga dicatat berdasarkan [klarifikasi Meiske](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json). CSV audit awal tetap menyimpan UNKNOWN/UNASSIGNED sebagai keadaan pemeriksaan sebelum klarifikasi; split belum dijalankan. Metadata dataset saat ini membedakan asal keterangan pengguna dari pemeriksaan teknis file.

Pengulangan independen berarti pemeraga melakukan gerakan kembali pada take berbeda. Turunan berarti satu take dipotong, di-crop, diubah FPS/kecepatan, atau dikodekan ulang. Hash berbeda tidak memastikan take berbeda. Manifest memuat label sumber/kanonis, video ID, hash, grup rekaman induk/kemiripan, status kelayakan, alasan pengecualian, versi/tanggal sumber, dan subset. Sesi yang tidak diketahui tidak ditebak dari nomor file. Pemeriksaan visual/kemiripan melengkapi hash identik; hasil pemeriksaan serta ketidakpastiannya dilaporkan.

Protokol utama adalah evaluasi pada satu pemeraga dengan target sekitar 70/15/15. Split mengutamakan grup rekaman/duplikasi yang dapat ditelusuri. Semua turunan satu video mewarisi subset induk; window dan augmentasi dibuat sesudah split. Jika seluruh take terbukti terpisah, 35/7/8 video per kelas merupakan contoh target bilangan bulat (70/14/16), bukan jumlah split yang telah diperoleh. Jumlah aktual mentah/lolos/keluar dan train/validation/test setiap 40 kelas wajib dilaporkan.

Pemeriksaan otomatis menegaskan tidak ada overlap video ID, hash, dan grup induk yang diketahui; semua kelas terwakili. Dengan satu pemeraga, identitas pemeraga memang sama di seluruh subset sehingga tidak diberi assertion signer-disjoint atau klaim signer-independent. Jika hubungan take/induk tidak dapat dipulihkan sepenuhnya, keterbatasan independensi sumber ditulis; jangan menyebut bebas leakage secara mutlak. Kekurangan grup yang sah memerlukan revisi data/protokol, bukan pemecahan satu take agar rasio terpenuhi.

Pemilihan konfigurasi dan early stopping memakai holdout grup internal training. Validation luar dipakai untuk segmenter dan kebijakan penolakan; test tetap terkunci. Statistik yang dipelajari hanya memakai training. Jika temperature scaling ditambahkan, pisahkan data/fold kalibrasi dari pemilihan threshold sesuai kecukupan grup. Label sumber Kaggle menjadi rujukan awal, sedangkan audit BISINDO oleh penilai tidak dianggap sudah dilakukan.

Pemeraga tambahan untuk uji penggunaan akan dibahas dengan Bunga. Jika tersedia, rekaman orang baru dipisahkan dari training dan tuning sebagai evaluasi eksternal; jika tidak tersedia, hasil dibatasi pada pemeraga sumber dan data stream yang benar-benar diuji. Desktop/mobile tidak menggantikan kebutuhan evaluasi orang baru. [GroupShuffleSplit](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupShuffleSplit.html) membantu pemisahan grup, tetapi tidak menciptakan variasi pemeraga yang tidak ada.
""", "Bab III §3.2.1 satu pemeraga", "Mengganti protokol signer-disjoint yang mustahil pada satu signer dengan pemisahan take/grup dan batas generalisasi yang jujur.")

    anchor = '<a id="33-penerapan-metode-ai"></a>'
    segment = """<a id="324-segmentasi-kata-otomatis"></a>
### 3.2.4. Segmentasi Kata Otomatis

Rancangan segmenter memakai ring buffer landmark bertimestamp, perubahan tangan/jari yang terlihat relatif tubuh, dan hysteresis awal/akhir. State utama: WAITING → COLLECTING → FINALIZING → WAIT_NEUTRAL → WAITING. Tidak ada tombol mulai/selesai setiap kata. Nilai awal untuk pilot ialah pre-buffer 200 ms dan kandidat jeda akhir 300/500 ms; threshold gerak, durasi, dan re-arm dipilih pada development, belum dianggap optimum.

Satu segmen lengkap menghasilkan satu keputusan dan satu event. Menahan pose tidak boleh membuat event berulang. Kata yang sama boleh diprediksi lagi setelah batas gerakan baru; deduplikasi tidak hanya memakai label terakhir. Uji meliputi idle, transisi, ungkapan berjeda internal, gerakan cepat/lambat, pengulangan kata sama, serta tangan hilang di tengah gerakan. Frame tanpa tangan pada idle tidak dipaksa menjadi kelas kata. Maksimum satu inferensi aktif dan satu segmen tertunda menjadi batas awal; overload dilaporkan, bukan dibuang diam-diam.

Segmen test harus memiliki anotasi awal/akhir dan label. Classifier yang baik pada klip terisolasi belum membuktikan segmenter kamera benar. Stream sintetis dari held-out clips diberi penanda dan tidak menggantikan kamera nyata. Detail state, handoff, metrik event, dan milestone otomatis tersedia pada [keputusan scope 16 November](docs/Keputusan_Scope_Meiske_2026-11-16.md).

"""
    replace(anchor, segment + anchor, "Bab III §3.2.4 segmentasi", "Kebutuhan otomatis menambahkan tugas pemotongan stream dan pencegahan duplikasi di luar classifier klip.")

    section("331-perancangan-model-pengenalan", "332-keputusan-hasil-dan-penanganan-ketidakpastian", """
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
""", "Bab III §3.3.1 eksperimen tenggat", "Menyesuaikan eksperimen dengan 15 hari kerja tanpa mengklaim satu model terbaik atau hasil yang belum dijalankan.")

    paragraph("UI menyediakan feedback kualitas dan progres selama capture", "UI menyediakan kualitas/progres live sementara segmenter mengumpulkan gerakan otomatis. Sesudah akhir gerakan terdeteksi, sistem menerbitkan satu keputusan final dan arm ulang setelah batas netral/gerakan baru. Menahan pose dan mengulang kata yang sama diuji terpisah. Classifier klip lengkap tidak langsung dipakai untuk menerbitkan prefiks berkala tanpa evaluasi. Pengguna selalu dapat melaporkan hasil tidak sesuai, termasuk pada confidence tinggi; error layanan mengarah ke retry, bukan otomatis ke kontribusi.",
              "Bab III §3.3.2 keputusan otomatis", "Menjaga feedback live dan hasil berulang otomatis tanpa membiarkan commit setiap window/prefiks.")
    paragraph("Satu percobaan memiliki batas awal–akhir eksplisit", "Kamera tetap live dan segmenter menetapkan batas awal–akhir kata otomatis. Setiap segmen memiliki attempt ID dan hanya satu keputusan final. Maksimum satu request aktif dan satu segmen tertunda menjadi batas awal; tidak ada antrean tak terbatas. Timeout, pembatalan dan nomor generasi kamera mencegah respons lama memperbarui sesi baru. Layanan temporal memakai entrypoint tersendiri agar startup tidak memuat YOLO legacy. Boundary waiting, antrean, inferensi dan render masuk pengukuran latensi pengguna.",
              "Bab III §3.4.1 arsitektur otomatis", "Mengganti mode percobaan manual dengan stream, segmentasi, dan bounded backlog.")
    replace("| KF-01 | Pengguna memulai/mengakhiri percobaan kamera dan memperoleh feedback kualitas serta progres temporal | Meiske |",
            "| KF-01 | Kamera mengenali kata berulang dengan segmentasi otomatis tanpa tombol per kata; feedback kualitas/progres, arm ulang dan kontrol kamera tersedia | Meiske |",
            "Bab III KF-01", "Kebutuhan fungsional harus mencerminkan pilihan otomatis pengguna.")
    paragraph("**Skenario UC-01:**", "**Skenario UC-01:** pengguna mempunyai sesi valid, mengizinkan kamera, dan model siap. Kamera mengumpulkan landmark; sistem mendeteksi awal/akhir satu gerakan, mengirim segmen final, menampilkan keputusan dan menyimpan event sesuai kontrak. Sesudah jeda netral/gerakan baru, sistem otomatis siap untuk kata berikutnya termasuk label yang sama. Pose ditahan tidak menambah event. Alternatif ialah input buruk, izin/perangkat gagal, layanan gagal, atau backlog; masing-masing diberi feedback. Reset/navigasi membatalkan generasi agar respons lama tidak menambah hasil.",
              "Bab III UC-01", "Skenario end-to-end kini mencakup segmentasi dan pengulangan otomatis.")
    paragraph("Halaman pengenalan kata memuat preview kamera", "Halaman pengenalan memuat preview kamera live, panduan posisi/jeda, progres pengumpulan segmen, status pemrosesan, kata final, riwayat dan pilihan ulangi/kontribusi. Tidak ada tombol Mulai/Selesai setiap kata; kontrol kamera tetap tersedia. Kata beberapa suku/ungkapan menjadi satu token. Hasil UNRECOGNIZED menampilkan CTA kontribusi tanpa memindahkan halaman otomatis pada setiap skor rendah; tombol hasil tidak sesuai tetap ada pada prediksi diterima.",
              "Bab III §3.4.4 UI otomatis", "Kebutuhan tanpa tombol per kata tidak menghapus kendali kamera atau pilihan pengguna saat handoff.")

    paragraph("Hubungan kedua modul menggunakan identitas peristiwa pengenalan", "Hubungan modul memakai identitas event, alasan kontribusi dan versi model. Pengguna memilih kontribusi dari hasil belum dikenali atau hasil tidak sesuai; kamera/worker pengenalan dihentikan dan recorder Bunga meminta consent serta rekaman baru. Setelah kandidat tersimpan, pengguna dapat kembali ke pengenalan. Kontribusi/approval tidak otomatis memperbarui bobot atau class index; retraining/evaluasi/rilis tetap manual. Ini loop interaksi dan data, bukan pembelajaran otomatis. Bunga tetap menangani modul kontribusi/kurasi dan pembahasan penilai/pemeraga tambahan; Meiske mendokumentasikan dasar label dan validitas evaluasi pengenal miliknya.",
              "Bab I §1.6 loop dan peran", "Memenuhi harapan perpindahan fitur yang mulus tanpa klaim model langsung belajar setelah upload.")

    evaluation_anchor = '<a id="36-rencana-implementasi-dan-pembekuan"></a>'
    online_eval = """### Evaluasi pengenalan otomatis pada stream

Selain test klip 40 kelas, siapkan stream development dan stream test berbeda dengan anotasi awal/akhir kata dan jeda. Target awal sedikitnya 20 stream test sekitar lima kata, mencakup seluruh 40 kelas, pengulangan kata sama, tahan pose, idle, transisi, ungkapan, variasi tempo serta U-01–U-04. Angka ini rencana pengumpulan, bukan hasil. Stream sintetis berbasis held-out clips ditandai terpisah dari kamera nyata; semua turunan mewarisi split sumber.

Hitung event precision/recall/F1, missed-word rate, duplicate commits per jumlah kata rujukan, false commits saat idle, dan P50/P95 dari akhir gerakan beranotasi sampai render. Matching prediksi–rujukan satu-lawan-satu memakai label dan overlap segmen; kandidat IoU temporal ≥0,5 dibekukan sebelum test. Prediksi ekstra menjadi FP, kata tanpa prediksi benar menjadi FN. Target awal event precision/recall ≥80%, duplikasi ≤5% dan nol false commit pada interval idle yang diuji; ini target, bukan hasil atau jaminan nol risiko.

Latensi utama memasukkan waktu tunggu segmentasi/endpointing, bukan hanya saat API dipanggil. Target P95 ≤1.000 ms pada desktop/mobile yang dicatat tetap harus diuji. Semua hasil: [HASIL EKSPERIMEN: akan diisi], melalui replay beranotasi dan log kamera/event yang dipetakan pada jam monotonic browser. Tidak ada klaim generalisasi antar-pemeraga tanpa data orang baru.

"""
    replace(evaluation_anchor, online_eval + evaluation_anchor, "Bab III §3.5 evaluasi stream", "Akurasi klip tidak mengukur kesalahan boundary, duplikasi, kata terlewat atau latensi otomatis.")
    paragraph("Sasaran delapan minggu pada proposal dikaji ulang", "Pendaftaran sidang diberikan pada 7 Desember 2026; tanggal pelaksanaan sidang belum diketahui. Dari 16 November tersedia 21 hari kalender atau 15 hari Senin–Jumat sebelum pendaftaran. Estimasi normal 33–44 hari kerja tidak muat. Target agresif kandidat produk 4 Desember, milestone dan risiko tersedia pada [plan 15 hari kerja](docs/Keputusan_Scope_Meiske_2026-11-16.md#plan-15-hari-kerja-menuju-7-desember). Transformer, auto-retraining, ekspor ZIP baru dan eksperimen luas tidak ditambahkan ke scope Meiske; segmentasi otomatis dan pengujian stream tetap wajib karena diminta pengguna. Jika milestone data/fitur/model/integrasi gagal, status dan risiko jadwal dinyatakan apa adanya.",
              "Bab III §3.6 tenggat", "Tanggal pendaftaran pengguna menggantikan estimasi delapan minggu tanpa menjanjikan pekerjaan 33–44 hari selesai dalam 15 hari.")
    replace("| Landmark, training, checkpoint 40 kata, API words, word events |", "| Landmark, segmenter otomatis, training, checkpoint 40 kata, API words, word events |",
            "Bab IV §4.1 segmenter belum ada", "Penambahan kebutuhan bukan bukti bahwa fiturnya telah diimplementasikan.")
    replace("| Identitas dan validitas semantik | Pemeraga/sesi/induk, asal/izin, dan kebenaran isyarat belum terverifikasi | Kolom UNKNOWN pada inventaris; memerlukan konfirmasi pemilik dan pemeriksa BISINDO |",
            "| Sumber, pemeraga dan label | Kaggle, satu pemeraga dan MIT menurut Meiske; versi unduhan/induk dan validitas linguistik belum diverifikasi | Klarifikasi pengguna 16 November; inventaris teknis awal tetap menyimpan UNKNOWN, bukan metadata yang dibuat-buat |",
            "Bab IV §4.2 klarifikasi data", "Memisahkan audit teknis awal dari keterangan baru pengguna.")
    replace("| LSTM vs GRU vs kontrol tanpa urutan | [HASIL EKSPERIMEN: akan diisi] | Simpan konfigurasi, log training, metrik tiga seed, jumlah parameter, dan biaya inferensi pada split yang sama |",
            "| LSTM vs GRU vs kontrol tanpa urutan | [HASIL EKSPERIMEN: akan diisi] | Simpan konfigurasi, log, jumlah seed yang benar-benar dijalankan, parameter dan biaya inferensi pada split yang sama |",
            "Bab IV §4.4 seed aktual", "Tiga seed tidak diasumsikan selesai ketika cakupan eksperimen dipadatkan.")
    key = "| Latensi kamera–API–render |"
    start = text.index(key)
    end = text.index("\n", start)
    replace(text[start:end], "| Segmentasi otomatis dan latensi akhir gerakan–render | [HASIL EKSPERIMEN: akan diisi] | Uji stream/kamera asli, kata sama berulang, pose ditahan, idle, event precision/recall, miss/duplikasi, endpointing dan desktop/mobile cold/warm |",
            "Bab IV §4.4 hasil otomatis", "Menambahkan bukti yang diperlukan oleh kebutuhan otomatis berulang.")
    paragraph("Pada snapshot audit, Signify AI telah menyediakan fondasi", "Pada snapshot audit, Signify AI telah menyediakan fondasi alfabet dan sebagian alur kontribusi. Inventaris 40×50 video terkonfirmasi teknis. Klarifikasi Meiske menyatakan sumber Kaggle, MIT dan satu pemeraga; validitas linguistik, hubungan take/induk, split dan generalisasi ke orang baru belum dibuktikan. Model temporal, segmenter otomatis, serta hasil pengenalan 40 kelas/stream belum tersedia sehingga tujuan dan target akurasi, penolakan serta latensi belum dapat dinyatakan tercapai. Bukti pada Bab IV membedakan kode existing, hasil audit teknis dan keterangan pengguna.",
              "Bab V §5.1 sumber dan hasil", "Kesimpulan diperbarui tanpa mengubah rancangan menjadi hasil implementasi.")
    paragraph("Prioritas berikutnya ialah pemulihan metadata sumber/pemeraga", "Prioritas berikutnya ialah pencatatan versi/sumber Kaggle, hubungan take, split pada satu pemeraga, pilot landmark/segmenter, serta LSTM–GRU dan integrasi fallback. Penilaian linguistik dan kemungkinan pemeraga tambahan dibahas dengan Bunga; bila belum tersedia, laporan membatasi hasil pada data yang benar-benar diuji. Saran akhir dari kesalahan boundary, model, penolakan, latensi dan pengguna: [HASIL EKSPERIMEN: akan diisi], berdasarkan hasil Bab IV. Tidak ada kesimpulan bahwa model langsung belajar dari kontribusi.",
              "Bab V §5.2 tindak lanjut", "Menyesuaikan prioritas dengan sumber, scope dan tenggat terbaru.")
    replace("| OBS-04 | [Direktori baseline](data/bisindo_kata/raw_video), [manifest audit](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [decode audit](docs/audit-meiske-2026-11-15/decode_summary.json) | Inventaris dan pembacaan frame terverifikasi; asal, pemeraga, semantik, dan split belum terverifikasi |",
            "| OBS-04 | [Dataset Kaggle](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data), [inventaris](docs/audit-meiske-2026-11-15/dataset_inventory.csv), [klarifikasi](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json) | Inventaris/decode terverifikasi; sumber Kaggle, satu pemeraga dan MIT berdasarkan keterangan Meiske; hubungan take/split dan linguistik belum diverifikasi |",
            "Lampiran B pembaruan sumber", "Menambahkan jejak bukti pengguna tanpa menimpa hasil pemeriksaan awal.")
    paragraph("Signify AI merupakan aplikasi pengenalan alfabet BISINDO yang akan dikembangkan", "Signify AI merupakan aplikasi alfabet yang akan dikembangkan untuk pengenalan otomatis 40 kosakata BISINDO dari kamera desktop/mobile. Baseline eksternal Kaggle memuat 2.000 video pada 40 label dan satu pemeraga menurut pengamatan Meiske. Proyek merancang landmark tangan/tubuh, normalisasi, model temporal dengan pembanding LSTM–GRU, segmentasi otomatis dan pencegahan commit berulang tanpa tombol per kata. UI menyediakan feedback live, hasil/riwayat dan handoff atas pilihan pengguna ke recorder kontribusi Bunga. Evaluasi membedakan klasifikasi klip, penolakan isyarat asing/tidak lengkap, input buruk, error layanan, event pada stream serta latensi akhir gerakan–render. Hasil pengembangan temporal masih [HASIL EKSPERIMEN: akan diisi], diperoleh setelah implementasi dan pengujian pada data/perangkat yang dicatat. Klaim generalisasi antar-pemeraga menunggu data orang baru. Upload/kurasi kontribusi tidak otomatis melatih ulang model dan sistem tidak mengklaim menerjemahkan percakapan bebas.",
              "Abstrak sumber dan otomatis", "Menyelaraskan ringkasan dengan kebutuhan terbaru dan status hasil yang sebenarnya.")

    paragraph("Validation negatif dikumpulkan terpisah dari test negatif", "Validation negatif dipisahkan dari test negatif; target U-01 memakai ≥5 label lain pada validation sehingga keseluruhan rencana mencakup sedikitnya sepuluh label asing. Take/induk dan turunannya tidak melintasi subset. Pemisahan pemeraga untuk negatif dilakukan hanya jika tersedia pemeraga berbeda; bila pemeraga sama, batas satu pemeraga tetap dilaporkan dan tidak dianggap signer-independent. Potongan U-02 mengikuti subset induk; beberapa potongan satu take bukan sampel independen. Jumlah aktual, sumber, pemeraga dan penilai dicatat; rencana pengumpulan tidak dianggap telah tersedia. Gerakan non-isyarat dilaporkan terpisah dari isyarat asing.",
              "Bab III §3.5 sumber negatif", "Menghapus persyaratan signer-disjoint tersirat yang bertentangan dengan kondisi satu pemeraga dan ketersediaan orang baru yang belum dipastikan.")
    paragraph("Evaluasi menguji kualitas pengklasifikasi, kebijakan penolakan", "Evaluasi menguji pengklasifikasi, segmenter otomatis, rejection, layanan dan kegunaan secara terpisah. Model, fitur, split, seed rilis, parameter boundary/re-arm dan threshold dibekukan sebelum test. Hasil memakai [HASIL EKSPERIMEN: akan diisi]. Mock hanya membuktikan fungsi; evaluasi model memakai model asli dan label rujukan yang asalnya didokumentasikan. Pada baseline, label rujukan awal ialah label Kaggle; audit linguistik tidak dianggap selesai. Label stream nyata/gerakan tidak lengkap perlu penilai atau batas ketidakpastian yang dinyatakan eksplisit.",
              "Bab III §3.5 dasar ground truth", "Tidak menyatakan label telah diverifikasi secara linguistik ketika pemeriksa belum tersedia.")
    paragraph("Benchmark memisahkan durasi gerakan, waktu ekstraksi", "Benchmark utama mengukur akhir gerakan beranotasi sampai hasil dirender, termasuk endpointing, antrean, ekstraksi tersisa, preprocessing, model/backend dan jaringan. Komponen serta cold start dilaporkan terpisah; inference_ms existing bukan latensi E2E. Rencana sedikitnya 100 hasil kata warm pada tiap beban satu dan dua pengguna dijalankan pada perangkat desktop/mobile yang dicatat; jumlah aktual, P50/P95, error rate, payload, CPU/GPU/RAM dan browser dilaporkan. FPS kamera/ekstraksi dan frekuensi hasil kata berbeda. Timestamp anotasi/PTS dipetakan ke jam monotonic browser; jangan mengurangkan jam server dan browser yang tidak sinkron.",
              "Bab III §3.5 benchmark otomatis", "Waktu menunggu akhir gerakan tidak boleh dikeluarkan dari metrik kecepatan otomatis.")

    # The primary metric now includes waiting for an automatically detected end.
    text = text.replace("P95 akhir capture–render, jam monotonic browser yang sama", "P95 akhir gerakan–render, termasuk endpointing, pada jam monotonic browser")
    text = text.replace("Target awal latensi setelah akhir capture P95 ≤1.000 ms", "Target awal latensi akhir gerakan–render termasuk segmentasi P95 ≤1.000 ms")
    text = text.replace("keragaman pemeraga yang belum diketahui", "satu pemeraga menurut pengamatan Meiske")

    refs = """anggiyohanespardede. (Tahun/versi publikasi belum diverifikasi). *BISINDO 40 Kata mp4* [Dataset]. Kaggle. [Sumber yang diberikan Meiske](https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data). Lisensi MIT menurut keterangan pengguna 16 November 2026; versi unduhan perlu dilengkapi.

Referensi lisensi: [teks MIT yang ditautkan pengguna](https://www.mit.edu/~amini/LICENSE.md). Bukti kebutuhan dan tenggat: [klarifikasi 16 November](docs/audit-meiske-2026-11-15/clarifications_2026-11-16.json) dan [keputusan scope Meiske](docs/Keputusan_Scope_Meiske_2026-11-16.md).

"""
    text = text.replace('<a id="lampiran"></a>', refs + '<a id="lampiran"></a>')
    return text, records
