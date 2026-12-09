# Pindah ke proyek Supabase baru

Riwayat: `hiacwajbamswyaxzdyrz` → `geggybwmsokcagfodjcz` → `mewivvyvpljhnpqptejx` (proyek saat ini, sejak 9 Des 2026).

Panduan kalau proyek Supabase yang dipakai tidak bisa dibuka lagi
(mis. akun GitHub untuk login Supabase diblokir). Semua yang dibutuhkan untuk
membangun ulang ada di repo ini + Google Drive, **tanpa perlu akses ke proyek lama**.

## Yang disimpan di mana

| Bagian | Lokasi | Catatan |
|---|---|---|
| Skema DB (tabel, RLS, bucket, RPC `reserve_item_numbers`, `export_backup`, `restore_backup`, `app_secrets`) | `supabase/schema.sql` | Lengkap termasuk `postings.hook`, kolom Buffer, `images.item_number`/`drive_file_id`. Aman dijalankan ulang. |
| Edge Function `import-image`, `buffer-queue`, `product-photos` | `supabase/functions/*/index.ts` | Token dibaca dari secret `IMPORT_TOKEN` / `app_secrets`, bukan ditulis di kode. |
| Jadwal cron (`buffer-queue-fill`, `product-photos-sync`) | SQL di README → Setup 2b | Harus dibuat ulang di proyek baru (pg_cron tidak ikut backup). |
| Jembatan Drive (Apps Script) | `drive-bridge/Code.gs` | Token diganti placeholder; isi token sendiri saat deploy. Web app lama tetap jalan (tidak tergantung Supabase). |
| Data (postingan, item, gambar, settings/counter) | Drive: `My Drive/ziyafits-backup-db/ziyafits-db.json` | Otomatis ditimpa tiap ada perubahan di app (PR #16). |
| File foto produk (bucket `screenshots`) | Drive: `Generate/backup-foto-produk/` | Nama file = `<posting_id>__<nama file>`; path asli = `<user_id lama>/<posting_id>/<nama file>`. |
| Hasil try-on & slide | Drive `Generate/<nomor>` dan folder Generates | Tidak pernah disimpan di Supabase. |
| Foto polos produk | Drive `Foto Produk/<kode item>` | Sinkron `product-photos` memasukkannya lagi ke postingan secara otomatis. |
| API key Buffer, URL+token jembatan Drive | Tidak di-backup (rahasia) | Isi ulang di Pengaturan. |

Yang **tidak** ikut dan tidak dibutuhkan: tabel lama `zz_draft_*` (draf awal, tidak dipakai app)
dan fungsi pendukungnya (`format_catalog_code`, `shopee_key`, `upsert_product`, `next_posting_label`).

## Langkah migrasi

1. **Buat akun & proyek Supabase baru** dengan login email (bukan GitHub), region Singapore.
2. **SQL Editor** → jalankan seluruh isi `supabase/schema.sql`. Lalu aktifkan extension `pg_net`
   dan `pg_cron` (Database → Extensions).
3. **Edge Function** `import-image`, `buffer-queue`, `product-photos`: deploy dari `supabase/functions/`
   dengan *Verify JWT* **mati**. Buat secret `IMPORT_TOKEN` (string acak baru, mis. 32 huruf hex).
   Lalu buat 2 jadwal cron (SQL di README → Setup 2b, ganti `<PROJECT_REF>`).
4. **Vercel** (proyek outfit-affiliate) → Settings → Environment Variables:
   ganti `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` dengan milik proyek baru, lalu Redeploy.
5. **Authentication** → URL Configuration: Site URL `https://outfit-affiliate.vercel.app`
   (+ `http://localhost:5173/**` di Redirect URLs). Matikan *Confirm email*.
   Buka app → **Daftar** dengan email yang sama seperti dulu (login app memakai email + password).
6. Di app → **Pengaturan**: isi lagi URL Apps Script + token Drive (tekan **Simpan**), lalu **Restore dari Drive**.
   Setelah akun jadi, matikan *Allow new users to sign up* di Supabase + `VITE_ALLOW_SIGNUP=false` di Vercel.
   Restore mengganti semua data dalam satu transaksi; counter nomor katalog (`last_number`)
   dan nomor folder (`last_folder`) ikut kembali dan tidak pernah turun.
7. **Foto produk**: unggah ulang isi `Generate/backup-foto-produk/` ke bucket `screenshots`.
   Karena `user_id` di proyek baru berbeda, path gambar perlu diganti prefiksnya:
   ```sql
   -- ganti <UID_LAMA> dan <UID_BARU>
   update public.images set path = replace(path, '<UID_LAMA>/', '<UID_BARU>/');
   ```
   lalu unggah tiap file ke `screenshots/<UID_BARU>/<posting_id>/<nama file>`
   (Claude bisa melakukannya lewat Edge Function `import-image` dengan URL file Drive).
   UID lama: `4986778e-2ca6-4c5b-b680-d1a334839c16`.
8. **Buffer**: isi API key, **Muat channel dari Buffer**, atur mode, **Simpan**.
9. Cek: daftar postingan & kode katalog tampil (B xxx, bukan angka ribuan), thumbnail muncul,
   tombol Sync Drive berhasil, **Sinkron foto produk sekarang** berhasil, `/api/carousel` jalan
   (pakai token `IMPORT_TOKEN` yang baru). Riwayat cron: `select * from cron.job_run_details order by start_time desc;`
