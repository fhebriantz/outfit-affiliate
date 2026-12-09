-- =============================================================
-- Outfit Affiliate Manager - Skema Database Supabase
-- Cara pakai: buka Supabase Dashboard > SQL Editor > New query,
-- paste semua isi file ini, lalu klik "Run".
-- Aman dijalankan ulang (pakai IF NOT EXISTS / DROP POLICY IF EXISTS).
-- =============================================================

-- ---------- Tabel: postings ----------
create table if not exists public.postings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  tanggal date not null,
  label text,
  ref_nama text,
  ref_url text,
  ref_tanggal text,
  caption_hashtags text,
  catatan text,
  drive_url text,
  status text not null default 'draft',
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

-- Tambah kolom untuk instalasi lama (aman dijalankan ulang).
alter table public.postings add column if not exists drive_url text;
alter table public.postings add column if not exists archived_at timestamptz;

-- ---------- Tabel: items ----------
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  posting_id uuid not null references public.postings (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  urutan int not null default 1,
  my_number int not null default 1,
  kategori text,
  ref_code text,
  source_link text,
  affiliate_link text,
  created_at timestamptz not null default now()
);

create index if not exists items_posting_id_idx on public.items (posting_id);
create index if not exists items_user_number_idx on public.items (user_id, my_number);
create index if not exists postings_user_tanggal_idx on public.postings (user_id, tanggal desc);

-- ---------- Tabel: images (screenshot referensi per postingan) ----------
create table if not exists public.images (
  id uuid primary key default gen_random_uuid(),
  posting_id uuid not null references public.postings (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  path text not null,            -- path file di Storage bucket "screenshots"
  caption text,                  -- catatan opsional (mis. "varian merah")
  created_at timestamptz not null default now()
);
create index if not exists images_posting_id_idx on public.images (posting_id);
-- Foto produk dari Drive (Edge Function product-photos): item_number = my_number produk di foto,
-- drive_file_id = file sumber di Drive "Foto Produk/<kode item>" (null = foto lama/manual).
alter table public.images add column if not exists item_number int;
alter table public.images add column if not exists drive_file_id text;
create index if not exists images_user_item_idx on public.images (user_id, item_number);
create unique index if not exists images_posting_drive_file_uq on public.images (posting_id, drive_file_id) where drive_file_id is not null;

-- ---------- Tabel: settings (1 baris per user) ----------
create table if not exists public.settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  default_hashtags text not null default '#recomendationoutfithijab #hijaboutfit #hijabootd',
  kategori_presets text[] not null default '{blouse,rok,sepatu,outer,celana,dress,kerudung,tas}',
  last_number int not null default 0,  -- counter nomor item (monotonic)
  last_folder int not null default 0   -- counter label folder postingan (monotonic)
);
-- Tambah kolom counter untuk instalasi lama (aman dijalankan ulang).
alter table public.settings add column if not exists last_number int not null default 0;
alter table public.settings add column if not exists last_folder int not null default 0;
alter table public.settings add column if not exists drive_bridge_url text;   -- URL Web App Apps Script (jembatan Drive)
alter table public.settings add column if not exists drive_bridge_token text; -- token Code.gs
alter table public.postings add column if not exists batch_id uuid;    -- postingan yang dibuat bersama (Tambah batch)
alter table public.postings add column if not exists wizard_step int;  -- langkah terakhir Mode langkah
alter table public.postings add column if not exists hook text;      -- judul sampul carousel ('|' = ganti baris)
-- Antrian Buffer (Edge Function buffer-queue)
alter table public.postings add column if not exists buffer_status text;      -- null | siap | antri | terkirim | gagal
alter table public.postings add column if not exists buffer_media text;       -- carousel | video
alter table public.postings add column if not exists buffer_caption text;     -- caption final yang dikirim
alter table public.postings add column if not exists buffer_ready_at timestamptz;
alter table public.postings add column if not exists buffer_sent_at timestamptz;
alter table public.postings add column if not exists buffer_posts jsonb;      -- [{channel_id, service, post_id, due_at, notification}]
alter table public.postings add column if not exists buffer_error text;
-- Akun tujuan (ziyafits | dyafits | oyafits); null = ziyafits. Penyimpanan sementara file Buffer ada di akhir file ini.
alter table public.postings add column if not exists account text;
-- Video final di Drive Generate/<label> (diisi saat upload video dari app). null/0 = belum ada.
alter table public.postings add column if not exists video_count int;
alter table public.settings add column if not exists buffer_api_key text;     -- API key Buffer (tidak ikut backup)
alter table public.settings add column if not exists buffer_org_id text;
alter table public.settings add column if not exists buffer_channels jsonb;   -- [{id, service, name, enabled, notification}]
alter table public.settings add column if not exists buffer_max_ahead int not null default 3;
create index if not exists postings_batch_id_idx on public.postings(batch_id);

