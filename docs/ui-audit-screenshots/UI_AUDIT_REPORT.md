# Laporan Audit Antarmuka Menyeluruh (`signify-ai`)

- **Tanggal Audit Awal:** 2026-11-29
- **Tanggal Verifikasi Pasca-Perbaikan (Cakupan Meiske):** 2026-11-30
- **Cakupan Matriks:** 18 skenario × 2 locale (`id`, `en`) × 2 tema (`light`, `dark`) × 2 viewport (`desktop 1440×900`, `mobile 390×844`) = **144 tangkapan layar**
- **Arsitektur Pengujian:**
  - **Fase A (`production`):** `next build && next start` di `127.0.0.1:3100` + `supabase-mock.mjs` (`127.0.0.1:54321`) — **104 skenario** (metrik LCP produksi akurat; diperbarui penuh pasca-perbaikan 2026-11-30)
  - **Fase B (`dev-mode`):** `next dev --webpack` terisolasi di `127.0.0.1:3101` + `supabase-mock.mjs` (`127.0.0.1:55431`) + `dataset-api-mock.mjs` (`127.0.0.1:54322`) — **40 skenario** (cakupan Bunga — sengaja tidak diubah agar dapat dilanjutkan setelah push)
- **Data Telemetri Mentah:** [audit-metrics.json](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/audit-metrics.json)

---

## 0. Status Verifikasi Pasca-Perbaikan (2026-11-30 — Cakupan Meiske)

Seluruh perbaikan pada cakupan Meiske (global token/tema/hidrasi, landing `/`, dokumentasi `/how-it-works`, `/research`, `/terms-condition`, `/button`, shell workspace, sidebar, navigasi mobile, dialog pengaturan, `/translate`, `/words`, `/practice`, `/history`, dan `/profile`) telah selesai diterapkan dan diverifikasi ulang pada build produksi Fase A (**104/104 skenario**):

| Metrik Fase A (104 Skenario Produksi) | Sebelum Perbaikan | Sesudah Perbaikan | Status |
|---|---|---|---|
| Uncaught Runtime / Hydration Errors (`#418`) | 4 / 104 (`06-button-showcase` dark) | **0 / 104** | ✅ Selesai |
| Aksesibilitas `axe-core` — **Critical** | 4 / 104 (`aria-required-children`) | **0 / 104** | ✅ Selesai |
| Aksesibilitas `axe-core` — **Serious** | 76 / 104 (`color-contrast`) | **0 / 104** | ✅ Selesai |
| Aksesibilitas `axe-core` — **Moderate** | 56 / 104 (nested `<main>`/`<aside>`, missing `<h1>`, heading order) | **0 / 104** | ✅ Selesai |
| Aksesibilitas `axe-core` — **Minor** | 0 / 104 | **0 / 104** | ✅ Selesai |
| Console Errors (App) | 0 / 104 | **0 / 104** | ✅ Selesai |
| Theme / Locale / Overflow / Broken Images | 0 / 104 | **0 / 104** | ✅ Selesai |
| Produksi LCP Good (`≤ 2500ms`) | 104 / 104 (maks `856ms`) | **101 / 101 terukur Good** (maks `789ms`, 0 warning `fetchpriority`) | ✅ Selesai |
| Vitest Unit & Integration Tests | 58 file / 296 tes lulus | **58 file / 296 tes lulus** | ✅ Lulus |
| TypeScript (`tsc --noEmit`) & ESLint (`--max-warnings=0`) | — | **0 error, 0 warning** | ✅ Lulus |

> **Batas Cakupan Handoff untuk Bunga (Tidak Tersentuh):**
> File dan halaman berikut sengaja **tidak diubah** dan menjadi daftar tindak lanjut untuk Bunga:
> - Halaman `/reference` (`app/[locale]/(workspace)/reference/**`) — catatan visual: overflow label `"ISYARAT TERVERIFIKASI"` di mobile `390px` & lazy-loading gambar kartu teratas.
> - Seluruh halaman dan fitur Dataset & Kurator (`/contributions`, `/contributions/new`, `/contributions/[id]`, `/contributions/review`, `/curator`, `/admin/curators`, `components/features/dataset/**`, `DatasetRoleNavigation.tsx`, `DevelopmentLogin.tsx`, `lib/dataset/**`, `hooks/useDataset*`, `styles/dataset.css`, serta kunci `workspace.contributions` di `messages/*.json`) — sisa temuan Fase B (`40` Serious `color-contrast`, `8` Moderate landmark `<aside>`, CLS `0.118–0.129`, dan alignment filter `/curator`).
>
> *Catatan: Bagian 1 ke bawah menyimpan baseline laporan audit awal (2026-11-29) sebagai referensi pembanding sebelum perbaikan dan panduan kerja lanjutan untuk cakupan Bunga.*

---

## 1. Ringkasan Eksekutif (Baseline Audit Awal 2026-11-29)

| Indikator Audit | Hasil | Status |
|---|---|---|
| Total Skenario Selesai | **144 / 144** (`runErrors: 0`) | ✅ Pass |
| Screenshot Non-Empty Tersimpan | **144 / 144** di `docs/ui-audit-screenshots/` | ✅ Pass |
| Kesesuaian Tema (`light`/`dark`) | **144 / 144** (`themeMismatches: 0`) | ✅ Pass |
| Kesesuaian Locale (`id`/`en`) | **144 / 144** (`localeMismatches: 0`) | ✅ Pass |
| Redirect `/admin/curators` → `/curator` (`id` & `en`) | **2 / 2** lulus | ✅ Pass |
| Security Headers (`CSP`, `X-Frame-Options`, `nosniff`, `COOP`, `COEP`, `Permissions-Policy`, `Referrer-Policy`) | **144 / 144** lengkap (`missingSecurityHeaderRuns: 0`) | ✅ Pass |
| Broken Images (`naturalWidth === 0`) | **0 / 144** | ✅ Pass |
| Document/Main Horizontal Overflow (`scrollWidth > clientWidth`) | **0 / 144** *(catatan: ada clipping visual di dalam `overflow-hidden`, lihat Bagian 5)* | ⚠️ Catatan Visual |
| Performa LCP Produksi (Fase A, 104 skenario) | **104 / 104 Good** (`≤ 2500ms`, maks **`856ms`**) | ✅ Pass |
| CLS Fase A (Produksi) / Fase B (Dataset) | Fase A: **`≤ 0.0091`** (Good) · Fase B: **`0.118–0.129`** (Needs Improvement) | ⚠️ Perlu Perbaikan CLS Dataset |
| Aksesibilitas (`axe-core`) — **Critical** | **4 / 144** skenario (`07-translate` desktop) | ❌ P0 |
| Aksesibilitas (`axe-core`) — **Serious** | **116 / 144** skenario (16 dari 18 target — `color-contrast`) | ❌ P1 |
| Aksesibilitas (`axe-core`) — **Moderate** | **64 / 144** skenario (nested `<main>`, missing `<h1>`, heading order, nested `<aside>`) | ⚠️ P1/P2 |
| Uncaught Runtime Exception (`pageerror`) | **4 / 144** skenario (`06-button-showcase` dark mode — React Error `#418`) | ❌ P0 |
| Real HTTP 4xx/5xx Network Errors | **0 / 144** *(27 `ERR_ABORTED` adalah RSC prefetch cancellation normal)* | ✅ Pass |
| Real App Console Errors | **0 / 144** *(16 WebSocket 404 pada `/curator` & `/contributions/review` adalah artefak mock Supabase tanpa Realtime server)* | ℹ️ Artefak Mock |

