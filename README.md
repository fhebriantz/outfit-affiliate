# Outfit Affiliate Manager

Web app untuk mengelola pekerjaan **AI influencer affiliate outfit** end-to-end: kelola postingan & produk, kode katalog otomatis, deteksi produk duplikat, generate caption TikTok, upload screenshot, sampai bikin **carousel (collage)** dengan layer teks + **humanizer** (anti-fingerprint AI) lalu **bagikan** ke aplikasi.

Dibuat dengan **React + Vite + TypeScript + Tailwind**, data di **Supabase** (gratis) → bisa diakses dari **HP & PC dengan data sama**. Hosting **gratis** (Vercel). Bisa di-**install ke HP** (PWA).

> Try-on AI (karakter Ziya memakai outfit) dibuat di **Canva AI**, lalu di-upscale di ChatGPT dan dijadikan video di Gemini (di luar app). App ini mengurus link, nomor/kode, foto produk, caption, **sampul & slide katalog otomatis**, simpan hasil ke **Google Drive**, dan **backup database ke Drive**.

---

## Daftar Isi
- [Fitur](#fitur)
- [Alur kerja: Tambah postingan & Batch](#alur-kerja-tambah-postingan--batch)
- [Teknologi](#teknologi)
- [Setup (langkah demi langkah)](#setup-langkah-demi-langkah)
- [Variabel environment](#variabel-environment)
- [Deploy gratis](#deploy-gratis)
- [Cara penggunaan](#cara-penggunaan)
- [Halaman Collage / Slide](#halaman-collage--slide)
- [Konsep penting](#konsep-penting)
- [Google Drive: struktur & perlakuan](#google-drive-struktur--perlakuan)
- [Otomasi terjadwal (cron)](#otomasi-terjadwal-cron)
- [Backup & keamanan](#backup--keamanan)
- [Keep-alive Supabase](#keep-alive-supabase)
- [Pindah ke proyek Supabase baru](#pindah-ke-proyek-supabase-baru)
- [Troubleshooting](#troubleshooting)
- [Struktur kode](#struktur-kode)

---

## Fitur

**Alur kerja terpandu** (lihat [bagian khusus](#alur-kerja-tambah-postingan--batch))
- **+ Tambah postingan** (`/tambah`): wizard 8 langkah, dari link produk sampai sampul, katalog, caption, dan prompt video. Bisa dilanjutkan kapan saja (langkah terakhir tersimpan).
- **+ Batch** (`/batch`): tempel banyak link sekaligus → padu padan jadi beberapa postingan → antrian kerja (`/batch/:id`) + daftar collshp gabungan.

**Postingan & item**
- Daftar postingan, **label folder auto-increment 3 digit** (`001`, `002`, …) — editable, pakai counter sendiri (`settings.last_folder`).
- Item produk: **kode katalog** `A 100`–`A 999` lalu `B 100`–`B 999`, dst (di belakang layar tetap nomor integer; counter atomik anti-kembar). Kode bisa diedit manual.
- **Tempel banyak link sumber sekaligus → item otomatis dibuat** (kode lanjut + deteksi duplikat + autofill kategori dari produk yang sudah ada).
- **Duplikat postingan** (salin struktur kategori; kode lanjut otomatis).
- **Title** caption default `( SPILL OUTFIT DI CAPTION 👇 )` (editable) → jadi baris pembuka caption.

**Deteksi duplikat & short link**
- Kenali produk sama dari link Shopee berdasarkan `{shop_id}/{product_id}` — abaikan `www`, query `?...`, dan beragam format (`/product/...`, `/{username}/...` mobile, `-i.{shop}.{item}`).
- Produk yang sudah pernah dipakai → tawarkan **pakai ulang kode + link affiliate + kategori**.
- **Short link** (`s.shopee.co.id`, `shp.ee`, `shope.ee`, dll) otomatis diperluas via serverless `/api/resolve` — domain apa pun diterima **selama berakhir di Shopee** (validasi hasil + proteksi SSRF). Jalan di lokal (Vite middleware) maupun Vercel.

**Link & caption**
- **Copy link sumber** dalam bentuk bersih (`https://shopee.co.id/product/{shop}/{item}`, tanpa query), dipisah baris → paste ke aplikasi affiliate Shopee. Default hanya yang belum punya affiliate.
- **Tempel hasil link affiliate** sekaligus dengan **preview pemetaan** link → item.
- **Generate caption** otomatis (tiap bagian dipisah 1 baris kosong):
  ```
  ( SPILL OUTFIT DI CAPTION 👇 )

  Detail outfit :
  -blouse : no A 100
  -rok : no A 101
  -sepatu : no A 102

  Cara order
  1. Klik link di bio profil aku
  2. Cari nomor produk sesuai yang aku tulis di atas
  3. Klik produknya aja nanti kalian akan di arahin ke halaman checkout

  #recomendationoutfithijab #hijaboutfit #hijabootd
  ```
- Tombol **buka link** (↗) sumber/affiliate per item.

**Halaman Produk** (katalog global)
- Semua produk yang pernah dipakai (termasuk yang belum ada affiliate). **Edit kode, kategori, link sumber & link affiliate** di sini → perubahan **menyebar ke semua postingan** yang memakai produk itu. Edit di dalam postingan juga ikut menyebar bila link-nya sama. Pencarian by kode/kategori/link.

**Variasi outfit** (`/variasi`, konten tanpa generate baru)
- Mengelompokkan produk yang dipakai di 2+ postingan (mis. celana yang sama dengan atasan berbeda), lengkap dengan pasangan & hook tiap look, plus peringatan **outfit kembar** (kombinasi produk persis sama).
- **Buat recap**: pilih look, foto diambil otomatis dari folder Drive Generates (`<nomor>.jpg`, butuh `Code.gs` terbaru dengan action `generates_get`) atau dipilih manual, lalu dirender carousel sampul ("1 Celana|3 Gaya") + 1 slide katalog per look, caption per slide, dan bisa disimpan jadi postingan baru (item & link affiliate ikut, tanpa input collshp lagi; slide ke Drive `Generate/<label>`).

**Collage / Slide** (lihat bagian khusus di bawah)
- Bikin carousel multi-slide, layer teks editable, pinch zoom, rasio per-slide, **humanizer**, **bagikan**.

**Sampul & katalog otomatis**
- Sampul (judul hook, font Cinzel tebal, putih polos, tanpa watermark) + slide katalog (nama produk persis seperti di collshp, mis. `B 105 ATASAN`, ber-watermark), rasio 3:4 1080×1440.
- Dirender di browser (wizard) atau di server lewat `/api/carousel` (dipakai otomasi), dengan tata letak yang sama (`api/_carousel-layout.js`).

**Google Drive**
- Hasil try-on + sampul + katalog disimpan otomatis ke `Generate/<nomor postingan>/` lewat jembatan Apps Script ([`drive-bridge/Code.gs`](drive-bridge/Code.gs)). Hasil try-on mentah juga ke folder bersama Generates (`<nomor>.jpg`).
- **Backup database ke Drive**: tiap ada perubahan data, app menimpa 1 file `ziyafits-db.json` (riwayat versi disimpan Drive). **Restore** mengganti semua data dalam 1 transaksi (gagal = tidak ada yang berubah); data sebelum restore disimpan dulu ke `ziyafits-db-sebelum-restore.json`.

**Gambar dasar & koleksi**
- Panel **Gambar dasar** (Base 1, 2, …) dari `public/base`: lihat, unduh kualitas asli, untuk referensi try-on.
- Halaman **Koleksi**: halaman collshp di dalam app + **Import Affiliate Master** (paste link dari koleksi → dicocokkan otomatis ke katalog).

**Gambar & arsip**
- **Upload screenshot** (banyak sekaligus) + **paste langsung (Ctrl+V)**, otomatis dikompres. Thumbnail tampil di dashboard (bertumpuk di HP).
- **Link Google Drive** (hasil generate) + tombol "Buka Drive" (salin nama folder ke clipboard). **Link video TikTok referensi** sekali klik kebuka.

**Pemantauan & navigasi**
- **Tahap & filter**: Belum screenshot · Belum generate · Belum affiliate · Lengkap. Di HP filter jadi dropdown.
- **Cek sinkron**, pencarian, **collapse** daftar yang belum lengkap, quick action ubah status.
- Navigasi: nav atas (desktop) / **burger menu** (HP), berikon.

**Lain-lain**
- Login Supabase + **Row Level Security** (data privat per user).
- **Arsip** (soft delete) → Pulihkan / Hapus permanen.
- **Export & Import JSON** (backup 2 arah).
- **PWA** (Add to Home Screen).

---

## Teknologi
| Bagian | Teknologi |
|---|---|
| Frontend | React 18, Vite 5, TypeScript, Tailwind CSS, React Router |
| Backend/DB | Supabase (Postgres + Auth + Storage + RPC + Edge Function `import-image`, `buffer-queue`, `product-photos`) |
| Server render | `@napi-rs/canvas` di Vercel (`/api/carousel`) |
| Drive | Google Apps Script web app (`drive-bridge/Code.gs`) |
| Lain | piexifjs (EXIF), Web Share API, Canvas API |
| Hosting | Vercel (serverless `/api/resolve`, `/api/carousel`, `/api/keepalive`) |

---

## Setup (langkah demi langkah)

### 1. Buat project Supabase
Daftar di [supabase.com](https://supabase.com) → **New project** (region terdekat, mis. Singapore).

### 2. Jalankan schema database
**SQL Editor → New query** → paste seluruh [`supabase/schema.sql`](supabase/schema.sql) → **Run**. Membuat tabel `postings`, `items`, `images`, `settings`, semua RLS, bucket Storage `screenshots`, fungsi atomik `reserve_item_numbers`, serta `export_backup` / `restore_backup` (backup Drive). Aman dijalankan ulang (idempotent) — jalankan ulang kapan pun schema berubah.

### 2b. Edge Function, secret & extension
1. Aktifkan extension **`pg_net`** dan **`pg_cron`** (Database → Extensions).
2. Deploy ketiga Edge Function di [`supabase/functions/`](supabase/functions/), semuanya dengan **Verify JWT mati** (JWT user dicek di dalam fungsi):
   | Fungsi | Guna |
   |---|---|
   | `import-image` | Memasukkan gambar ke postingan (dipakai `/api/carousel` & otomasi Claude). |
   | `buffer-queue` | Antrian posting ke Buffer + sinkron jadwal/status dari Buffer. |
   | `product-photos` | Sinkron foto produk dari Drive `Foto Produk/<kode item>` ke postingan. |
3. Buat secret **`IMPORT_TOKEN`** (string acak, mis. 32 huruf hex) di Edge Functions → Secrets. Simpan di tempat aman, jangan di-commit.
4. Jadwalkan cron (SQL Editor, ganti `<PROJECT_REF>`). `buffer_cron_token` dibuat otomatis oleh `schema.sql` di tabel `app_secrets`:
   ```sql
   select cron.schedule('buffer-queue-fill', '7 * * * *', $$
     select net.http_post(
       url := 'https://<PROJECT_REF>.supabase.co/functions/v1/buffer-queue',
       body := jsonb_build_object('action', 'fill', 'token',
                 (select value from public.app_secrets where name = 'buffer_cron_token')),
       headers := '{"Content-Type":"application/json"}'::jsonb,
       timeout_milliseconds := 150000)
   $$);
   select cron.schedule('product-photos-sync', '37 * * * *', $$
     select net.http_post(
       url := 'https://<PROJECT_REF>.supabase.co/functions/v1/product-photos',
       body := jsonb_build_object('action', 'sync', 'token',
                 (select value from public.app_secrets where name = 'buffer_cron_token')),
       headers := '{"Content-Type":"application/json"}'::jsonb,
       timeout_milliseconds := 150000)
   $$);
   ```
   Detail tiap cron: [Otomasi terjadwal](#otomasi-terjadwal-cron).

### 2c. Jembatan Google Drive
1. Buat proyek di [script.google.com](https://script.google.com) dengan **akun Google pemilik folder Drive**, paste [`drive-bridge/Code.gs`](drive-bridge/Code.gs).
2. Isi bagian atas `Code.gs` (jangan di-commit):
   - `TOKEN` — string acak rahasia milikmu.
   - `GENERATE_FOLDER_ID` — ID folder **`Generate`** milikmu (bagian akhir URL folder Drive).
   - `GENERATES_SHARED_ID` — ID folder **`Generates`** milikmu.
   - Folder `ziyafits-backup-db` dan `Foto Produk` dibuat otomatis di My Drive, tidak perlu ID.
3. **Deploy → New deployment → Web app** (Execute as: **Me**, Who has access: **Anyone**). Izinkan akses Drive.
4. Di app → **Pengaturan → Simpan otomatis ke Google Drive**: isi URL web app (`https://script.google.com/macros/s/.../exec`) + `TOKEN`, tekan **Simpan**.

**Update `Code.gs` (versi baru dari repo):** ganti isinya tapi pertahankan `TOKEN` + kedua ID folder milikmu, lalu **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. Jangan "New deployment" (URL berubah, app harus diisi ulang). Semua file Drive milik akun yang men-deploy (Execute as: Me) — akun Google lain tidak bisa membuka linknya kecuali folder dibagikan.

### 3. Konfigurasi Auth
**Authentication → Sign In / Providers → Email**:
- Matikan **Confirm email** (biar bisa langsung login).
- (Setelah akunmu jadi) matikan **Allow new users to sign up**. `VITE_ALLOW_SIGNUP=false` hanya menyembunyikan menu; yang benar-benar mengunci adalah setting Supabase ini.

**Authentication → URL Configuration**: Site URL = URL produksi (mis. `https://outfit-affiliate.vercel.app`), tambahkan `http://localhost:5173/**` di Redirect URLs untuk dev.

### 4. Ambil kredensial API
**Project Settings → API** → catat **Project URL** & **anon/publishable key**.

> Membuka Project URL langsung di browser → `{"error":"requested path is invalid"}` itu **normal** (itu endpoint API, bukan halaman).

### 5. Jalankan di lokal
```bash
npm install
cp .env.example .env     # isi VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY
npm run dev              # http://localhost:5173
```
Daftar akun (sekali) → Masuk. Build produksi: `npm run build`.

---

## Variabel environment
| Variabel | Wajib | Keterangan |
|---|---|---|
| `VITE_SUPABASE_URL` | ✅ | Project URL Supabase |
| `VITE_SUPABASE_ANON_KEY` | ✅ | anon/publishable key |
| `VITE_ALLOW_SIGNUP` | ➖ | `false` = sembunyikan menu Daftar. Kosong/`true` = aktif (untuk buat akun pertama) |

`.env` sudah di-`.gitignore`.

---

## Deploy gratis

### Vercel (rekomendasi — mendukung serverless `/api/resolve`)
1. Push repo ke GitHub → di [vercel.com](https://vercel.com) **Add New → Project** → import repo.
2. Framework auto **Vite** (build `npm run build`, output `dist`).
3. **Environment Variables** → `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (+ `VITE_ALLOW_SIGNUP=false` opsional).
4. **Deploy** → buka URL di HP → login → Add to Home Screen.

[`vercel.json`](vercel.json) menangani routing SPA + mengecualikan `/api`. Netlify/Cloudflare Pages juga bisa (build `npm run build`, dir `dist`) tapi fungsi resolve short link adalah serverless khas Vercel.

---

## Cara penggunaan

### Alur harian (manual, tanpa wizard)
1. **+ Postingan baru** — label `001` otomatis. Isi nama + link referensi TikTok + link Drive.
2. **Tambah item** — paling cepat: **tempel semua link sumber** → **Buat item** (kode lanjut, duplikat & kategori auto). Short link otomatis diperluas.
3. **Upload screenshot** referensi (atau Ctrl+V).
4. **Copy link sumber** (bersih) → paste ke aplikasi affiliate Shopee → dapat link affiliate.
5. **Tempel hasil affiliate** → cek preview → **Terapkan**.
6. **Copy caption** → paste ke TikTok.
7. Cek panel **Sinkron** → set status "Sudah posting".

### Dashboard
Pencarian, filter tahap (dropdown di HP), thumbnail, badge sinkron, pill "N belum" (collapse detail), dropdown status, Duplikat, Arsip. Tombol **Arsip (N)** muncul kalau ada yang diarsip.

### Halaman Produk
Edit kode/kategori/link affiliate per produk → menyebar ke semua postingan terkait. Untuk merapikan katalog & ganti link produk yang habis.

### Pengaturan
Hashtag default, preset kategori, **counter nomor item** & **counter label folder** (bisa di-set untuk jaga-jaga), **URL + token Apps Script** (simpan ke Drive), **Backup database ke Drive** (Sync sekarang / Restore dari Drive), dan **Export/Import JSON** manual.

---

## Alur kerja: Tambah postingan & Batch

### + Tambah postingan (`/tambah`)
| Langkah | Isi |
|---|---|
| 1. Produk | Tempel link Shopee + kategori. Kode katalog otomatis, produk lama dipakai ulang (kode & affiliate sama). Label postingan = nomor berikutnya. |
| 2. Foto produk | Upload foto produk (crop: tanpa tag harga / UI Shopee). |
| 3. Try-on Canva | Pilih Base N + prompt try-on siap salin. Generate **1 kali** di Canva AI. |
| 4. Upscale | Prompt upscale ChatGPT siap salin, lalu upload hasil upscale. |
| 5. Sampul & katalog | Isi hook → render sampul + katalog → **otomatis tersimpan ke Drive**. |
| 6. Collshp & caption | Daftar nama + link produk baru untuk diinput ke collshp, tempel link affiliate, salin caption. |
| 7. Video (opsional) | Prompt video Gemini (full body / medium). |
| 8. Selesai | Pengingat posting manual di TikTok (label konten AI, lagu). |

Langkah terakhir tersimpan di `postings.wizard_step`, jadi bisa dilanjutkan dari dashboard.

### + Batch (`/batch`)
1. Tempel banyak link (+ kategori) sekaligus → duplikat dikenali.
2. Padu padan produk jadi beberapa outfit (produk boleh dipakai ulang).
3. Buat semua postingan sekaligus (satu `batch_id`) → halaman antrian `/batch/:id` berisi status tiap postingan + **satu daftar collshp gabungan**. Batch yang masih berjalan tampil di dashboard.

---

## Halaman Collage / Slide
Untuk membuat gambar carousel siap-posting.

- **Multi-slide**: tab slide, + Slide, Duplikat, Hapus. Tiap slide punya rasio, layout, gambar, teks sendiri.
- **Rasio per-slide**: `Asli` (ikut rasio gambar), `3:4`, `1:1`, `9:16`, `4:6`. Slide baru default `Asli`.
- **Layout**: 1 gambar, 2 baris/kolom, 3 baris/kolom, 1+2, 2+1, 4 kotak. Toggle garis pemisah.
- **Gambar**: tap sel kosong → langsung pilih gambar; **pool** gambar dipakai-ulang lintas slide; geser (drag) & **zoom (slider / pinch 2 jari)**.
- **Layer teks**: tambah teks (default `•-----A ` untuk penunjuk nomor, atau judul cover). **Edit langsung di gambar** (tap pilih → tap lagi = ketik), handle **geser/hapus/duplikat** di sudut, ukuran & warna (outline auto).
- **Humanizer** (saat unduh/bagikan), dua switch terpisah:
  - **Grain + color jitter** — noise & geser warna halus (meniru `batch_humanizer`), tiap unduh sedikit beda.
  - **Metadata iPhone 13** — re-encode (buang metadata sumber) + suntik EXIF iPhone 13 lengkap (Make/Model/ISO/exposure/lensa/dimensi).
- **Unduh** (slide ini / semua, nama file timestamp) atau **Bagikan** (Web Share: kirim gambar ke TikTok/IG/WA + salin caption dari postingan terpilih).

> Catatan jujur: humanizer mengurangi fingerprint level-piksel & metadata, tapi bukan jaminan 100% dan banyak platform menghapus EXIF saat upload. TikTok umumnya tidak mengisi caption dari share sheet — makanya caption disalin ke clipboard untuk di-paste.

---

## Konsep penting
- **Auto-save** — field tersimpan saat blur / pilih dropdown.
- **Kode katalog** — tampilan/`input` pakai kode `A 100`; internal tetap integer (`my_number`). Counter **monotonic & atomik** (RPC `reserve_item_numbers`) → tidak pernah kembar walau item dihapus/diarsip.
- **Reuse produk** — identitas = `{shop}/{item}` link sumber. Produk sama pakai kode + affiliate + kategori yang sama, dan tidak ikut di "copy link sumber".
- **Edit menyebar** — ubah kode/link/kategori produk (di Produk atau di postingan) berlaku ke semua item dengan produk sama. `urutan` per-postingan tidak ikut.
- **Format kode katalog** — `my_number` 1 = `A 100` … 900 = `A 999`, 901 = `B 100` … 1800 = `B 999`, 1801 = `C 100`, dst (900 per huruf; `formatItemCode` / `parseItemCode` di `src/lib/format.ts`). Jangan pernah menulis kode statis; selalu hitung dari `my_number`. Edge Function `product-photos` memakai rumus yang sama untuk nama folder Drive.
- **`items.ref_code` menimpa kode yang ditampilkan** — kalau terisi, app menampilkan isinya, bukan kode dari `my_number`. Item biasa/batch/impor membiarkannya **NULL**. Saat impor data dari luar, jangan isi `ref_code` dengan nomor katalog orang lain (simpan di keterangan foto/`ref_nama` saja).
- **Postingan & label folder** — `postings.label` = nomor folder (`147`, `148`, …) dari counter `settings.last_folder`; dipakai sebagai nama folder hasil di Drive `Generate/<label>`.
- **Foto bertanda produk** — `images.item_number` = `my_number` produk di foto itu (foto impor & foto dari Drive). Foto yang diunggah/ditempel manual di galeri tidak bertanda (`NULL`) dan tidak pernah disentuh sinkron Drive. `images.drive_file_id` = file sumber di Drive (`NULL` = bukan dari Drive).

---

## Google Drive: struktur & perlakuan
Semua lewat jembatan Apps Script (`drive-bridge/Code.gs`); app & Edge Function tidak punya akses Drive langsung.

| Folder Drive | Isi | Ditulis oleh | Dibaca oleh |
|---|---|---|---|
| `Generate/<label>` (mis. `Generate/147`) | Hasil jadi 1 postingan: `147-1-sampul.jpg`, `147-2-katalog.jpg`, video | App (langkah Sampul & katalog, Variasi, `/api/carousel`) — folder dibuat saat hasil pertama disimpan | Antrian Buffer (`post_files`) |
| `Generates` (datar) | Foto try-on/upscale mentah `<label>.jpg` | App (langkah Sampul & katalog) | Halaman Variasi (`generates_get`) |
| `Foto Produk/<kode item>` (mis. `Foto Produk/B 130`) | Foto polos produk + `link-shopee.txt` | **Kamu** (dari HP/PC); folder + txt dibuat otomatis oleh sinkron | `product-photos` |
| `ziyafits-backup-db` | `ziyafits-db.json` (+ `ziyafits-db-sebelum-restore.json`) | Backup otomatis app (±15 dtk setelah perubahan) / tombol Sync | Restore dari Drive |

### Kalau sesuatu dihapus di Drive
| Yang dihapus | Akibat di app |
|---|---|
| Folder/file `Generate/<label>` | Data app tidak berubah; "Kirim ke antrian" Buffer postingan itu gagal (slide tidak ditemukan). Post yang sudah di antrian Buffer aman. Slide bisa dibuat ulang dari app. |
| 1 foto di `Foto Produk/<kode>` (masih ada foto lain) | Sinkron berikutnya membuang foto itu dari semua postingan yang memakai produk tsb. |
| Semua foto di `Foto Produk/<kode>` / folder dihapus | Semua foto **dari Drive** produk itu dibuang dari postingan. Foto non-Drive (impor/manual) tetap. Folder dibuat ulang otomatis (kosong + `link-shopee.txt`). |
| `link-shopee.txt` | Tidak berpengaruh (hanya catatan). |
| `ziyafits-db.json` | Data app aman; backup berikutnya membuat file baru. Versi lama: Drive → Kelola versi / Sampah (30 hari). |

### Sinkron foto produk (`product-photos`)
Jalan tiap jam menit 37 (cron) atau **Pengaturan → Foto produk dari Google Drive → Sinkron foto produk sekarang** (±30–50 dtk). Alur: **ambil daftar dari Drive (1 panggilan `product_index`) → bandingkan → salin ke Storage Supabase → terapkan**; app selalu menampilkan dari Supabase, tidak membaca Drive langsung.
- **Folder dibuat otomatis** untuk setiap `my_number` yang dipakai di `items` (maks 60 per run). Produk baru → folder muncul di sinkron berikutnya. Folder tidak pernah dihapus otomatis.
- **Folder berisi foto** → foto masuk ke **semua postingan** yang memakai produk itu (file Storage per postingan, keterangan `<kode> (foto produk Drive)`), foto bertanda lama produk itu (mis. foto impor) dihapus.
- **Folder belum pernah diisi** → tidak mengubah apa pun.
- **Hapus foto Drive di galeri app** → hilang di postingan itu saja, lalu kembali di sinkron berikutnya selama file masih di Drive. Untuk membuang permanen, hapus dari folder Drive.
- **Produk dihapus dari daftar item sebuah postingan** → foto bertanda produk itu di postingan tsb dibuang.
- Format: JPG/PNG/WEBP (WEBP disimpan apa adanya). Idempoten (index unik `posting_id + drive_file_id`); batas waktu 110 dtk per run, sisanya lanjut di run berikutnya.

**Ekstensi Chrome + skrip impor:** [`chrome-extension/`](chrome-extension/README.md) menambah tombol **📷 Foto produk** di halaman produk Shopee untuk mengunduh foto terpilih dengan nama `{shop_id}_{item_id}_{id gambar}`; [`scripts/import-foto-produk.mjs`](scripts/import-foto-produk.mjs) memetakan file itu ke kode item lewat `items.source_link`, mengunggahnya ke `Foto Produk/<kode>`, lalu menjalankan sinkron.

**Tempel (Ctrl+V) vs folder Drive:** dua-duanya tampil di galeri yang sama. Tempel = per postingan, otomatis dikompres ke JPG, tidak bertanda. Folder Drive = per produk, menyebar ke semua postingan. Jangan isi produk yang sama di postingan yang sama lewat dua cara (foto dobel).

---

## Otomasi terjadwal (cron)
| Jadwal | Job | Yang dikerjakan |
|---|---|---|
| Harian 06:00 UTC | Vercel Cron → `/api/keepalive` | Query kecil ke Supabase supaya free tier tidak auto-pause. |
| Tiap jam menit **07** | pg_cron `buffer-queue-fill` → `buffer-queue` | Sinkron jadwal/status post dari Buffer (jadwal yang digeser di Buffer ikut tersimpan; semua post `sent`/hilang → postingan "Selesai di Buffer"), lalu kirim postingan "Siap posting" ke antrian Buffer sampai batas di Pengaturan. Butuh API key Buffer + channel aktif + jembatan Drive. |
| Tiap jam menit **37** | pg_cron `product-photos-sync` → `product-photos` | Sinkron foto produk dari Drive `Foto Produk/<kode>` (lihat di atas). |

Cek riwayat: `select * from cron.job_run_details order by start_time desc limit 10;` dan respons HTTP: `select created, status_code, content from net._http_response order by created desc limit 5;`.

---

## Backup & keamanan
- **Backup otomatis ke Drive** (Pengaturan) — `ziyafits-db.json` di `My Drive/ziyafits-backup-db/`, diperbarui ±15 detik setelah tiap perubahan. Restore = atomik. Backup **tidak** memuat rahasia (API key Buffer, token jembatan Drive) dan tidak memuat file foto (foto ada di Storage; foto produk juga bisa diambil ulang dari `Foto Produk/`).
- **Export/Import JSON** manual — cadangan tambahan (gambar tidak ikut; tersimpan di Storage).
- **Repo ini publik**: token (Edge Function, Apps Script) tidak pernah di-commit; isi lewat secret / Pengaturan.
- **RLS** — tiap user hanya bisa baca/tulis datanya sendiri; anon key di browser itu normal.
- **Matikan pendaftaran** setelah akun jadi: `VITE_ALLOW_SIGNUP=false` + matikan signup di Supabase.

---

## Keep-alive Supabase
Supabase free tier **auto-pause** bila project **~7 hari tidak ada aktivitas** (data tidak hilang, tapi perlu di-restore manual & lambat saat dibuka lagi).

**Otomatis (sudah terpasang):** **Vercel Cron** memanggil endpoint **`/api/keepalive`** setiap hari (06:00 UTC). Endpoint ini melakukan satu query kecil ke Supabase → dihitung sebagai aktivitas → timer pause ter-reset. Pakai env yang sudah ada (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), tanpa setting tambahan.

Cek di **Vercel → Settings → Cron Jobs** (muncul `/api/keepalive`, bisa di-**Run** untuk tes). Respons sehat:
```json
{ "ok": true, "db": 200, "at": "2026-..." }
```
> Vercel Hobby (gratis) menjalankan cron **1×/hari** — cukup untuk window 7 hari. Membuka app secara berkala juga sudah dihitung aktivitas.

### Cadangan: cron-job.org (opsional)
Kalau ingin redundansi atau Vercel cron tidak jalan:
1. Daftar gratis di **https://cron-job.org** → **Create cronjob**.
2. **URL/title:** `https://<url-vercel-mu>/api/keepalive`
3. **Request method:** `GET` — **tanpa payload/body & tanpa header khusus** (endpoint mengurus query Supabase sendiri di server; key tidak pernah diekspos).
4. **Schedule:** sekali sehari (mis. setiap hari jam 06:00). Simpan.

Itu saja — tidak ada body JSON yang perlu dikirim. (Endpoint juga menerima method apa pun, tapi GET paling simpel.)

---

## Pindah ke proyek Supabase baru
Kalau proyek Supabase lama tidak bisa dibuka lagi, ikuti [`supabase/MIGRASI.md`](supabase/MIGRASI.md): skema + Edge Function dari repo ini, data dari backup Drive (`ziyafits-db.json`), foto produk dari Drive `Generate/backup-foto-produk/`.

---

## Troubleshooting
| Masalah | Solusi |
|---|---|
| "Supabase belum dikonfigurasi" | `.env` belum/terisi salah; cek lalu restart `npm run dev`. |
| Gagal login / "Email not confirmed" | Matikan **Confirm email** di Supabase, atau cek email. |
| Error simpan/upload, atau fitur baru error | Jalankan ulang `supabase/schema.sql` (kolom/fungsi/bucket terbaru). |
| Tombol Bagikan tidak muncul/efek | Web Share butuh **HTTPS + HP** (Android Chrome/iOS 15+); di desktop pakai Unduh. |
| Short link tidak ke-resolve di lokal | Pastikan `npm run dev` (middleware aktif); di produksi via Vercel `/api/resolve`. |
| Dimensi foto 0×0 di rincian HP | Aktifkan **Metadata iPhone 13** (menulis tag dimensi EXIF). |
| Supabase "project paused" / lambat setelah lama nganggur | Restore di dashboard Supabase. Pastikan cron **/api/keepalive** jalan (lihat [Keep-alive](#keep-alive-supabase)). |
| "Apps Script belum versi terbaru" | `Code.gs` yang ter-deploy lama. Update dari repo lalu **Manage deployments → New version** (lihat [2c](#2c-jembatan-google-drive)). |
| "Jembatan Drive belum diisi di Pengaturan" | Isi URL + token di **Pengaturan → Simpan otomatis ke Google Drive** dan tekan **Simpan**. |
| Kode item tampil angka aneh (mis. `1383`) | `items.ref_code` terisi; kosongkan (NULL) supaya kode dihitung dari `my_number`. |
| Foto Drive yang dihapus di app muncul lagi | Normal: file masih di `Foto Produk/<kode>`. Hapus dari folder Drive. |

---

## Struktur kode
```
supabase/schema.sql      DDL + RLS + bucket Storage + RPC reserve_item_numbers, export_backup, restore_backup
supabase/functions/      Edge Function import-image, buffer-queue (antrian + sinkron Buffer), product-photos (foto produk dari Drive); token via secret IMPORT_TOKEN
supabase/MIGRASI.md      Panduan pindah ke proyek Supabase baru
chrome-extension/        Ekstensi Chrome: unduh foto produk Shopee dengan nama {shop}_{item}_{id}
scripts/ext-product-list.mjs    Buat antrian produk (chrome-extension/products.json) untuk mode semi-otomatis ekstensi
scripts/import-foto-produk.mjs  Impor hasil ekstensi ke Drive Foto Produk/<kode> + sinkron
drive-bridge/Code.gs     Apps Script: simpan hasil ke Drive, backup/restore DB, file Buffer, folder Foto Produk (token placeholder)
api/carousel.js          Serverless: render sampul + katalog (opsional simpan ke Drive)
api/_carousel-layout.js  Tata letak carousel (dipakai server & browser)
api/resolve.js           Serverless Vercel: resolve short link Shopee
api/_resolve-core.js     Logika resolve (dipakai juga middleware dev di vite.config.ts)
api/keepalive.js         Keep-alive (dipanggil Vercel Cron harian — vercel.json) agar Supabase tidak auto-pause
src/lib/format.ts        Fungsi murni: tanggal, parse link, caption, cek sinkron, tahap, kode katalog
src/lib/shopee.ts        Parse {shop}/{item}, link bersih, cari duplikat, expand short link
src/lib/humanize.ts      Grain + color jitter + EXIF iPhone 13 (piexifjs)
src/lib/db.ts            Query Supabase + counter atomik + import backup
src/lib/images.ts        Upload/kompres/hapus gambar ke Storage
src/lib/supabase.ts      Inisialisasi client
src/lib/backup.ts        Sync otomatis & restore database ke/dari Drive
src/lib/drive.ts         Kirim hasil ke Drive lewat Apps Script
src/lib/carousel.ts      Render sampul & katalog di browser
src/lib/prompts.ts       Prompt try-on, upscale, video (wizard)
src/lib/batch.ts         Logika Mode batch
src/lib/buffer.ts        Panggil Edge Function buffer-queue (kirim, isi antrian, sinkron, channel)
src/lib/productPhotos.ts Panggil Edge Function product-photos
src/components/BufferPanel.tsx        Panel jadwal Buffer per postingan (+ tombol Sinkron dari Buffer)
src/components/ProductPhotosCard.tsx  Kartu Pengaturan: sinkron foto produk dari Drive
public/base/             Gambar dasar Ziya + manifest.json (urutan Base N)
src/context/             AuthContext + ToastContext
src/pages/               LoginPage, DashboardPage, PostingEditorPage, ProductsPage,
                         CollagePage, CollectionPage, SettingsPage,
                         WizardPage (/tambah), BatchPage, BatchQueuePage
src/components/          Layout, ProtectedRoute, ItemRow, CopyButton, SyncBadge,
                         StageBadges, ImageGallery, BaseImagesPanel
```
