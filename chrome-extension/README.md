# Ekstensi Chrome: Foto Produk Shopee

Membantu mengambil foto produk dari halaman Shopee **secara manual** (kamu yang membuka halaman & mengklik), dengan nama file yang bisa dipetakan ke kode item di app.

## Pasang (sekali)
1. Buka `chrome://extensions` → nyalakan **Developer mode** (kanan atas).
2. **Load unpacked** → pilih folder `chrome-extension/` dari repo ini.
3. (Disarankan) Chrome → Settings → Downloads → matikan **Ask where to save each file**, supaya unduhan langsung masuk folder.

## Pakai
1. Buka halaman produk Shopee seperti biasa (boleh login).
2. Klik tombol **📷 Foto produk** di **kiri bawah**, atau klik **ikon ekstensi** di toolbar Chrome (pin dulu lewat ikon puzzle 🧩; cara ini juga jalan di tab yang dibuka sebelum ekstensi dipasang) → panel berisi gambar di halaman (urutan atas = galeri produk).
   Kalau ada foto galeri yang belum muncul, klik/scroll thumbnail galeri dulu lalu buka panel lagi.
3. Centang foto produk polos → **Unduh**. File masuk ke `Downloads/shopee-produk/` dengan nama
   `{shop_id}_{item_id}_{id gambar}.{jpg|png|webp}` (ekstensi mengikuti format yang dikirim Shopee).

## Mode antrian (semi-otomatis)
Pilih foto tetap manual; ekstensi hanya membuka produk berikutnya.
1. Buat daftar antrian (produk yang masih memakai foto impor, folder Drive-nya kosong, dan belum diunduh):
   ```bash
   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/ext-product-list.mjs
   ```
   Hasilnya `chrome-extension/products.json` (tidak di-commit). Lalu reload ekstensi di `chrome://extensions`.
2. Buka `shopee.co.id` lalu klik **ikon ekstensi** di toolbar → produk pertama antrian terbuka.
3. Panel terbuka sendiri dengan **kode item** (mis. `B 103`), kategori, dan progres. Centang foto → **Unduh & lanjut ›** (buka produk berikutnya) / **Unduh saja** / **Lewati ›** / **Muat ulang gambar**.
4. Progres (selesai/dilewati) tersimpan di ekstensi; buat ulang `products.json` kapan saja untuk menyegarkan daftar. Untuk mengulang progres dari nol: hapus lalu pasang lagi ekstensinya.

Tanpa `products.json` ekstensi tetap jalan seperti biasa (tombol unduh saja, tanpa antrian).

## Masukkan ke app
`{shop_id}_{item_id}` = kunci produk yang sama dengan `items.source_link`, jadi foto bisa dipetakan ke kode item (mis. `B 130`):
```bash
SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... IMPORT_TOKEN=... \
  node scripts/import-foto-produk.mjs            # default folder ~/Downloads/shopee-produk
```
Skrip mengunggah ke Drive `Foto Produk/<kode>`, memindahkan file yang sudah diimpor ke `shopee-produk/sudah-diimpor/`, lalu menjalankan sinkron `product-photos` (foto masuk ke semua postingan yang memakai produk itu). `--dry-run` untuk melihat pemetaan saja. File yang produknya belum ada di database dilaporkan dan dibiarkan.

## Kalau tidak muncul
- Refresh tab Shopee (F5) setelah memasang/memperbarui ekstensi; atau pakai ikon toolbar.
- Setelah `git pull` versi baru: `chrome://extensions` → tombol ↻ (reload) di kartu ekstensi.

## Batasan
- Hanya membaca gambar yang sudah tampil di halaman; tidak ada navigasi/klik otomatis.
- Panel memuat maksimal 60 gambar pertama di halaman (gambar rekomendasi produk lain bisa ikut tampil di bawah — jangan dicentang).
- Shopee bisa mengubah struktur halaman; kalau tombol/gambar tidak muncul, laporkan untuk disesuaikan.