---

## 2. Roadmap Prioritas Perbaikan (`P0`–`P3`)

### 🔴 P0 — Critical (Perbaiki Pertama)

1. **Runtime Hydration Error (`Minified React error #418`) pada Dark Mode**
   - **Bukti Runtime:** Terjadi di 4/4 run dark mode `/button` (`id__dark__desktop__06-button-showcase.png`, `id__dark__mobile__06-button-showcase.png`, `en__dark__desktop__06-button-showcase.png`, `en__dark__mobile__06-button-showcase.png`).
   - **Akar Masalah:** [PreferencesProvider.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/providers/PreferencesProvider.tsx#L105-L110) membaca `localStorage` (`readStoredTheme`) dan `window.matchMedia` (`getSystemPreference`) langsung pada inisialisasi `useState`, sehingga teks SSR (`light`) berbeda dari klien (`dark`) saat dirender di [button/page.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/button/page.tsx#L190). Pola risiko hidrasi serupa juga ada pada [practice/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/practice/_content.tsx#L240-L247) (`Math.random()` & `matchMedia`) serta pembacaan `window.location.search` di [contributions/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/contributions/_content.tsx#L25), [contributions/new/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/contributions/new/_content.tsx#L12-L15), dan [ContributionRecorder.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/features/dataset/ContributionRecorder.tsx#L19-L38).
   - **Rekomendasi:** Inisialisasi state dari nilai deterministik yang aman untuk SSR, lalu sinkronkan nilai klien (`localStorage`, `matchMedia`, `searchParams`) di dalam `useEffect` (atau `useSearchParams()`).

2. **Aksesibilitas Critical (`aria-required-children`, WCAG 2.0 A / 1.3.1) pada `/translate`**
   - **Bukti Runtime:** 4/4 run desktop `/translate` (`id`/`en`, `light`/`dark`).
   - **Akar Masalah:** [SentenceBuilder.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/features/translation/SentenceBuilder.tsx#L72-L85) menempatkan `role="list"` pada container strip huruf, tetapi saat `isEmpty` merender `<span>` tanpa `role="listitem"`.
   - **Rekomendasi:** Hapus `role="list"` saat kosong (atau tampilkan teks empty state di luar elemen `role="list"`).

3. **Teks Hero Bahasa Inggris Terpotong di Mobile (`390px`)**
   - **Bukti Visual:** [en__light__mobile__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__01-home.png) dan [en__dark__mobile__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__01-home.png) — judul `"Silent communication,"` terpotong di sisi kanan menjadi `"Silent communicatio"` (tidak terdeteksi oleh `scrollWidth` karena tersembunyi oleh `overflow-hidden`).
   - **Akar Masalah:** [page.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/page.tsx#L859) memakai `text-[52px]` statis pada breakpoint mobile.
   - **Rekomendasi:** Gunakan ukuran responsif seperti `text-[clamp(2.25rem,10vw,3.25rem)] sm:text-[68px] lg:text-[88px]` + `text-balance` dan `break-words`.

4. **Aksi Destruktif Permanen Tanpa Konfirmasi / Undo**
   - **Akar Masalah (Audit Kode):**
     - [history/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/history/_content.tsx#L131) (`Clear All`) dan [history/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/history/_content.tsx#L207) (`Delete` sesi) langsung menghapus data permanen di database.
     - [practice/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/practice/_content.tsx#L915) (`Reset Progress`) langsung menghapus statistik latihan permanen.
   - **Rekomendasi:** Tambahkan dialog konfirmasi (`Dialog`) atau jendela *Undo* sebelum menjalankan mutasi penghapusan.

---

### 🟠 P1 — High (Perbaiki Segera)

1. **Pelanggaran Kontras Warna Massal (`color-contrast`, WCAG 2.0 AA / 1.4.3 — 116 dari 144 skenario)**
   - **Akar Masalah Utama:**
     - Token `--color-text-muted: #6b6b7e` (`text-cohere-muted` / `text-cohere-slate`) pada background gelap `#17171c` ([globals.css](file:///home/meiske/pbl-project/signify-ai/apps/frontend/styles/globals.css#L141-L147)) hanya memiliki rasio kontras ~3.4:1 (di bawah batas 4.5:1) → memengaruhi `/button` (30 node), `/reference` (27 node), `/profile` (18–19 node), `/practice` (11 node), dan header role `KURATOR`/`CURATOR` pada 5 halaman dataset.
     - Kelas `text-white/45` pada panel kamera gelap (`/translate` & `/settings-dialog`, 12–22 node) dan `.opacity-70` di `WordCameraConsole` (`/words`, 8–9 node).
     - `.text-[var(--color-accent)]` pada latar terang di `/research` dan `/terms-condition`.
     - `.text-[#2d5a4a]/70` dan badge warna hangat di `/` (`01-home`).
   - **Rekomendasi:** Tingkatkan kecerahan `--color-text-muted` di `.dark` (mis. `#9494a8` → ≥ 5.2:1) dan gelapnya pada `:root` agar memenuhi ≥ 4.5:1; ganti `text-white/45` minimal menjadi `text-white/70`.

2. **Teks Keluar Batas Kartu & Terpotong di Mobile (`390px`)**
   - **Bukti Visual 1 (`/reference` ID mobile):** [id__dark__mobile__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__12-reference.png) — label `"ISYARAT TERVERIFIKASI"` pada kartu statistik kanan keluar melewati garis border kanan (`grid-cols-3` terlalu sempit untuk kata 13 huruf uppercase).
   - **Bukti Visual 2 (Mobile Bottom Nav ID di semua halaman workspace):** [id__dark__mobile__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__07-translate.png) — tab pertama terpotong menjadi `"TERJEMAHK..."`. Di [messages/id.json](file:///home/meiske/pbl-project/signify-ai/apps/frontend/messages/id.json#L39-L50), item lain punya label ringkas (`KATA`, `LATIHAN`, `REKAM`, `LAINNYA`), namun `translate` belum memiliki label pendek (mis. `"Alfabet"` atau `"Terjemah"`).

3. **Landmark HTML Ganda (`<main>` Bersarang) & Halaman Tanpa `<h1>`**
   - **Bukti Runtime & Kode:** 32 skenario (`07-translate`, `08-settings-dialog`, `09-words`, `10-practice`) melanggar `landmark-no-duplicate-main` & `landmark-main-is-top-level`; 16 skenario (`07-translate`, `10-practice`) melanggar `page-has-heading-one`; 12 skenario (`05-terms-condition`, `16-contributions-detail`) melanggar `landmark-complementary-is-top-level`.
   - **Lokasi:** [WorkspaceShell.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/layout/WorkspaceShell.tsx#L124) sudah menyediakan `<main id="workspace-main">`, namun [translate/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/translate/_content.tsx#L393), [words/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/words/_content.tsx#L512), dan [practice/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/practice/_content.tsx#L750) merender `<main>` lagi di dalamnya.

4. **Konten Below-the-Fold Tersembunyi (`opacity: 0` / Bergeser) Sebelum Scroll pada Landing & Dokumentasi**
   - **Bukti Visual:** [id__light__desktop__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__01-home.png), [id__light__desktop__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__03-how-it-works.png), [id__light__desktop__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__04-research.png), dan [id__dark__desktop__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__05-terms-condition.png).
   - **Dampak:** Konten dokumentasi dan landing section tampak kosong atau terpotong saat cetak/PDF, loncatan anchor TOC (`#section`), atau sebelum IntersectionObserver terpicu.
   - **Rekomendasi:** Pertimbangkan fallback CSS `@media print` & `prefers-reduced-motion`, gunakan reveal ringan berbasis `opacity`/`translateY` tanpa `translateX` keluar viewport, dan pastikan target anchor/TOC langsung terlihat (`opacity: 1`).

5. **Kontrol Aksesibilitas & Keyboard Rusak pada Modal/Drawer/Form**
   - [SettingsDrawer.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/layout/SettingsDrawer.tsx#L371) (`:371,425,474,537,548`): 5 `<section aria-labelledby="settings-*">` merujuk ID yang tidak pernah dirender oleh `SectionHeading` (`:68-85`), dan slider range (`:166-188`) memakai `opacity-0` tanpa ring `focus-within`.
   - [practice/_content.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/%28workspace%29/practice/_content.tsx#L904-L908): Dua `<Switch>` di Session Config dialog tidak punya `<label htmlFor>` / `aria-label`.
   - [PracticeGuide.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/features/translation/PracticeGuide.tsx#L83-L89) & [LoginModal.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/auth/LoginModal.tsx#L81-L164): Kurang focus trap/restoration (`PracticeGuide` juga belum punya `role="dialog"` dan handler `Escape`; `LoginModal` memakai `<h1>` di dalam modal).
   - [LandingNavbar.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/layout/LandingNavbar.tsx#L346-L370): Mega-menu hanya membuka via `onMouseEnter`/`onFocus` tanpa toggle `onClick` atau tutup via `Escape`.
   - [Footer.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/layout/Footer.tsx#L103-L192): Input newsletter memakai `outline-none` tanpa `focus-visible` ring, `<form action="#">` belum punya handler, dan tombol Kelola Cookie (`:192`) no-op.
   - Skip-to-content link hanya ada di `(documentation)/layout.tsx`, belum ada di `/` dan `WorkspaceShell.tsx`.

---

### 🟡 P2 — Medium (Peningkatan Kualitas UX, Performa & Konsistensi)

1. **Optimasi LCP Image Discovery & CLS Dataset (`0.118–0.129`)**
   - `01-home`: Tambahkan `fetchPriority="high"` / `priority` pada gambar hero `/hero.png`.
   - `12-reference`: 12 kartu alfabet teratas (`/alfabet/A.jpg`–`L.jpg`) di viewport awal masih memakai `loading="lazy"` — hapus lazy-loading untuk 6–8 kartu pertama di atas fold.
   - `15-contributions-new`: Gambar referensi `/alfabet/A.jpg` di viewport awal memiliki `loading="lazy"` dan tanpa `fetchPriority="high"`.
   - `14–18` (Dataset & Curator): **CLS `0.118–0.129`** (> batas Good `0.10`) terjadi karena pergeseran layout saat `DatasetRoleNavigation` dan tabel async selesai dimuat → reservasi tinggi minimum skeleton/navigasi agar CLS < `0.05`.
   - Raw `<img>` tanpa `width`/`height` eksplisit di [AutoAvatar.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/ui/AutoAvatar.tsx#L56-L62), [TargetBlock.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/features/practice/TargetBlock.tsx#L25-L57), dan [PracticeGuide.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/features/translation/PracticeGuide.tsx#L126-L297).

2. **Touch Targets Mobile (`< 44×44px`) & Spacing Mobile Bottom Nav**
   - Tombol layar penuh kamera (`24×24px` di `/translate` & `/practice`, `32×32px` di `/words`), tombol switch `32×18px` di `SettingsDrawer`, `<summary>` FAQ (`27px` tinggi) di `/how-it-works`, serta link TOC (`34px` tinggi) di `/research` & `/terms-condition` berada di bawah rekomendasi 44×44px.
   - Pada mobile halaman dataset (`14-contributions`, `17-curator`), kombinasi `reserveSpace` pada `MobileBottomNav` dan `.dataset-page` menyisakan area kosong gelap di bawah bottom nav pada render full-page.
   - Modal/drawer scrollable belum memiliki `overscroll-contain` (`dialog.tsx:75`, `LoginModal.tsx:94`, `SettingsDrawer.tsx:369`, `MobileBottomNav.tsx:120`, `WordVocabularyModal.tsx:239`, `WordDiagnosticsDrawer.tsx:111`).

3. **Konsistensi Visual UI/UX (Dari Inspeksi Screenshot)**
   - **Desktop `/translate` ([id__light__desktop__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__07-translate.png)):** Tombol `"Bersihkan kalimat"` membungkus menjadi 2 baris di dalam pill (tidak sejajar dengan `Spasi` & `Dengar`), dan teks `"Bersihkan kalimat"` duplikat di header `RIWAYAT`.
   - **Desktop `/practice` ([id__light__desktop__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__10-practice.png)):** Panel `KONTROL` mencampur 3 gaya tombol (pill, teks tanpa border, dan kotak `rounded-sm`). Di mobile ([id__dark__mobile__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__10-practice.png)), tombol utama `"Aktifkan kamera"` terpotong oleh bottom nav pada layar pertama.
   - **Desktop `/curator` ([en__light__desktop__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__17-curator.png)):** Label `"Filter contribution status"` di atas `<select>` membuat baseline dropdown lebih rendah dari kolom `"Search proposed words"`, dan prefix ID `"KON-"` tetap berbahasa Indonesia pada locale `en`.
   - **Dark Mode `<meta name="theme-color">` & Native `<select>`:** [layout.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/layout.tsx#L108) memakai `#000000` alih-alih `#17171c`; `globals.css` belum menyertakan `color-scheme: dark`/`light` secara deklaratif; beberapa `<select>` di halaman dataset belum mengatur warna teks eksplisit untuk Windows dark mode.

4. **Animasi & `prefers-reduced-motion`**
   - 16 lokasi masih menggunakan `transition-all` (ganti dengan properti eksplisit).
   - 13 progress bar / indikator menganimasikan properti layout (`width`, `height`, `left`, `max-height`) alih-alih `transform: scaleX/scaleY`.
   - `useTypewriter` dan marquee di [page.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/app/%5Blocale%5D/page.tsx#L275-L675) serta beberapa animasi `motion` (`repeat: Infinity`) belum menghormati `prefers-reduced-motion` dan tidak memiliki kontrol pause/stop.

---

### 🟢 P3 — Low (Polish & Kebersihan Kode)

- **Ikon Dekoratif:** Tambahkan `aria-hidden="true"` pada ikon Lucide/SVG dekoratif di navbar, sidebar, landing page, dan komponen fitur.
- **Tipografi & Format:** Ganti ASCII `...` → `…` (termasuk `11111111....1111` di `/profile` dan pesan loading di `messages/*.json`), `" x "` → `" × "` di detail kontribusi, dan tambahkan `tabular-nums` pada angka statistik dinamis (`history`, `profile`, `reference`, `contributions`, `curator`) serta `min-w-0` pada flex children yang memiliki teks panjang.
- **i18n & Brand:** Bungkus brand `SignifyAI` dengan `translate="no"`, dan ganti sisa string Inggris hardcoded (`", latest"` di `SentenceBuilder.tsx:92`, `"attempt: "` di `WordDecisionPanel.tsx:113`, `"unmirrored"` di `WordDiagnosticsDrawer.tsx:186`) dengan key terjemahan `next-intl` serta `Intl.NumberFormat`.
- **Form Attributes:** Tambahkan atribut `name`, `autoComplete`, dan `spellCheck={false}` pada input email/pencarian; tambahkan `type="button"` pada tombol non-submit di `PracticeGuide.tsx` dan `translate/_content.tsx:537`.
- **URL State & Tab ARIA:** Migrasi tab mobile di `/translate` dan `/words` agar memakai `role="tablist"` / `role="tab"` / `aria-selected`, serta sinkronkan filter/pencarian halaman koleksi & kurasi ke query params URL.
- **Catatan E2E Lama:** [workspace.spec.ts](file:///home/meiske/pbl-project/signify-ai/apps/frontend/tests/e2e/workspace.spec.ts#L29-L49) (`TC-028`) masih mencari tombol `"Pengaturan"` langsung di bottom nav mobile, padahal di [MobileBottomNav.tsx](file:///home/meiske/pbl-project/signify-ai/apps/frontend/components/layout/mobile-nav/MobileBottomNav.tsx#L106-L171) tombol tersebut kini berada di dalam sheet `"Lainnya"` / `"More"`.

---

## 3. Ringkasan Metrik per Route (18 Target)

| # | Target | Fase | LCP Desktop (Avg / Max) | LCP Mobile (Avg / Max) | Max TTFB | Max CLS | Elemen LCP | A11y (`C/S/M`) | Temuan Utama |
|---|---|---|---|---|---|---|---|---|---|
| 01 | `01-home` | Prod (A) | 204ms / 227ms (Good) | 174ms / 180ms (Good) | 15ms | 0.0000 | `H1` | `0 / 1 / 1` | Hero EN terpotong di mobile; `h1->h3` skip; `/hero.png` tanpa `fetchpriority`; `color-contrast` |
| 02 | `02-home-login-dialog` | Prod (A) | 210ms / 248ms (Good) | 161ms / 177ms (Good) | 14ms | 0.0091 | `H1` | `0 / 1 / 1` | Modal memakai `<h1>`; tidak ada focus trap; kontras latar belakang halaman |
| 03 | `03-how-it-works` | Prod (A) | 200ms / 252ms (Good) | 160ms / 176ms (Good) | 110ms | 0.0000 | `H1` | `0 / 0 / 0` | Section below-fold tersembunyi sebelum scroll; `<summary>` FAQ tinggi 27px |
| 04 | `04-research` | Prod (A) | 175ms / 189ms (Good) | 172ms / 217ms (Good) | 34ms | 0.0006 | `H1` | `0 / 1 / 1` | Section below-fold kosong sebelum scroll; kontras `.text-[var(--color-accent)]` light; `landmark-unique` |
| 05 | `05-terms-condition` | Prod (A) | 171ms / 175ms (Good) | 144ms / 168ms (Good) | 40ms | 0.0000 | `H1`, `P` | `0 / 1 / 1` | Section below-fold kosong sebelum scroll; `<aside>` di dalam `<main>`; kontras aksen light |
| 06 | `06-button-showcase` | Prod (A) | 158ms / 166ms (Good) | 139ms / 144ms (Good) | 26ms | 0.0000 | `H1`, `P` | `0 / 1 / 0` | **React Error `#418`** di 4/4 dark mode; 30 node kontras rendah (`text-cohere-slate`) |
| 07 | `07-translate` | Prod (A) | 804ms / 856ms (Good) | 635ms / 748ms (Good) | 36ms | 0.0001 | `P` | **`1 / 1 / 4`** | **Critical `aria-required-children`** (`SentenceBuilder`); tanpa `<h1>`; nested `<main>`; kontras `text-white/45` |
| 08 | `08-settings-dialog` | Prod (A) | 437ms / 497ms (Good) | 337ms / 354ms (Good) | 39ms | 0.0001 | `DIV`/`P` | `0 / 1 / 3` | 5 `aria-labelledby` tanpa ID target; slider tanpa `focus-within`; 22 node kontras |
| 09 | `09-words` | Prod (A) | 437ms / 501ms (Good) | 339ms / 387ms (Good) | 22ms | 0.0001 | `P` | `0 / 1 / 3` | Nested `<main>`; kontras `.opacity-70` di konsol kamera; 10 tap target kecil mobile |
| 10 | `10-practice` | Prod (A) | 401ms / 470ms (Good) | 532ms / 753ms (Good) | 26ms | 0.0006 | `IMG`, `P` | `0 / 1 / 4` | Tanpa `<h1>`; nested `<main>`; 11 node kontras; gaya tombol `KONTROL` tak seragam; CTA mobile terpotong |
| 11 | `11-history` | Prod (A) | 399ms / 486ms (Good) | 433ms / 444ms (Good) | 31ms | 0.0001 | `P` | `0 / 0 / 0` | Bersih secara `axe-core` & overflow; perlu konfirmasi hapus permanen & `aria-expanded` |
| 12 | `12-reference` | Prod (A) | 383ms / 408ms (Good) | 392ms / 427ms (Good) | 22ms | 0.0002 | `IMG` | `0 / 1 / 0` | **Teks `"ISYARAT TERVERIFIKASI"` meluber** di mobile ID; 12 gambar viewport awal `loading="lazy"`; 27 node kontras |
| 13 | `13-profile` | Prod (A) | 329ms / 363ms (Good) | 353ms / 419ms (Good) | 23ms | 0.0001 | `H2`/`H3`/`P` | `0 / 1 / 0` | 18–19 node kontras (`text-mono-label`); `11111111....1111` memakai 4 titik ASCII |
| 14 | `14-contributions` | Dev (B) | 1864ms / 3111ms `[dev]` | 1509ms / 1724ms `[dev]` | 1867ms | **0.1291** | `P` | `0 / 1 / 0` | CLS > 0.10; kontras label `KURATOR`; area kosong di bawah bottom nav mobile |
| 15 | `15-contributions-new` | Dev (B) | 2103ms / 3474ms `[dev]` | 1508ms / 1674ms `[dev]` | 2026ms | **0.1185** | `IMG`, `P` | `0 / 1 / 0` | CLS > 0.10; `/alfabet/A.jpg` viewport awal `loading="lazy"` tanpa `fetchpriority`; kontras label `KURATOR` |
| 16 | `16-contributions-detail` | Dev (B) | 2699ms / 4469ms `[dev]` | 1611ms / 1738ms `[dev]` | 1939ms | **0.1186** | `P`, `H1` | `0 / 1 / 1` | CLS > 0.10; nested `<aside>`; kontras label `KURATOR` |
| 17 | `17-curator` | Dev (B) | 1850ms / 2160ms `[dev]` | 1569ms / 1856ms `[dev]` | 210ms | **0.1209** | `P` | `0 / 1 / 0` | CLS > 0.10; baseline filter vs search tak sejajar; prefix `"KON-"` di EN; kontras `KURATOR` |
| 18 | `18-contributions-review` | Dev (B) | 2190ms / 3246ms `[dev]` | 1498ms / 1597ms `[dev]` | 1891ms | **0.1209** | `P` | `0 / 1 / 0` | Sama dengan `17-curator` (komponen identik); redirect `/admin/curators` → `/curator` lulus |

> **Catatan tentang LCP Fase B (`[dev]`):** Fase B berjalan pada `next dev --webpack` karena `lib/dataset/config.ts` melarang mode lokal di `NODE_ENV=production`. Angka LCP 1.2–4.4 detik pada Fase B mencerminkan kompilasi dev on-demand, bukan performa production bundle; namun temuan **CLS (`0.118–0.129`)** dan **`loading="lazy"`** tetap valid di produksi.

---

## 4. Audit Console, Network & Keamanan

### Console & Page Errors
- **Real App Runtime Error (P0):** `Minified React error #418` pada 4 run dark mode `/button` (`PreferencesProvider` hydration mismatch).
- **Mock Environment Artifact (Bukan Bug Produksi):** 16 run pada `/curator` dan `/contributions/review` mencatat kegagalan koneksi WebSocket `ws://127.0.0.1:55431/realtime/v1/websocket` (404) karena `supabase-mock.mjs` hanya memock REST/Auth HTTP, bukan Supabase Realtime server.

### Network Errors & Privacy
- **HTTP 4xx/5xx pada API/Asset Aplikasi:** **0 error** di seluruh 144 skenario.
- **Aborted RSC Prefetches (Benign):** 27 run halaman publik mencatat `net::ERR_ABORTED` pada `GET /how-it-works?_rsc=...` dan `GET /research?_rsc=...` karena Next.js `<Link>` prefetch dibatalkan saat Playwright menutup tab segera setelah screenshot.
- **External Third-Party Requests:** **0 request keluar** (`externalBlocked: []`), membuktikan halaman bekerja bersih tanpa kebocoran asset pihak ketiga.

### Security Headers Verification
Seluruh 144/144 respons dokumen HTML memverifikasi keberadaan 7 header keamanan dari [next.config.ts](file:///home/meiske/pbl-project/signify-ai/apps/frontend/next.config.ts#L56-L66):
- `x-content-type-options: nosniff`
- `x-frame-options: DENY`
- `content-security-policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'`
- `referrer-policy: strict-origin-when-cross-origin`
- `permissions-policy: camera=(self), microphone=(), geolocation=()`
- `cross-origin-opener-policy: same-origin`
- `cross-origin-embedder-policy: require-corp`

---

## 5. Indeks Lengkap 144 Screenshot (`docs/ui-audit-screenshots/`)

Seluruh 144 file PNG dikumpulkan datar di folder [docs/ui-audit-screenshots/](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/) dengan pola `{locale}__{theme}__{viewport}__{slug}.png`:

| File Screenshot | Locale | Theme | Viewport | Fase | LCP | CLS | A11y (`C/S/M`) | PageErr | Size |
|---|---|---|---|---|---|---|---|---|---|
| [en__dark__desktop__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__01-home.png) | `en` | `dark` | `desktop` | A | 190ms | 0.0000 | 0/1/1 | 0 | 817 KB |
| [en__dark__mobile__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__01-home.png) | `en` | `dark` | `mobile` | A | 178ms | 0.0000 | 0/1/1 | 0 | 1715 KB |
| [en__light__desktop__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__01-home.png) | `en` | `light` | `desktop` | A | 205ms | 0.0000 | 0/0/1 | 0 | 800 KB |
| [en__light__mobile__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__01-home.png) | `en` | `light` | `mobile` | A | 158ms | 0.0000 | 0/1/1 | 0 | 1679 KB |
| [id__dark__desktop__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__01-home.png) | `id` | `dark` | `desktop` | A | 194ms | 0.0000 | 0/1/1 | 0 | 806 KB |
| [id__dark__mobile__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__01-home.png) | `id` | `dark` | `mobile` | A | 180ms | 0.0000 | 0/1/1 | 0 | 1702 KB |
| [id__light__desktop__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__01-home.png) | `id` | `light` | `desktop` | A | 227ms | 0.0000 | 0/0/1 | 0 | 793 KB |
| [id__light__mobile__01-home.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__01-home.png) | `id` | `light` | `mobile` | A | 178ms | 0.0000 | 0/1/1 | 0 | 1674 KB |
| [en__dark__desktop__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__02-home-login-dialog.png) | `en` | `dark` | `desktop` | A | 180ms | 0.0000 | 0/1/1 | 0 | 186 KB |
| [en__dark__mobile__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__02-home-login-dialog.png) | `en` | `dark` | `mobile` | A | 175ms | 0.0000 | 0/1/1 | 0 | 168 KB |
| [en__light__desktop__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__02-home-login-dialog.png) | `en` | `light` | `desktop` | A | 182ms | 0.0000 | 0/0/1 | 0 | 183 KB |
| [en__light__mobile__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__02-home-login-dialog.png) | `en` | `light` | `mobile` | A | 145ms | 0.0000 | 0/1/1 | 0 | 157 KB |
| [id__dark__desktop__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__02-home-login-dialog.png) | `id` | `dark` | `desktop` | A | 231ms | 0.0000 | 0/1/1 | 0 | 176 KB |
| [id__dark__mobile__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__02-home-login-dialog.png) | `id` | `dark` | `mobile` | A | 177ms | 0.0000 | 0/1/1 | 0 | 169 KB |
| [id__light__desktop__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__02-home-login-dialog.png) | `id` | `light` | `desktop` | A | 248ms | 0.0091 | 0/0/1 | 0 | 175 KB |
| [id__light__mobile__02-home-login-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__02-home-login-dialog.png) | `id` | `light` | `mobile` | A | 147ms | 0.0000 | 0/1/1 | 0 | 158 KB |
| [en__dark__desktop__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__03-how-it-works.png) | `en` | `dark` | `desktop` | A | 197ms | 0.0000 | 0/0/0 | 0 | 213 KB |
| [en__dark__mobile__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__03-how-it-works.png) | `en` | `dark` | `mobile` | A | 176ms | 0.0000 | 0/0/0 | 0 | 407 KB |
| [en__light__desktop__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__03-how-it-works.png) | `en` | `light` | `desktop` | A | 162ms | 0.0000 | 0/0/0 | 0 | 205 KB |
| [en__light__mobile__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__03-how-it-works.png) | `en` | `light` | `mobile` | A | 140ms | 0.0000 | 0/0/0 | 0 | 393 KB |
| [id__dark__desktop__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__03-how-it-works.png) | `id` | `dark` | `desktop` | A | 189ms | 0.0000 | 0/0/0 | 0 | 225 KB |
| [id__dark__mobile__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__03-how-it-works.png) | `id` | `dark` | `mobile` | A | 161ms | 0.0000 | 0/0/0 | 0 | 417 KB |
| [id__light__desktop__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__03-how-it-works.png) | `id` | `light` | `desktop` | A | 252ms | 0.0000 | 0/0/0 | 0 | 216 KB |
| [id__light__mobile__03-how-it-works.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__03-how-it-works.png) | `id` | `light` | `mobile` | A | 163ms | 0.0000 | 0/0/0 | 0 | 403 KB |
| [en__dark__desktop__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__04-research.png) | `en` | `dark` | `desktop` | A | 189ms | 0.0000 | 0/0/1 | 0 | 337 KB |
| [en__dark__mobile__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__04-research.png) | `en` | `dark` | `mobile` | A | 217ms | 0.0000 | 0/0/0 | 0 | 635 KB |
| [en__light__desktop__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__04-research.png) | `en` | `light` | `desktop` | A | 149ms | 0.0000 | 0/1/1 | 0 | 326 KB |
| [en__light__mobile__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__04-research.png) | `en` | `light` | `mobile` | A | 162ms | 0.0000 | 0/1/0 | 0 | 593 KB |
| [id__dark__desktop__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__04-research.png) | `id` | `dark` | `desktop` | A | 183ms | 0.0006 | 0/0/1 | 0 | 345 KB |
| [id__dark__mobile__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__04-research.png) | `id` | `dark` | `mobile` | A | 149ms | 0.0000 | 0/0/0 | 0 | 433 KB |
| [id__light__desktop__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__04-research.png) | `id` | `light` | `desktop` | A | 178ms | 0.0006 | 0/1/1 | 0 | 335 KB |
| [id__light__mobile__04-research.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__04-research.png) | `id` | `light` | `mobile` | A | 161ms | 0.0000 | 0/1/0 | 0 | 420 KB |
| [en__dark__desktop__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__05-terms-condition.png) | `en` | `dark` | `desktop` | A | 170ms | 0.0000 | 0/0/1 | 0 | 200 KB |
| [en__dark__mobile__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__05-terms-condition.png) | `en` | `dark` | `mobile` | A | 113ms | 0.0000 | 0/0/0 | 0 | 348 KB |
| [en__light__desktop__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__05-terms-condition.png) | `en` | `light` | `desktop` | A | 169ms | 0.0000 | 0/1/1 | 0 | 194 KB |
| [en__light__mobile__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__05-terms-condition.png) | `en` | `light` | `mobile` | A | 149ms | 0.0000 | 0/1/0 | 0 | 338 KB |
| [id__dark__desktop__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__05-terms-condition.png) | `id` | `dark` | `desktop` | A | 169ms | 0.0000 | 0/0/1 | 0 | 203 KB |
| [id__dark__mobile__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__05-terms-condition.png) | `id` | `dark` | `mobile` | A | 168ms | 0.0000 | 0/0/0 | 0 | 352 KB |
| [id__light__desktop__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__05-terms-condition.png) | `id` | `light` | `desktop` | A | 175ms | 0.0000 | 0/1/1 | 0 | 197 KB |
| [id__light__mobile__05-terms-condition.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__05-terms-condition.png) | `id` | `light` | `mobile` | A | 145ms | 0.0000 | 0/1/0 | 0 | 342 KB |
| [en__dark__desktop__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__06-button-showcase.png) | `en` | `dark` | `desktop` | A | 156ms | 0.0000 | 0/1/0 | 1 | 266 KB |
| [en__dark__mobile__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__06-button-showcase.png) | `en` | `dark` | `mobile` | A | 144ms | 0.0000 | 0/1/0 | 1 | 607 KB |
| [en__light__desktop__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__06-button-showcase.png) | `en` | `light` | `desktop` | A | 149ms | 0.0000 | 0/1/0 | 0 | 260 KB |
| [en__light__mobile__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__06-button-showcase.png) | `en` | `light` | `mobile` | A | 138ms | 0.0000 | 0/1/0 | 0 | 587 KB |
| [id__dark__desktop__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__06-button-showcase.png) | `id` | `dark` | `desktop` | A | 162ms | 0.0000 | 0/1/0 | 1 | 267 KB |
| [id__dark__mobile__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__06-button-showcase.png) | `id` | `dark` | `mobile` | A | 131ms | 0.0000 | 0/1/0 | 1 | 607 KB |
| [id__light__desktop__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__06-button-showcase.png) | `id` | `light` | `desktop` | A | 166ms | 0.0000 | 0/1/0 | 0 | 261 KB |
| [id__light__mobile__06-button-showcase.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__06-button-showcase.png) | `id` | `light` | `mobile` | A | 143ms | 0.0000 | 0/1/0 | 0 | 590 KB |
| [en__dark__desktop__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__07-translate.png) | `en` | `dark` | `desktop` | A | 747ms | 0.0000 | 1/1/4 | 0 | 72 KB |
| [en__dark__mobile__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__07-translate.png) | `en` | `dark` | `mobile` | A | 748ms | 0.0000 | 0/1/4 | 0 | 65 KB |
| [en__light__desktop__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__07-translate.png) | `en` | `light` | `desktop` | A | 856ms | 0.0001 | 1/1/4 | 0 | 72 KB |
| [en__light__mobile__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__07-translate.png) | `en` | `light` | `mobile` | A | 723ms | 0.0000 | 0/1/4 | 0 | 65 KB |
| [id__dark__desktop__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__07-translate.png) | `id` | `dark` | `desktop` | A | 821ms | 0.0001 | 1/1/4 | 0 | 73 KB |
| [id__dark__mobile__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__07-translate.png) | `id` | `dark` | `mobile` | A | 335ms | 0.0000 | 0/1/4 | 0 | 64 KB |
| [id__light__desktop__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__07-translate.png) | `id` | `light` | `desktop` | A | 792ms | 0.0001 | 1/1/4 | 0 | 74 KB |
| [id__light__mobile__07-translate.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__07-translate.png) | `id` | `light` | `mobile` | A | 732ms | 0.0000 | 0/1/4 | 0 | 64 KB |
| [en__dark__desktop__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__08-settings-dialog.png) | `en` | `dark` | `desktop` | A | 397ms | 0.0000 | 0/1/3 | 0 | 93 KB |
| [en__dark__mobile__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__08-settings-dialog.png) | `en` | `dark` | `mobile` | A | 345ms | 0.0000 | 0/1/3 | 0 | 98 KB |
| [en__light__desktop__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__08-settings-dialog.png) | `en` | `light` | `desktop` | A | 447ms | 0.0001 | 0/1/3 | 0 | 94 KB |
| [en__light__mobile__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__08-settings-dialog.png) | `en` | `light` | `mobile` | A | 354ms | 0.0000 | 0/1/3 | 0 | 96 KB |
| [id__dark__desktop__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__08-settings-dialog.png) | `id` | `dark` | `desktop` | A | 497ms | 0.0001 | 0/1/3 | 0 | 96 KB |
| [id__dark__mobile__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__08-settings-dialog.png) | `id` | `dark` | `mobile` | A | 329ms | 0.0000 | 0/1/3 | 0 | 102 KB |
| [id__light__desktop__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__08-settings-dialog.png) | `id` | `light` | `desktop` | A | 405ms | 0.0000 | 0/1/3 | 0 | 97 KB |
| [id__light__mobile__08-settings-dialog.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__08-settings-dialog.png) | `id` | `light` | `mobile` | A | 319ms | 0.0000 | 0/1/3 | 0 | 100 KB |
| [en__dark__desktop__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__09-words.png) | `en` | `dark` | `desktop` | A | 404ms | 0.0000 | 0/1/3 | 0 | 128 KB |
| [en__dark__mobile__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__09-words.png) | `en` | `dark` | `mobile` | A | 326ms | 0.0000 | 0/1/3 | 0 | 154 KB |
| [en__light__desktop__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__09-words.png) | `en` | `light` | `desktop` | A | 451ms | 0.0000 | 0/1/3 | 0 | 125 KB |
| [en__light__mobile__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__09-words.png) | `en` | `light` | `mobile` | A | 384ms | 0.0000 | 0/1/3 | 0 | 150 KB |
| [id__dark__desktop__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__09-words.png) | `id` | `dark` | `desktop` | A | 501ms | 0.0001 | 0/1/3 | 0 | 126 KB |
| [id__dark__mobile__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__09-words.png) | `id` | `dark` | `mobile` | A | 257ms | 0.0000 | 0/1/3 | 0 | 150 KB |
| [id__light__desktop__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__09-words.png) | `id` | `light` | `desktop` | A | 393ms | 0.0001 | 0/1/3 | 0 | 123 KB |
| [id__light__mobile__09-words.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__09-words.png) | `id` | `light` | `mobile` | A | 387ms | 0.0000 | 0/1/3 | 0 | 147 KB |
| [en__dark__desktop__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__10-practice.png) | `en` | `dark` | `desktop` | A | 390ms | 0.0006 | 0/1/4 | 0 | 108 KB |
| [en__dark__mobile__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__10-practice.png) | `en` | `dark` | `mobile` | A | 300ms | 0.0000 | 0/1/4 | 0 | 86 KB |
| [en__light__desktop__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__10-practice.png) | `en` | `light` | `desktop` | A | 385ms | 0.0003 | 0/1/4 | 0 | 115 KB |
| [en__light__mobile__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__10-practice.png) | `en` | `light` | `mobile` | A | 352ms | 0.0000 | 0/1/4 | 0 | 86 KB |
| [id__dark__desktop__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__10-practice.png) | `id` | `dark` | `desktop` | A | 470ms | 0.0006 | 0/1/4 | 0 | 98 KB |
| [id__dark__mobile__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__10-practice.png) | `id` | `dark` | `mobile` | A | 723ms | 0.0000 | 0/1/4 | 0 | 74 KB |
| [id__light__desktop__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__10-practice.png) | `id` | `light` | `desktop` | A | 357ms | 0.0003 | 0/1/4 | 0 | 97 KB |
| [id__light__mobile__10-practice.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__10-practice.png) | `id` | `light` | `mobile` | A | 753ms | 0.0000 | 0/1/4 | 0 | 79 KB |
| [en__dark__desktop__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__11-history.png) | `en` | `dark` | `desktop` | A | 333ms | 0.0001 | 0/0/0 | 0 | 48 KB |
| [en__dark__mobile__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__11-history.png) | `en` | `dark` | `mobile` | A | 422ms | 0.0000 | 0/0/0 | 0 | 66 KB |
| [en__light__desktop__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__11-history.png) | `en` | `light` | `desktop` | A | 486ms | 0.0000 | 0/0/0 | 0 | 47 KB |
| [en__light__mobile__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__11-history.png) | `en` | `light` | `mobile` | A | 438ms | 0.0000 | 0/0/0 | 0 | 66 KB |
| [id__dark__desktop__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__11-history.png) | `id` | `dark` | `desktop` | A | 370ms | 0.0000 | 0/0/0 | 0 | 52 KB |
| [id__dark__mobile__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__11-history.png) | `id` | `dark` | `mobile` | A | 428ms | 0.0000 | 0/0/0 | 0 | 71 KB |
| [id__light__desktop__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__11-history.png) | `id` | `light` | `desktop` | A | 406ms | 0.0000 | 0/0/0 | 0 | 51 KB |
| [id__light__mobile__11-history.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__11-history.png) | `id` | `light` | `mobile` | A | 444ms | 0.0000 | 0/0/0 | 0 | 71 KB |
| [en__dark__desktop__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__12-reference.png) | `en` | `dark` | `desktop` | A | 355ms | 0.0002 | 0/1/0 | 0 | 312 KB |
| [en__dark__mobile__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__12-reference.png) | `en` | `dark` | `mobile` | A | 427ms | 0.0000 | 0/1/0 | 0 | 258 KB |
| [en__light__desktop__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__12-reference.png) | `en` | `light` | `desktop` | A | 408ms | 0.0001 | 0/1/0 | 0 | 312 KB |
| [en__light__mobile__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__12-reference.png) | `en` | `light` | `mobile` | A | 383ms | 0.0000 | 0/1/0 | 0 | 257 KB |
| [id__dark__desktop__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__12-reference.png) | `id` | `dark` | `desktop` | A | 389ms | 0.0001 | 0/1/0 | 0 | 316 KB |
| [id__dark__mobile__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__12-reference.png) | `id` | `dark` | `mobile` | A | 380ms | 0.0000 | 0/1/0 | 0 | 259 KB |
| [id__light__desktop__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__12-reference.png) | `id` | `light` | `desktop` | A | 380ms | 0.0002 | 0/1/0 | 0 | 315 KB |
| [id__light__mobile__12-reference.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__12-reference.png) | `id` | `light` | `mobile` | A | 378ms | 0.0000 | 0/1/0 | 0 | 259 KB |
| [en__dark__desktop__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__13-profile.png) | `en` | `dark` | `desktop` | A | 328ms | 0.0000 | 0/1/0 | 0 | 100 KB |
| [en__dark__mobile__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__13-profile.png) | `en` | `dark` | `mobile` | A | 333ms | 0.0000 | 0/1/0 | 0 | 103 KB |
| [en__light__desktop__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__13-profile.png) | `en` | `light` | `desktop` | A | 329ms | 0.0000 | 0/1/0 | 0 | 98 KB |
| [en__light__mobile__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__13-profile.png) | `en` | `light` | `mobile` | A | 305ms | 0.0000 | 0/1/0 | 0 | 101 KB |
| [id__dark__desktop__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__13-profile.png) | `id` | `dark` | `desktop` | A | 363ms | 0.0000 | 0/1/0 | 0 | 99 KB |
| [id__dark__mobile__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__13-profile.png) | `id` | `dark` | `mobile` | A | 356ms | 0.0000 | 0/1/0 | 0 | 99 KB |
| [id__light__desktop__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__13-profile.png) | `id` | `light` | `desktop` | A | 294ms | 0.0001 | 0/1/0 | 0 | 97 KB |
| [id__light__mobile__13-profile.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__13-profile.png) | `id` | `light` | `mobile` | A | 419ms | 0.0000 | 0/1/0 | 0 | 98 KB |
| [en__dark__desktop__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__14-contributions.png) | `en` | `dark` | `desktop` | B | 1318ms `[dev]` | 0.0100 | 0/1/0 | 0 | 114 KB |
| [en__dark__mobile__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__14-contributions.png) | `en` | `dark` | `mobile` | B | 1455ms `[dev]` | 0.1237 | 0/1/0 | 0 | 143 KB |
| [en__light__desktop__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__14-contributions.png) | `en` | `light` | `desktop` | B | 1579ms `[dev]` | 0.0100 | 0/1/0 | 0 | 113 KB |
| [en__light__mobile__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__14-contributions.png) | `en` | `light` | `mobile` | B | 1479ms `[dev]` | 0.1237 | 0/1/0 | 0 | 145 KB |
| [id__dark__desktop__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__14-contributions.png) | `id` | `dark` | `desktop` | B | 1449ms `[dev]` | 0.0100 | 0/1/0 | 0 | 112 KB |
| [id__dark__mobile__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__14-contributions.png) | `id` | `dark` | `mobile` | B | 1378ms `[dev]` | 0.1291 | 0/1/0 | 0 | 141 KB |
| [id__light__desktop__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__14-contributions.png) | `id` | `light` | `desktop` | B | 3111ms `[dev]` | 0.0100 | 0/1/0 | 0 | 111 KB |
| [id__light__mobile__14-contributions.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__14-contributions.png) | `id` | `light` | `mobile` | B | 1724ms `[dev]` | 0.1291 | 0/1/0 | 0 | 142 KB |
| [en__dark__desktop__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__15-contributions-new.png) | `en` | `dark` | `desktop` | B | 1389ms `[dev]` | 0.0001 | 0/1/0 | 0 | 133 KB |
| [en__dark__mobile__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__15-contributions-new.png) | `en` | `dark` | `mobile` | B | 1674ms `[dev]` | 0.1185 | 0/1/0 | 0 | 127 KB |
| [en__light__desktop__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__15-contributions-new.png) | `en` | `light` | `desktop` | B | 1627ms `[dev]` | 0.0001 | 0/1/0 | 0 | 130 KB |
| [en__light__mobile__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__15-contributions-new.png) | `en` | `light` | `mobile` | B | 1486ms `[dev]` | 0.1185 | 0/1/0 | 0 | 124 KB |
| [id__dark__desktop__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__15-contributions-new.png) | `id` | `dark` | `desktop` | B | 1922ms `[dev]` | 0.0001 | 0/1/0 | 0 | 134 KB |
| [id__dark__mobile__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__15-contributions-new.png) | `id` | `dark` | `mobile` | B | 1303ms `[dev]` | 0.1185 | 0/1/0 | 0 | 124 KB |
| [id__light__desktop__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__15-contributions-new.png) | `id` | `light` | `desktop` | B | 3474ms `[dev]` | 0.0001 | 0/1/0 | 0 | 131 KB |
| [id__light__mobile__15-contributions-new.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__15-contributions-new.png) | `id` | `light` | `mobile` | B | 1568ms `[dev]` | 0.1185 | 0/1/0 | 0 | 120 KB |
| [en__dark__desktop__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__16-contributions-detail.png) | `en` | `dark` | `desktop` | B | 1237ms `[dev]` | 0.0046 | 0/1/1 | 0 | 105 KB |
| [en__dark__mobile__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__16-contributions-detail.png) | `en` | `dark` | `mobile` | B | 1481ms `[dev]` | 0.1186 | 0/1/1 | 0 | 104 KB |
| [en__light__desktop__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__16-contributions-detail.png) | `en` | `light` | `desktop` | B | 4469ms `[dev]` | 0.0046 | 0/1/1 | 0 | 103 KB |
| [en__light__mobile__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__16-contributions-detail.png) | `en` | `light` | `mobile` | B | 1575ms `[dev]` | 0.1185 | 0/1/1 | 0 | 102 KB |
| [id__dark__desktop__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__16-contributions-detail.png) | `id` | `dark` | `desktop` | B | 1770ms `[dev]` | 0.0044 | 0/1/1 | 0 | 104 KB |
| [id__dark__mobile__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__16-contributions-detail.png) | `id` | `dark` | `mobile` | B | 1738ms `[dev]` | 0.1185 | 0/1/1 | 0 | 101 KB |
| [id__light__desktop__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__16-contributions-detail.png) | `id` | `light` | `desktop` | B | 3319ms `[dev]` | 0.0044 | 0/1/1 | 0 | 102 KB |
| [id__light__mobile__16-contributions-detail.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__16-contributions-detail.png) | `id` | `light` | `mobile` | B | 1650ms `[dev]` | 0.1185 | 0/1/1 | 0 | 100 KB |
| [en__dark__desktop__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__17-curator.png) | `en` | `dark` | `desktop` | B | 1424ms `[dev]` | 0.0001 | 0/1/0 | 0 | 107 KB |
| [en__dark__mobile__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__17-curator.png) | `en` | `dark` | `mobile` | B | 1445ms `[dev]` | 0.1209 | 0/1/0 | 0 | 136 KB |
| [en__light__desktop__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__17-curator.png) | `en` | `light` | `desktop` | B | 2101ms `[dev]` | 0.0001 | 0/1/0 | 0 | 105 KB |
| [en__light__mobile__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__17-curator.png) | `en` | `light` | `mobile` | B | 1856ms `[dev]` | 0.1209 | 0/1/0 | 0 | 134 KB |
| [id__dark__desktop__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__17-curator.png) | `id` | `dark` | `desktop` | B | 2160ms `[dev]` | 0.0001 | 0/1/0 | 0 | 106 KB |
| [id__dark__mobile__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__17-curator.png) | `id` | `dark` | `mobile` | B | 1457ms `[dev]` | 0.1209 | 0/1/0 | 0 | 137 KB |
| [id__light__desktop__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__17-curator.png) | `id` | `light` | `desktop` | B | 1715ms `[dev]` | 0.0001 | 0/1/0 | 0 | 104 KB |
| [id__light__mobile__17-curator.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__17-curator.png) | `id` | `light` | `mobile` | B | 1517ms `[dev]` | 0.1209 | 0/1/0 | 0 | 134 KB |
| [en__dark__desktop__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__desktop__18-contributions-review.png) | `en` | `dark` | `desktop` | B | 1578ms `[dev]` | 0.0001 | 0/1/0 | 0 | 107 KB |
| [en__dark__mobile__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__dark__mobile__18-contributions-review.png) | `en` | `dark` | `mobile` | B | 1384ms `[dev]` | 0.1209 | 0/1/0 | 0 | 136 KB |
| [en__light__desktop__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__desktop__18-contributions-review.png) | `en` | `light` | `desktop` | B | 1730ms `[dev]` | 0.0001 | 0/1/0 | 0 | 105 KB |
| [en__light__mobile__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/en__light__mobile__18-contributions-review.png) | `en` | `light` | `mobile` | B | 1597ms `[dev]` | 0.1209 | 0/1/0 | 0 | 134 KB |
| [id__dark__desktop__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__desktop__18-contributions-review.png) | `id` | `dark` | `desktop` | B | 2204ms `[dev]` | 0.0001 | 0/1/0 | 0 | 106 KB |
| [id__dark__mobile__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__dark__mobile__18-contributions-review.png) | `id` | `dark` | `mobile` | B | 1549ms `[dev]` | 0.1209 | 0/1/0 | 0 | 137 KB |
| [id__light__desktop__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__desktop__18-contributions-review.png) | `id` | `light` | `desktop` | B | 3246ms `[dev]` | 0.0001 | 0/1/0 | 0 | 104 KB |
| [id__light__mobile__18-contributions-review.png](file:///home/meiske/pbl-project/signify-ai/docs/ui-audit-screenshots/id__light__mobile__18-contributions-review.png) | `id` | `light` | `mobile` | B | 1462ms `[dev]` | 0.1209 | 0/1/0 | 0 | 134 KB |
