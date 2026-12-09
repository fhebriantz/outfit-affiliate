#!/usr/bin/env node
// Impor foto produk hasil ekstensi Chrome (chrome-extension/) ke Drive "Foto Produk/<kode item>",
// lalu jalankan sinkron product-photos supaya foto masuk ke semua postingan.
//
// Nama file dari ekstensi: {shop_id}_{item_id}_{id gambar}.{jpg|png|webp}
// {shop_id}/{item_id} dicocokkan ke items.source_link -> my_number -> kode "B 130".
//
// Pakai:
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... [IMPORT_TOKEN=...] \
//     node scripts/import-foto-produk.mjs [folder]          (default: ~/Downloads/shopee-produk)
//   Tambah --dry-run untuk melihat pemetaan tanpa mengunggah.
//
// File yang berhasil diunggah dipindah ke <folder>/sudah-diimpor/. File yang produknya tidak
// ada di database dibiarkan dan dilaporkan. Aman diulang: file yang namanya sudah ada di folder
// Drive produk itu dilewati.
import { readdirSync, readFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const args = process.argv.slice(2)
const DRY = args.includes('--dry-run')
const DIR = args.find((a) => !a.startsWith('--')) ?? join(homedir(), 'Downloads', 'shopee-produk')
const URL_ = process.env.SUPABASE_URL
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const IMPORT_TOKEN = process.env.IMPORT_TOKEN
if (!URL_ || !KEY) {
  console.error('[STOP] Isi env SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const FILE_RE = /^(\d+)_(\d+)_([A-Za-z0-9_-]+)\.(jpe?g|png|webp)$/i
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** Kode katalog dari my_number (sama dengan formatItemCode di src/lib/format.ts). */
function itemCode(n) {
  const idx = Math.floor(n) - 1
  return `${String.fromCharCode(65 + Math.floor(idx / 900))} ${100 + (idx % 900)}`
}

/** Kunci "{shop}/{item}" dari link Shopee (sama dengan parseShopeeKey di src/lib/shopee.ts). */
function shopeeKey(raw) {
  if (!raw) return null
  const path = raw.trim().split('#')[0].split('?')[0]
  const dot = path.match(/-i\.(\d+)\.(\d+)/i)
  if (dot) return `${dot[1]}/${dot[2]}`
  const segs = path.split('/').filter(Boolean)
  for (let i = segs.length - 1; i >= 1; i--)
    if (/^\d{4,}$/.test(segs[i]) && /^\d{4,}$/.test(segs[i - 1])) return `${segs[i - 1]}/${segs[i]}`
  return null
}

async function rest(path) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${URL_}/rest/v1/${path}`, {
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Range: `${from}-${from + 999}` },
    })
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`)
    const rows = await r.json()
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}

async function bridge(s, payload) {
  const r = await fetch(s.drive_bridge_url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: s.drive_bridge_token, ...payload }),
    redirect: 'follow',
  })
  const j = JSON.parse(await r.text())
  if (!j.ok) throw new Error(`Drive: ${j.error ?? 'gagal'}`)
  return j
}

// ---- 1. File lokal ----
let files
try {
  files = readdirSync(DIR).filter((f) => FILE_RE.test(f))
} catch {
  console.error(`[STOP] Folder tidak ada: ${DIR}`)
  process.exit(1)
}
if (!files.length) {
  console.log(`[OK] Tidak ada file baru di ${DIR}`)
  process.exit(0)
}

// ---- 2. Peta kunci Shopee -> my_number ----
const items = await rest('items?select=user_id,my_number,source_link')
const byKey = new Map()
for (const it of items) {
  const k = shopeeKey(it.source_link)
  if (!k) continue
  const prev = byKey.get(k)
  if (!prev || it.my_number < prev.my_number) byKey.set(k, it)
}

const groups = new Map() // kode -> { user_id, files: [] }
const unmatched = []
for (const f of files) {
  const [, shop, item] = f.match(FILE_RE)
  const it = byKey.get(`${shop}/${item}`)
  if (!it) {
    unmatched.push(f)
    continue
  }
  const code = itemCode(it.my_number)
  if (!groups.has(code)) groups.set(code, { user_id: it.user_id, files: [] })
  groups.get(code).files.push(f)
}

console.log(`${files.length} file · ${groups.size} produk cocok · ${unmatched.length} tidak cocok`)
for (const [code, g] of [...groups].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })))
  console.log(`  ${code}: ${g.files.length} foto`)
if (unmatched.length) console.log(`[WARN] Produk tidak ada di database:\n  ${unmatched.join('\n  ')}`)
if (DRY || !groups.size) process.exit(0)

// ---- 3. Unggah ke Drive ----
const settings = new Map((await rest('settings?select=user_id,drive_bridge_url,drive_bridge_token')).map((s) => [s.user_id, s]))
const done = []
const indexCache = new Map()
for (const [code, g] of groups) {
  const s = settings.get(g.user_id)
  if (!s?.drive_bridge_url || !s?.drive_bridge_token) {
    console.log(`[WARN] ${code}: jembatan Drive belum diisi di Pengaturan`)
    continue
  }
  if (!indexCache.has(g.user_id)) indexCache.set(g.user_id, (await bridge(s, { action: 'product_index' })).folders ?? [])
  const existing = new Set(
    (indexCache.get(g.user_id).find((f) => f.name === code)?.files ?? []).map((x) => x.name),
  )
  const todo = g.files.filter((f) => !existing.has(f))
  for (let i = 0; i < todo.length; i += 5) {
    const chunk = todo.slice(i, i + 5)
    const payload = chunk.map((f) => ({
      name: f,
      mime: MIME[f.split('.').pop().toLowerCase()],
      data: readFileSync(join(DIR, f)).toString('base64'),
    }))
    // Simpan lewat Generate/<kode> lalu product_migrate memindahkannya ke Foto Produk/<kode>.
    await bridge(s, { label: code, files: payload })
  }
  done.push(...g.files)
  console.log(`[OK] ${code}: ${todo.length} diunggah${todo.length < g.files.length ? `, ${g.files.length - todo.length} sudah ada` : ''}`)
}
for (const s of settings.values()) if (s.drive_bridge_url && s.drive_bridge_token) await bridge(s, { action: 'product_migrate' })

// ---- 4. Pindahkan file yang sudah diimpor ----
mkdirSync(join(DIR, 'sudah-diimpor'), { recursive: true })
for (const f of done) renameSync(join(DIR, f), join(DIR, 'sudah-diimpor', f))

// ---- 5. Sinkron ke postingan ----
if (IMPORT_TOKEN) {
  const r = await fetch(`${URL_}/functions/v1/product-photos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'sync', token: IMPORT_TOKEN }),
  })
  const j = await r.json()
  for (const o of j.out ?? []) console.log(`[OK] Sinkron: diperbarui ${o.replaced?.join(', ') || '-'}${o.errors?.length ? ` · error: ${o.errors.join(' | ')}` : ''}`)
} else {
  console.log('[OK] Selesai. Tekan "Sinkron foto produk sekarang" di Pengaturan (atau tunggu menit ke-37).')
}
