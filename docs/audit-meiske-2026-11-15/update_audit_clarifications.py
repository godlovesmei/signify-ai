"""Reconcile the audit and current plan with the user's explicit follow-up."""
from pathlib import Path
import json
import re

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[1]
path = ROOT / "docs/Audit_Revisi_Plan_TA_Meiske_2026-11-15.md"
text = path.read_text()
if "## Klarifikasi scope 16 November" in text:
    raise SystemExit("Clarifications already applied; review rather than replay this update.")

start = text.index("## 5 Plan eksekusi final")
end = text.index("## 6 Pertanyaan terbuka", start)
old_plan = text[start:end]
(OUT / "plan-referensi-sebelum-klarifikasi.md").write_text(
    "# Referensi estimasi sebelum klarifikasi 16 November\n\n"
    "Plan ini adalah riwayat audit sebelum pengguna menetapkan sumber Kaggle/satu pemeraga, "
    "pengenalan otomatis tanpa tombol, serta pendaftaran 7 Desember. Untuk pelaksanaan gunakan "
    "[plan terbaru](../Keputusan_Scope_Meiske_2026-11-16.md). Ini bukan plan aktif.\n\n" + old_plan)

scope = (ROOT / "docs/Keputusan_Scope_Meiske_2026-11-16.md").read_text()
a = scope.index("## Plan 15 hari kerja menuju 7 Desember")
b = scope.index("## Bukti tambahan untuk pengenalan otomatis", a)
current_plan = scope[a:b].replace("## Plan 15 hari kerja menuju 7 Desember", "## 5 Plan eksekusi final", 1)
current_plan += """Metrik rejection U-01–U-04 tetap dipisahkan sesuai Bab III. Tambahkan event precision/recall/F1, miss, duplikasi dan false commits saat idle pada stream beranotasi. Target P95 akhir gerakan–render ≤1.000 ms memasukkan endpointing, bukan hanya session.run/API. Threshold dan target dipilih/dibekukan pada development sebelum test; hasil tetap [HASIL EKSPERIMEN: akan diisi]. Metode matching, rencana stream dan batas data sintetis/kamera nyata tersedia pada [bukti otomatis](Keputusan_Scope_Meiske_2026-11-16.md#bukti-tambahan-untuk-pengenalan-otomatis).

Rincian 15 task teknis T00–T14 dan estimasi normal disimpan sebagai [referensi sebelum klarifikasi](audit-meiske-2026-11-15/plan-referensi-sebelum-klarifikasi.md); ID T pada tabel temuan tetap menunjuk riwayat itu. Plan aktif D01–D09 di atas menggantikannya dan memuat pemetaan T ke D. Ekspor ZIP baru tetap tanggung jawab modul Bunga; integrasi Meiske ditargetkan sampai kandidat tersimpan dan kembali ke pengenalan.

"""
text = text[:start] + current_plan + text[end:]

insert = """## Klarifikasi scope 16 November

Sumber data dinyatakan Meiske berasal dari Kaggle `anggiyohanespardede/bisindo-40-kata-mp4`, dengan satu pemeraga menurut pengamatannya dan lisensi MIT pada halaman dataset. Informasi pengguna serta batas verifikasinya disimpan dalam [klarifikasi](audit-meiske-2026-11-15/clarifications_2026-11-16.json). Dataset tidak disebut mandiri. Kebutuhan pengenalan adalah otomatis kata berulang tanpa tombol per kata pada desktop/mobile; fallback menuju recorder Bunga dan kembali menjadi loop interaksi/data, dengan retraining tetap manual.

Tanggal 7 Desember 2026 adalah pendaftaran sidang; tanggal pelaksanaan sidang belum diberikan. Tersedia 21 hari kalender atau 15 hari Senin–Jumat dari 16 November sebelum pendaftaran. [Keputusan dan plan terbaru](Keputusan_Scope_Meiske_2026-11-16.md) menggantikan target delapan minggu serta mode percobaan manual pada revisi awal. Tabel temuan tetap menilai naskah asli/snapshot kode; keterangan terbaru dipisahkan dari bukti pemeriksaan file sebelumnya.

"""
text = text.replace("## 1 Ringkasan eksekutif", insert + "## 1 Ringkasan eksekutif", 1)
text = text.replace("4. Sumber/izin, signer, sesi/induk, semantik BISINDO, dan split belum terverifikasi; jumlah berkas belum membuktikan generalisasi.",
                    "4. Sumber Kaggle, satu pemeraga dan MIT telah dijelaskan Meiske; hubungan take, versi unduhan, label linguistik dan split masih perlu dicatat. Evaluasi utama satu pemeraga.")
