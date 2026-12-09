import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { decodeBase64 } from 'jsr:@std/encoding@1/base64'

// Sinkron foto produk dari Google Drive ke postingan.
//
// Alur (1 panggilan indeks ke Drive per sinkron):
//   1. Tiap produk (my_number di tabel items) punya folder Drive "Foto Produk/<kode item>",
//      mis. "Foto Produk/B 130". Folder yang belum ada dibuat otomatis (+ link-shopee.txt).
//   2. Foto polos produk cukup ditaruh di folder itu (dari HP/PC).
//   3. Kalau folder berisi foto: SEMUA postingan yang memakai produk itu (menurut tabel items)
//      mendapat foto tsb (1 baris images per file, file Storage per postingan), lalu foto lama
//      produk itu yang ditandai (images.item_number, mis. foto model Alesha) dihapus.
//      Folder yang belum berisi foto dilewati, jadi foto lama tetap ada.
//   4. File yang dihapus dari folder Drive ikut dihapus dari postingan. Kalau folder
//      dikosongkan (atau dihapus), semua foto Drive produk itu dibuang dari postingan; foto
//      non-Drive (mis. Alesha) tetap. Foto bertanda di postingan yang tidak lagi memakai produk
//      itu ikut dihapus. Foto yang diunggah manual (tanpa item_number) tidak pernah disentuh.
//
// Body (POST JSON):
//   { token, action: "sync" }        -> cron: semua user (token = IMPORT_TOKEN / app_secrets.buffer_cron_token)
//   { action: "sync" } + JWT user    -> milik user ini
//
// Deploy: Edge Function "product-photos", verify_jwt = false (JWT dicek di sini).
// Butuh drive-bridge/Code.gs versi dengan action product_index, product_ensure, file_get.

const CRON_TOKEN = Deno.env.get('IMPORT_TOKEN') ?? ''
const BUCKET = 'screenshots'
const TIME_BUDGET_MS = 110_000 // berhenti sebelum batas waktu Edge Function; sisanya lanjut di run berikutnya
const ENSURE_PER_RUN = 60 // maksimal folder baru yang dibuat per sinkron
const CONCURRENCY = 4

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...cors } })

interface Settings {
  user_id: string
  drive_bridge_url: string | null
  drive_bridge_token: string | null
}
interface ItemRow {
  posting_id: string
  my_number: number
  kategori: string | null
  source_link: string | null
}
interface ImageRow {
  id: string
  posting_id: string
  path: string
  item_number: number
  drive_file_id: string | null
}
interface DriveFile {
  id: string
  name: string
  mime: string
  size: number
}
interface DriveFolder {
  name: string
  id: string
  files: DriveFile[]
}

/** Kode katalog "B 130" dari my_number (sama dengan formatItemCode di app). */
function itemCode(n: number): string {
  const idx = Math.floor(n) - 1
  return `${String.fromCharCode(65 + Math.floor(idx / 900))} ${100 + (idx % 900)}`
}

const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const isImage = (f: DriveFile) => Boolean(IMAGE_EXT[f.mime]) || /\.(jpe?g|png|webp)$/i.test(f.name)

async function bridge(s: Settings, payload: Record<string, unknown>) {
  const r = await fetch(s.drive_bridge_url!, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: s.drive_bridge_token, ...payload }),
    redirect: 'follow',
  })
  const text = await r.text()
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new Error('Jawaban Drive tidak dikenali')
  }
}

/** Jalankan fn untuk tiap item, maksimal `limit` sekaligus. */
async function pool<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  let i = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++])
  })
  await Promise.all(workers)
}

const PAGE = 1000
/** Ambil semua baris (per 1000); gagal = lempar error, jangan pernah lanjut dengan data terpotong. */
async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

const sortCodes = (a: string[]) => a.sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))