-- =============================================================
-- Row Level Security (RLS): tiap user hanya bisa lihat datanya sendiri
-- =============================================================
alter table public.postings enable row level security;
alter table public.items    enable row level security;
alter table public.images   enable row level security;
alter table public.settings enable row level security;

-- postings
drop policy if exists "postings_select_own" on public.postings;
drop policy if exists "postings_insert_own" on public.postings;
drop policy if exists "postings_update_own" on public.postings;
drop policy if exists "postings_delete_own" on public.postings;
create policy "postings_select_own" on public.postings for select using (auth.uid() = user_id);
create policy "postings_insert_own" on public.postings for insert with check (auth.uid() = user_id);
create policy "postings_update_own" on public.postings for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "postings_delete_own" on public.postings for delete using (auth.uid() = user_id);

-- items
drop policy if exists "items_select_own" on public.items;
drop policy if exists "items_insert_own" on public.items;
drop policy if exists "items_update_own" on public.items;
drop policy if exists "items_delete_own" on public.items;
create policy "items_select_own" on public.items for select using (auth.uid() = user_id);
create policy "items_insert_own" on public.items for insert with check (auth.uid() = user_id);
create policy "items_update_own" on public.items for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "items_delete_own" on public.items for delete using (auth.uid() = user_id);

-- images
drop policy if exists "images_select_own" on public.images;
drop policy if exists "images_insert_own" on public.images;
drop policy if exists "images_update_own" on public.images;
drop policy if exists "images_delete_own" on public.images;
create policy "images_select_own" on public.images for select using (auth.uid() = user_id);
create policy "images_insert_own" on public.images for insert with check (auth.uid() = user_id);
create policy "images_update_own" on public.images for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "images_delete_own" on public.images for delete using (auth.uid() = user_id);

-- settings
drop policy if exists "settings_select_own" on public.settings;
drop policy if exists "settings_insert_own" on public.settings;
drop policy if exists "settings_update_own" on public.settings;
create policy "settings_select_own" on public.settings for select using (auth.uid() = user_id);
create policy "settings_insert_own" on public.settings for insert with check (auth.uid() = user_id);
create policy "settings_update_own" on public.settings for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================
-- Storage: bucket "screenshots" untuk upload gambar screenshot
-- Path file: <user_id>/<posting_id>/<uuid>.<ext>
-- Bucket public (gampang ditampilkan di HP), tapi upload/hapus
-- hanya boleh oleh pemilik folder (segmen pertama path = user_id).
-- =============================================================
insert into storage.buckets (id, name, public)
values ('screenshots', 'screenshots', true)
on conflict (id) do update set public = true;

drop policy if exists "screenshots_insert_own" on storage.objects;
drop policy if exists "screenshots_update_own" on storage.objects;
drop policy if exists "screenshots_delete_own" on storage.objects;