text = text.replace("6. Utamakan sampling timestamp dengan durasi asli, normalisasi relatif tubuh, mask observasi, serta padding/lengths; uji 64 langkah sebagai ablation.",
                    "6. Utamakan durasi asli, mask/lengths dan segmentasi otomatis dengan re-arm; classifier klip tidak cukup untuk membuktikan pengenalan berulang.")
text = text.replace("10. Prioritas pelaksanaan ialah validitas data dan split, baru ekstraksi/model, integrasi, pembekuan, serta test akhir. Bukti setiap butir dirinci pada bagian 2.",
                    "10. Plan aktif 15 hari kerja menargetkan kandidat 4 Desember sebelum pendaftaran 7 Desember; estimasi normal 33–44 hari tidak muat. Risiko milestone dinyatakan eksplisit.")
text = text.replace("Asal mandiri, izin, jumlah signer, sesi/induk, dan kebenaran label belum terbukti. Hash unik bukan bukti sampel independen",
                    "Klaim mandiri pada naskah asli dikoreksi: sumber Kaggle, MIT dan satu pemeraga menurut Meiske 16 Nov. Versi unduhan, hubungan take/induk dan label linguistik belum dibuktikan; hash unik bukan independensi")
text = text.replace("Konfirmasi pemilik, penilaian BISINDO, manifest sumber dan grup sebelum training; T01–T03",
                    "Catat provenance dan split take/grup untuk satu pemeraga; label sumber dibedakan dari penilaian linguistik. Prototipe teknis dapat dimulai dengan batas klaim; D01/D02")
text = text.replace("Prioritaskan grup signer dan induk, laporkan jumlah aktual tiap kelas; fail bila grup overlap atau kelas hilang; T03",
                    "Pada satu pemeraga, pisahkan take/induk/duplikasi; jangan memberi klaim signer-independent; laporkan jumlah aktual dan batas independensi; D01")
text = text.replace("Tahap awal preview kualitas/progres dan satu hasil final; evaluasi prefix terpisah jika fitur ditambahkan; T08",
                    "Segmenter otomatis membentuk klip lengkap, satu hasil per segmen, re-arm dan uji stream; jangan commit tiap prefiks/window; D02/D05/D07")
text = text.replace("P95 ≤1.000 ms masih target", "P95 ≤1.000 ms masih target, kini harus memasukkan endpointing otomatis")
text = text.replace("Benchmark terpisah durasi capture, ekstraksi/model/backend, akhir capture–render, cold start dan konkurensi; T13",
                    "Ukur akhir gerakan–render termasuk segmentasi, cold/warm, FPS dan konkurensi pada desktop/mobile; D08")

pos = text.index("\n\nHal yang sudah tepat:")
new_rows = """
| A29 | Laporan asli §1.4.3/§3.4.4; [klarifikasi 16 Nov](audit-meiske-2026-11-15/clarifications_2026-11-16.json), recognition_trigger | Mode manual awal–akhir pada naskah/revisi pertama tidak sesuai pilihan pengguna: kata berulang otomatis tanpa tombol per kata. Akurasi klip tidak mengukur boundary atau duplikasi | Tinggi | Tambah segmenter, WAIT_NEUTRAL/re-arm, idle/transisi/ulang kata sama, event metrics dan latensi termasuk endpointing; D02/D05/D07 |
| A30 | [Klarifikasi jadwal](audit-meiske-2026-11-15/clarifications_2026-11-16.json), schedule; estimasi audit sebelumnya 33–44 hari | Pendaftaran 7 Desember menyisakan 21 hari kalender/15 hari Senin–Jumat dari 16 Nov. Plan normal tidak muat; tanggal sidang belum diketahui | Kritis jadwal | Plan D01–D09 yang agresif, kandidat 4 Des; hentikan scope tambahan, laporkan gate gagal dan jangan menjanjikan generalisasi tanpa data |
"""
text = text[:pos].rstrip() + "\n" + new_rows.strip() + text[pos:]
change_count = len(json.loads((OUT / "changes.json").read_text()))
text = re.sub(r"Seluruh \d+ perubahan substantif", f"Seluruh {change_count} perubahan substantif", text)
intro = "Berikut indeks perubahan agar pembaca dapat memeriksa alasan dan dampaknya tanpa mencari diff sendiri."
text = text.replace(intro, intro + " R01–R28 merekam revisi audit pertama; R29–R55 mengintegrasikan klarifikasi pengguna. Baris di bawah yang mendeskripsikan revisi awal dibaca bersama pembaruan sumber/otomatis/jadwal berikut.")
pos = text.index("\n\n**Keputusan hasil eksperimen:**")
rows = """
| I/III/IV/V dan abstrak · klarifikasi terbaru | Sumber mandiri/asal belum diketahui dan pemeraga belum diketahui pada revisi awal | Kaggle, MIT dan satu pemeraga menurut Meiske; metadata versi/induk serta validitas linguistik tetap terbatas | Mengikuti jawaban pengguna tanpa mengarang metadata. R29–R37, R49, R52–R55 |
| I/II/III · pengenalan otomatis | Percobaan dengan awal–akhir eksplisit dan kontrol mulai/selesai per kata | Stream kamera, segmenter otomatis, hasil sekali per segmen, re-arm dan pengulangan kata sama | Pengguna menolak tombol per kata. R31/R34/R38/R40–R44 |
| III/IV · pembuktian otomatis | Evaluasi klip/latensi sesudah capture | Event precision/recall, miss/duplikasi/idle dan akhir gerakan–render termasuk endpointing | Menilai tuntutan produk yang sebenarnya. R46/R48/R51 |
| III · tenggat dan training | Estimasi normal 33–44 hari; grid delapan config dan tiga seed | Plan 15 hari kerja, LSTM/GRU-64 minimum dan jumlah seed aktual; pendaftaran bukan sidang | Estimasi lama tidak cocok untuk 7 Desember. R33/R39/R47/R50 |
| I/III · loop kontribusi | Konteks kegagalan sampai kontribusi/ekspor | Handoff pilihan pengguna sampai kandidat tersimpan dan kembali; model tetap memerlukan retraining manual | Perpindahan fitur tidak berarti model langsung belajar. R45 |
"""
text = text[:pos].rstrip() + "\n" + rows.strip() + text[pos:]