async function syncUser(sb: SupabaseClient, s: Settings, deadline: number) {
  if (!s.drive_bridge_url || !s.drive_bridge_token) return { user: s.user_id, skipped: 'jembatan Drive belum diisi' }

  // ---- Data app (dibaca per halaman: PostgREST membatasi 1000 baris per query) ----
  const [itemRows, imageRows] = await Promise.all([
    fetchAll<ItemRow>((from, to) =>
      sb.from('items').select('posting_id,my_number,kategori,source_link').eq('user_id', s.user_id).order('id').range(from, to),
    ),
    fetchAll<ImageRow>((from, to) =>
      sb
        .from('images')
        .select('id,posting_id,path,item_number,drive_file_id')
        .eq('user_id', s.user_id)
        .not('item_number', 'is', null)
        .order('id')
        .range(from, to),
    ),
  ])

  const postingsOf = new Map<number, Set<string>>()
  const infoOf = new Map<number, ItemRow>()
  for (const it of itemRows) {
    if (!postingsOf.has(it.my_number)) postingsOf.set(it.my_number, new Set())
    postingsOf.get(it.my_number)!.add(it.posting_id)
    const prev = infoOf.get(it.my_number)
    if (!prev || (!prev.source_link && it.source_link)) infoOf.set(it.my_number, it)
  }
  const imagesOf = new Map<number, ImageRow[]>()
  for (const r of imageRows) {
    if (!imagesOf.has(r.item_number)) imagesOf.set(r.item_number, [])
    imagesOf.get(r.item_number)!.push(r)
  }

  // ---- Drive: 1 panggilan untuk semua folder produk ----
  const idx = await bridge(s, { action: 'product_index' })
  if (!idx.ok) {
    const err = String(idx.error ?? 'gagal')
    if (/label tidak valid/.test(err)) throw new Error('Apps Script belum versi terbaru (update Code.gs lalu deploy versi baru)')
    throw new Error(`Drive: ${err}`)
  }
  const folders = new Map<string, DriveFolder>()
  for (const f of (idx.folders ?? []) as DriveFolder[]) folders.set(f.name, f)

  // ---- Buat folder untuk produk yang belum punya ----
  const missing = [...postingsOf.keys()].map(itemCode).filter((c) => !folders.has(c))
  let created: string[] = []
  if (missing.length) {
    const byCode = new Map([...infoOf.values()].map((it) => [itemCode(it.my_number), it]))
    const batch = sortCodes(missing).slice(0, ENSURE_PER_RUN).map((c) => {
      const it = byCode.get(c)
      const text = `${it?.source_link ?? ''}\n\nKode: ${c}\nKategori: ${it?.kategori ?? ''}\n`
      return { name: c, text }
    })
    const r = await bridge(s, { action: 'product_ensure', folders: batch })
    if (r.ok) created = (r.created ?? []) as string[]
  }

  // ---- Terapkan foto ----
  const replaced: string[] = []
  const errors: string[] = []
  const pending: string[] = []
  let unchanged = 0
  let empty = 0

  const products = new Set<number>([...postingsOf.keys(), ...imagesOf.keys()])
  await pool([...products], CONCURRENCY, async (n) => {
    const code = itemCode(n)
    const files = (folders.get(code)?.files ?? []).filter(isImage)
    const rows = imagesOf.get(n) ?? []
    const using = postingsOf.get(n) ?? new Set<string>()
    // Foto bertanda di postingan yang tidak lagi memakai produk ini -> buang (tanpa perlu Drive).
    const orphan = rows.filter((r) => !using.has(r.posting_id))
    // Folder kosong/terhapus tapi app masih punya foto dari Drive -> foto Drive itu dibuang.
    const driveRows = rows.filter((r) => r.drive_file_id)
    if (!files.length && !orphan.length && !driveRows.length) {
      empty++
      return
    }
    if (Date.now() > deadline) {
      pending.push(code)
      return
    }
    try {
      let changed = false
      const fileIds = new Set(files.map((f) => f.id))
      for (const f of files) {
        const need = [...using].filter((p) => !rows.some((r) => r.posting_id === p && r.drive_file_id === f.id))
        if (!need.length) continue
        const got = await bridge(s, { action: 'file_get', id: f.id })
        if (!got.ok) throw new Error(`ambil ${f.name}: ${got.error ?? 'gagal'}`)
        const mime = String(got.mime ?? f.mime ?? 'image/jpeg')
        const ext = IMAGE_EXT[mime] ?? 'jpg'
        const bytes = decodeBase64(String(got.data ?? ''))
        for (const p of need) {
          const path = `${s.user_id}/${p}/drive-${f.id}.${ext}`
          const up = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: true })
          if (up.error) throw new Error(`upload: ${up.error.message}`)
          const ins = await sb.from('images').insert({
            posting_id: p,
            user_id: s.user_id,
            path,
            caption: `${code} (foto produk Drive)`,
            item_number: n,
            drive_file_id: f.id,
          })
          // 23505 = sudah dimasukkan run lain yang berjalan bersamaan (indeks unik posting+file).
          if (ins.error && ins.error.code !== '23505') throw new Error(`simpan: ${ins.error.message}`)
        }
        changed = true
      }
      // Folder berisi foto: buang foto lama (non-Drive) + foto Drive yang filenya sudah dihapus.
      // Folder kosong: buang foto Drive saja; foto non-Drive (mis. Alesha) tetap, karena folder
      // yang belum pernah diisi tidak boleh mengubah apa pun.
      const stale = files.length
        ? rows.filter((r) => !r.drive_file_id || !fileIds.has(r.drive_file_id))
        : driveRows
      const drop = [...new Map([...stale, ...orphan].map((r) => [r.id, r])).values()]
      if (drop.length) {
        await sb.storage.from(BUCKET).remove(drop.map((r) => r.path))
        const del = await sb.from('images').delete().in('id', drop.map((r) => r.id))
        if (del.error) throw new Error(`hapus foto lama: ${del.error.message}`)
        changed = true
      }
      if (changed) replaced.push(code)
      else unchanged++
    } catch (e) {
      errors.push(`${code}: ${e instanceof Error ? e.message : String(e)}`)
    }
  })

  return {
    user: s.user_id,
    products: products.size,
    replaced: sortCodes(replaced),
    unchanged,
    empty,
    created: sortCodes(created),
    missing_folders: Math.max(0, missing.length - created.length),
    pending: sortCodes(pending),
    errors,
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const deadline = Date.now() + TIME_BUDGET_MS
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const COLS = 'user_id,drive_bridge_url,drive_bridge_token'

  if (typeof body.token === 'string' && body.token) {
    let ok = Boolean(CRON_TOKEN) && body.token === CRON_TOKEN
    if (!ok) {
      const { data: sec } = await sb.from('app_secrets').select('value').eq('name', 'buffer_cron_token').maybeSingle()
      ok = !!sec?.value && sec.value === body.token
    }
    if (!ok) return json({ error: 'unauthorized' }, 401)
    const { data, error } = await sb.from('settings').select(COLS).not('drive_bridge_url', 'is', null)
    if (error) return json({ error: error.message }, 500)
    const out = []
    for (const s of (data ?? []) as Settings[])
      out.push(await syncUser(sb, s, deadline).catch((e) => ({ user: s.user_id, error: String(e) })))
    return json({ ok: true, out })
  }

  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: u } = await sb.auth.getUser(jwt)
  if (!u?.user) return json({ error: 'Tidak diizinkan' }, 401)
  const { data: s, error } = await sb.from('settings').select(COLS).eq('user_id', u.user.id).single()
  if (error || !s) return json({ error: 'Pengaturan tidak ditemukan' }, 404)
  try {
    return json({ ok: true, ...(await syncUser(sb, s as Settings, deadline)) })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