create policy "screenshots_insert_own" on storage.objects for insert
  with check (bucket_id = 'screenshots' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "screenshots_update_own" on storage.objects for update
  using (bucket_id = 'screenshots' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "screenshots_delete_own" on storage.objects for delete
  using (bucket_id = 'screenshots' and auth.uid()::text = (storage.foldername(name))[1]);

-- =============================================================
-- Fungsi atomik: pesan nomor item (hindari nomor kembar saat
-- diakses bersamaan dari >1 device). Mengembalikan nomor PERTAMA
-- yang dipesan. Base = max(counter, nomor item tertinggi) -> aman
-- untuk data lama & tidak pernah memakai ulang nomor.
-- =============================================================
create or replace function public.reserve_item_numbers(p_count int)
returns int
language plpgsql
as $$
declare
  v_floor int;
  v_new int;
begin
  insert into public.settings (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select coalesce(max(my_number), 0) into v_floor from public.items where user_id = auth.uid();
  update public.settings
     set last_number = greatest(last_number, v_floor) + p_count
   where user_id = auth.uid()
   returning last_number into v_new;
  return v_new - p_count + 1;
end;
$$;
-- =============================================================
-- Backup & restore database (dipakai tombol Sync/Restore Drive di Pengaturan)
-- export_backup(): snapshot konsisten semua data user (1 transaksi) -> jsonb.
-- restore_backup(data): MENGGANTI semua data user dengan isi backup.
--   Seluruh fungsi berjalan dalam SATU transaksi: kalau ada satu saja
--   error (file rusak, data tidak cocok), semua dibatalkan otomatis dan
--   database tetap seperti sebelum restore.
-- File gambar di Storage tidak disentuh; counter nomor tidak pernah turun.
-- =============================================================
create or replace function public.export_backup()
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Harus login untuk backup';
  end if;
  return jsonb_build_object(
    'app', 'outfit-affiliate',
    'version', 2,
    'exported_at', now(),
    'postings', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at, p.id) from postings p where p.user_id = uid), '[]'::jsonb),
    'items',    coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at, i.id) from items i where i.user_id = uid), '[]'::jsonb),
    'images',   coalesce((select jsonb_agg(to_jsonb(g) order by g.created_at, g.id) from images g where g.user_id = uid), '[]'::jsonb),
    -- URL & token jembatan Drive serta API key Buffer sengaja tidak ikut.
    'settings', (select to_jsonb(s) - 'drive_bridge_url' - 'drive_bridge_token' - 'buffer_api_key' from settings s where s.user_id = uid)
  );
end;
$$;

