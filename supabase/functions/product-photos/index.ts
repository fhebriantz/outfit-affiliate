import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { decodeBase64 } from 'jsr:@std/encoding@1/base64'

// Sinkron foto produk dari Google Drive ke postingan.
//
// Alur:
//   1. Tiap produk punya folder Drive Generate/<kode item> (mis. "Generate/B 130").
//      Foto polos produk cukup ditaruh di folder itu (dari HP/PC).
//   2. Fungsi ini (cron tiap jam, atau tombol di Pengaturan) membaca folder tiap produk
//      yang fotonya ditandai di tabel images (images.item_number = my_number produk).
//   3. Kalau folder berisi foto: semua postingan yang memakai produk itu mendapat foto
//      dari Drive (1 baris images per file, file Storage per postingan), lalu foto lama
//      produk itu (mis. foto model Alesha, drive_file_id null) dihapus.
//      Folder yang belum berisi foto dilewati, jadi foto lama tetap ada.
//   4. File yang dihapus dari folder Drive ikut dihapus dari postingan (selama folder
//      masih berisi minimal 1 foto).
//
// Body (POST JSON):
//   { token, action: "sync" }        -> cron: semua user (token = IMPORT_TOKEN / app_secrets.buffer_cron_token)
//   { action: "sync" } + JWT user    -> milik user ini
//
// Deploy: Edge Function "product-photos", verify_jwt = false (JWT dicek di sini).
// Butuh jembatan Drive (settings.drive_bridge_url/token) versi yang punya action
// post_files & file_get.

const CRON_TOKEN = Deno.env.get('IMPORT_TOKEN') ?? ''
const BUCKET = 'screenshots'
const TIME_BUDGET_MS = 110_000 // berhenti sebelum batas waktu Edge Function; sisanya lanjut di run berikutnya
const CONCURRENCY = 6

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

async function syncUser(sb: SupabaseClient, s: Settings, deadline: number) {
  if (!s.drive_bridge_url || !s.drive_bridge_token) return { user: s.user_id, skipped: 'jembatan Drive belum diisi' }

  const { data, error } = await sb
    .from('images')
    .select('id,posting_id,path,item_number,drive_file_id')
    .eq('user_id', s.user_id)
    .not('item_number', 'is', null)
  if (error) throw error
  const byProduct = new Map<number, ImageRow[]>()
  for (const r of (data ?? []) as ImageRow[]) {
    const list = byProduct.get(r.item_number) ?? []
    list.push(r)
    byProduct.set(r.item_number, list)
  }

  const replaced: string[] = []
  const unchanged: string[] = []
  const empty: string[] = []
  const errors: string[] = []
  const pending: string[] = []

  await pool([...byProduct.keys()], CONCURRENCY, async (n) => {
    const code = itemCode(n)
    if (Date.now() > deadline) {
      pending.push(code)
      return
    }
    try {
      const list = await bridge(s, { action: 'post_files', label: code })
      if (!list.ok) {
        empty.push(code) // folder belum ada
        return
      }
      const files = ((list.files ?? []) as DriveFile[]).filter(isImage)
      if (!files.length) {
        empty.push(code)
        return
      }
      const rows = byProduct.get(n)!
      const postings = [...new Set(rows.map((r) => r.posting_id))]
      const fileIds = new Set(files.map((f) => f.id))
      let changed = false

      // Tambah foto Drive yang belum ada di tiap postingan.
      for (const f of files) {
        const missing = postings.filter((p) => !rows.some((r) => r.posting_id === p && r.drive_file_id === f.id))
        if (!missing.length) continue
        const got = await bridge(s, { action: 'file_get', id: f.id })
        if (!got.ok) throw new Error(`ambil ${f.name}: ${got.error ?? 'gagal'}`)
        const mime = String(got.mime ?? f.mime ?? 'image/jpeg')
        const ext = IMAGE_EXT[mime] ?? 'jpg'
        const bytes = decodeBase64(String(got.data ?? ''))
        for (const p of missing) {
          const path = `${s.user_id}/${p}/drive-${f.id}.${ext}`
          const up = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: true })
          if (up.error) throw new Error(`upload ${code}: ${up.error.message}`)
          const ins = await sb.from('images').insert({
            posting_id: p,
            user_id: s.user_id,
            path,
            caption: `${code} (foto produk Drive)`,
            item_number: n,
            drive_file_id: f.id,
          })
          // 23505 = sudah dimasukkan run lain yang berjalan bersamaan (indeks unik posting+file).
          if (ins.error && ins.error.code !== '23505') throw new Error(`simpan ${code}: ${ins.error.message}`)
        }
        changed = true
      }

      // Hapus foto lama produk ini (non-Drive, atau file yang sudah dihapus dari folder).
      const stale = rows.filter((r) => !r.drive_file_id || !fileIds.has(r.drive_file_id))
      if (stale.length) {
        await sb.storage.from(BUCKET).remove(stale.map((r) => r.path))
        const del = await sb.from('images').delete().in('id', stale.map((r) => r.id))
        if (del.error) throw new Error(`hapus foto lama ${code}: ${del.error.message}`)
        changed = true
      }
      ;(changed ? replaced : unchanged).push(code)
    } catch (e) {
      errors.push(`${code}: ${e instanceof Error ? e.message : String(e)}`)
    }
  })

  const sortCodes = (a: string[]) => a.sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))
  return {
    user: s.user_id,
    products: byProduct.size,
    replaced: sortCodes(replaced),
    unchanged: unchanged.length,
    empty: empty.length,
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