start = text.index("## 4 Pemetaan feedback penguji")
end = text.index("## 5 Plan eksekusi final", start)
feedback = text[start:end]
for old, new in [("T01–T03", "D01"), ("T03", "D01"), ("T04", "D02"),
                 ("T06/T12/T14", "D03/D07/D09"), ("T06", "D03"),
                 ("T05/T10/T12", "D01/D07"), ("T04/T05/T12", "D01/D02/D07"),
                 ("T07/T11/T12", "D04/D07"), ("T10/T12", "D07")]:
    feedback = feedback.replace(old, new)
feedback = feedback.replace("D02/T05/T12", "D01/D02/D07")
feedback += "Pengujian stream otomatis dengan boundary/duplikasi/kata terlewat ditambahkan pada III §3.2.4/§3.5 dan D02/D05/D07. Bunga tetap memiliki modul kurasi; laporan Meiske menyatakan label sumber dan batas satu pemeraga. Pemeraga tambahan belum diasumsikan tersedia.\n\n"
text = text[:start] + feedback + text[end:]

start = text.index("## 6 Pertanyaan terbuka")
text = text[:start] + """## 6 Pertanyaan terbuka yang perlu dijawab

Sumber Kaggle, satu pemeraga menurut Meiske, lisensi MIT menurut halaman yang dilihat Meiske, target desktop/mobile, pengenalan otomatis tanpa tombol dan pendaftaran 7 Desember sudah dijawab. Informasi tersebut tidak ditanyakan ulang. Yang masih diperlukan:

1. Tanggal/versi unduhan Kaggle serta apakah 50 file per kelas merupakan take terpisah atau turunan rekaman induk. Jangan menyimpulkan sesi dari nomor file.
2. Perangkat training dan pasangan perangkat/browser desktop/mobile yang akan menjadi lingkungan benchmark; dukungan semua desktop/mobile tidak otomatis terbukti.
3. Kesiapan Bunga untuk koordinasi penilai BISINDO/pemeraga tambahan serta siapa penanggung jawab anotasi stream nyata. Ketersediaannya belum dikonfirmasi; prototipe teknis tetap dapat dikerjakan dengan label sumber dan batas klaim yang eksplisit.
4. Tanggal pelaksanaan sidang dan tenggat pengumpulan laporan/artefak, yang mungkin berbeda dari pendaftaran 7 Desember; ketersediaan hari kerja Meiske untuk plan 15 hari.
5. Versi cabang/deployment dan migrasi yang benar-benar aktif; audit workspace tidak membuktikan keadaan remote.

Handoff Meiske ditargetkan sampai kontribusi tersimpan dan kembali ke pengenalan; kebutuhan demonstrasi bersama sampai ekspor/loader dapat disepakati terpisah. Tidak ada asumsi penambahan label atau retraining otomatis setelah upload.
"""
path.write_text(text)
print("Updated current audit; previous normal plan preserved as a historical reference")