create or replace function public.restore_backup(p_data jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_postings jsonb := p_data -> 'postings';
  v_items    jsonb := coalesce(p_data -> 'items', '[]'::jsonb);
  v_images   jsonb := coalesce(p_data -> 'images', '[]'::jsonb);
  v_settings jsonb := p_data -> 'settings';
  n_p int; n_i int; n_g int;
  v_max_num int; v_max_folder int;
begin
  if uid is null then
    raise exception 'Harus login untuk restore';
  end if;
  if jsonb_typeof(v_postings) is distinct from 'array'
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_typeof(v_images) <> 'array' then
    raise exception 'File backup tidak valid (postings/items/images harus berupa daftar)';
  end if;
  if exists (select 1 from jsonb_array_elements(v_postings) e where coalesce(e ->> 'id', '') = '' or coalesce(e ->> 'tanggal', '') = '') then
    raise exception 'File backup tidak valid (ada postingan tanpa id/tanggal)';
  end if;

  -- Hapus data lama milik user (item & gambar ikut terhapus lewat cascade).
  delete from images   where user_id = uid;
  delete from items    where user_id = uid;
  delete from postings where user_id = uid;

  -- Masukkan isi backup apa adanya (id asli dipertahankan), user_id dipaksa = user saat ini.
  insert into postings
  select * from jsonb_populate_recordset(null::postings, (
    select coalesce(jsonb_agg(jsonb_build_object('created_at', now(), 'status', 'draft') || e || jsonb_build_object('user_id', uid)), '[]'::jsonb)
    from jsonb_array_elements(v_postings) e));
  get diagnostics n_p = row_count;

  insert into items
  select * from jsonb_populate_recordset(null::items, (
    select coalesce(jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'created_at', now(), 'urutan', 1, 'my_number', 1) || e || jsonb_build_object('user_id', uid)), '[]'::jsonb)
    from jsonb_array_elements(v_items) e));
  get diagnostics n_i = row_count;

  insert into images
  select * from jsonb_populate_recordset(null::images, (
    select coalesce(jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'created_at', now()) || e || jsonb_build_object('user_id', uid)), '[]'::jsonb)
    from jsonb_array_elements(v_images) e));
  get diagnostics n_g = row_count;

  -- Settings: hashtag & kategori ikut backup; counter TIDAK PERNAH turun
  -- (nomor katalog sudah terpakai di collshp, jangan sampai terpakai ulang).
  insert into settings (user_id) values (uid) on conflict (user_id) do nothing;
  select coalesce(max(my_number), 0) into v_max_num from items where user_id = uid;
  select coalesce(max(nullif(regexp_replace(label, '\D', '', 'g'), '')::int), 0) into v_max_folder
    from postings where user_id = uid and label ~ '^\s*\d+\s*$';
  update settings s set
    default_hashtags = coalesce(v_settings ->> 'default_hashtags', s.default_hashtags),
    kategori_presets = coalesce((select array_agg(x) from jsonb_array_elements_text(
                         case when jsonb_typeof(v_settings -> 'kategori_presets') = 'array' then v_settings -> 'kategori_presets' end) x),
                         s.kategori_presets),
    last_number = greatest(s.last_number, coalesce((v_settings ->> 'last_number')::int, 0), v_max_num),
    last_folder = greatest(s.last_folder, coalesce((v_settings ->> 'last_folder')::int, 0), v_max_folder)
  where s.user_id = uid;

  return jsonb_build_object('postings', n_p, 'items', n_i, 'images', n_g);
end;
$$;

revoke execute on function public.export_backup() from public, anon;
revoke execute on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.export_backup() to authenticated;
grant execute on function public.restore_backup(jsonb) to authenticated;

-- =============================================================
-- Jadwal pengisi antrian Buffer (pg_cron + pg_net), tiap jam menit ke-7.
-- Token cron dibuat acak di tabel app_secrets (tanpa akses anon/authenticated).
-- =============================================================
create table if not exists public.app_secrets (name text primary key, value text not null);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;
insert into public.app_secrets (name, value)
values ('buffer_cron_token', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (name) do nothing;
-- Jalankan sekali setelah Edge Function buffer-queue di-deploy (ganti <PROJECT_REF>):
--   create extension if not exists pg_cron;
--   select cron.schedule('buffer-queue-fill', '7 * * * *', $$
--     select net.http_post(
--       url := 'https://<PROJECT_REF>.supabase.co/functions/v1/buffer-queue',
--       body := jsonb_build_object('action', 'fill', 'token',
--                 (select value from public.app_secrets where name = 'buffer_cron_token')),
--       headers := '{"Content-Type":"application/json"}'::jsonb,
--       timeout_milliseconds := 150000)
--   $$);

-- ---------- Penyimpanan sementara file untuk Buffer ----------
-- Bucket privat untuk sampul/katalog/video yang dikirim ke Buffer.
-- Edge Function menghapus file setelah terkirim ke Buffer.
insert into storage.buckets (id, name, public, file_size_limit)
values ('buffer-media', 'buffer-media', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "buffer_media_select_own" on storage.objects;
drop policy if exists "buffer_media_insert_own" on storage.objects;
drop policy if exists "buffer_media_update_own" on storage.objects;
drop policy if exists "buffer_media_delete_own" on storage.objects;

create policy "buffer_media_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'buffer-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "buffer_media_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'buffer-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "buffer_media_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'buffer-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "buffer_media_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'buffer-media' and (storage.foldername(name))[1] = auth.uid()::text);
