# Pindah ke proyek Supabase baru

Panduan kalau proyek Supabase lama (`hiacwajbamswyaxzdyrz`) tidak bisa dibuka lagi
(mis. akun GitHub untuk login Supabase diblokir). Semua yang dibutuhkan untuk
membangun ulang ada di repo ini + Google Drive, **tanpa perlu akses ke proyek lama**.

## Yang disimpan di mana

| Bagian | Lokasi | Catatan |
|---|---|---|
| Skema DB (tabel, RLS, bucket, RPC `reserve_item_numbers`, `export_backup`, `restore_backup`) | `supabase/schema.sql` | Lengkap s.d. kolom `batch_id`/`wizard_step` (PR #17). Aman dijalankan ulang. |
| Edge Function `import-image` | `supabase/functions/import-image/index.ts` | Token dibaca dari secret `IMPORT_TOKEN`, bukan ditulis di kode. |
| Jembatan Drive (Apps Script) | `drive-bridge/Code.gs` | Token diganti placeholder; isi token sendiri saat deploy. Web app lama tetap jalan (tidak tergantung Supabase). |
| Data (postingan, item, gambar, settings/counter) | Drive: `My Drive/ziyafits-backup-db/ziyafits-db.json` | Otomatis ditimpa tiap ada perubahan di app (PR #16). |
| File foto produk (bucket `screenshots`) | Drive: `Generate/backup-foto-produk/` | Nama file = `<posting_id>__<nama file>`; path asli = `<user_id lama>/<posting_id>/<nama file>`. |
| Hasil try-on & slide | Drive `Generate/<nomor>` dan folder Generates | Tidak pernah disimpan di Supabase. |

Yang **tidak** ikut dan tidak dibutuhkan: tabel lama `zz_draft_*` (draf awal, tidak dipakai app)
dan fungsi pendukungnya (`format_catalog_code`, `shopee_key`, `upsert_product`, `next_posting_label`).

## Langkah migrasi

1. **Buat akun & proyek Supabase baru** dengan login email (bukan GitHub), region Singapore.
2. **SQL Editor** → jalankan seluruh isi `supabase/schema.sql`. Lalu aktifkan extension `pg_net`
   (Database → Extensions) — dipakai Claude untuk memanggil Edge Function / Apps Script.
3. **Edge Function** `import-image`: deploy dari `supabase/functions/import-image/index.ts`
   dengan *Verify JWT* **mati**. Buat secret `IMPORT_TOKEN` (string acak baru, mis. 32 huruf hex).
4. **Vercel** (proyek outfit-affiliate) → Settings → Environment Variables:
   ganti `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` dengan milik proyek baru, lalu Redeploy.
5. **Authentication** → URL Configuration: Site URL `https://outfit-affiliate.vercel.app`.
   Buka app → **Daftar** dengan email yang sama seperti dulu (login app memakai email + password).
6. Di app → **Pengaturan**: isi lagi URL Apps Script + token Drive, lalu **Restore dari Drive**.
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
8. Cek: daftar postingan & kode katalog tampil, thumbnail muncul, tombol Sync Drive berhasil,
   `/api/carousel` jalan (pakai token `IMPORT_TOKEN` yang baru).
