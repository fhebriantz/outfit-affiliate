#!/usr/bin/env node
// Buat chrome-extension/products.json = antrian produk untuk ekstensi foto produk:
// produk yang masih memakai foto impor (foto bertanda produk yang bukan dari Drive, mis. hasil impor
// data affiliate lain), folder Drive "Foto Produk/<kode>"-nya masih kosong, dan belum ada fotonya di
// ~/Downloads/shopee-produk (termasuk sudah-diimpor/). Produk dengan foto unggahan manual tidak masuk. File ini tidak di-commit (berisi data pribadi).
//
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/ext-product-list.mjs [--semua]
//   --semua : masukkan semua produk (abaikan foto impor, isi Drive, dan Downloads).
// Setelah dibuat: chrome://extensions -> reload ekstensi.
import { readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const ALL = process.argv.includes('--semua')
const URL_ = process.env.SUPABASE_URL
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!URL_ || !KEY) {
  console.error('[STOP] Isi env SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'chrome-extension', 'products.json')
const DL = join(homedir(), 'Downloads', 'shopee-produk')

/** Kode katalog dari my_number (sama dengan formatItemCode di src/lib/format.ts). */
const itemCode = (n) => `${String.fromCharCode(65 + Math.floor((n - 1) / 900))} ${100 + ((n - 1) % 900)}`
/** Kunci "{shop}/{item}" (sama dengan parseShopeeKey di src/lib/shopee.ts). */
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
    const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Range: `${from}-${from + 999}` } })
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`)
    const rows = await r.json()
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}

const items = await rest('items?select=user_id,my_number,kategori,source_link&order=my_number')
const products = new Map() // my_number -> entry
for (const it of items) {
  const key = shopeeKey(it.source_link)
  if (!key || products.has(it.my_number)) continue
  products.set(it.my_number, { code: itemCode(it.my_number), kategori: it.kategori, key, link: `https://shopee.co.id/product/${key}`, user_id: it.user_id })
}

// my_number yang masih punya foto impor (bertanda produk, bukan dari Drive).
const placeholder = new Set(
  (await rest('images?select=item_number&item_number=not.is.null&drive_file_id=is.null')).map((r) => r.item_number),
)

let filled = new Set()
let downloaded = new Set()
if (!ALL) {
  for (const s of await rest('settings?select=drive_bridge_url,drive_bridge_token')) {
    if (!s.drive_bridge_url || !s.drive_bridge_token) continue
    const r = await fetch(s.drive_bridge_url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: s.drive_bridge_token, action: 'product_index' }),
    })
    const j = JSON.parse(await r.text())
    for (const f of j.folders ?? []) if (f.files?.some((x) => x.name !== 'link-shopee.txt')) filled.add(f.name)
  }
  for (const d of [DL, join(DL, 'sudah-diimpor')]) {
    try {
      for (const f of readdirSync(d)) {
        const m = f.match(/^(\d+)_(\d+)_/)
        if (m) downloaded.add(`${m[1]}/${m[2]}`)
      }
    } catch {}
  }
}

const list = [...products.entries()]
  .filter(([n]) => ALL || placeholder.has(n))
  .map(([, p]) => p)
  .filter((p) => !filled.has(p.code) && !downloaded.has(p.key))
  .map(({ code, kategori, key, link }) => ({ code, kategori, key, link }))
writeFileSync(OUT, JSON.stringify({ generated_at: new Date().toISOString(), items: list }, null, 1) + '\n')
console.log(`[OK] ${list.length} produk di antrian (${filled.size} folder Drive sudah berisi, ${downloaded.size} sudah diunduh) -> ${OUT}`)
if (list.length) console.log(`     Mulai: ${list[0].code} ${list[0].link}`)
