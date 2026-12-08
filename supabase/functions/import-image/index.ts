import { createClient } from 'npm:@supabase/supabase-js@2'
import { decodeBase64 } from 'jsr:@std/encoding@1/base64'

// Impor gambar ke postingan (storage 'screenshots' + tabel images).
// Sumber: urls[] (URL publik) dan/atau images[] ({data base64, mime}).
// {check:true} hanya memeriksa token. {remove_paths:[...]} menghapus gambar
// postingan itu (storage + baris images), hanya path di folder postingan tsb.
// Dipanggil operator (Claude) lewat pg_net dan oleh /api/carousel. Dilindungi token.
//
// Deploy: Edge Function "import-image", verify_jwt = false.
// Token TIDAK ditulis di sini (repo publik): set secret IMPORT_TOKEN di
// Supabase (Edge Functions > Secrets). Versi yang jalan di proyek lama
// menaruh token langsung di kode; isinya sama persis selain baris TOKEN ini.
const TOKEN = Deno.env.get('IMPORT_TOKEN') ?? ''

const extOf = (mime: string) => (mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg')
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 })
  const body = await req.json().catch(() => ({}))
  if (!TOKEN || body.token !== TOKEN) return new Response('unauthorized', { status: 401 })
  if (body.check === true) return json({ ok: true })
  const { posting_id } = body
  const urls: unknown[] = Array.isArray(body.urls) ? body.urls : []
  const images: { data?: string; mime?: string }[] = Array.isArray(body.images) ? body.images : []
  const removePaths: unknown[] = Array.isArray(body.remove_paths) ? body.remove_paths : []
  const prefix = typeof body.prefix === 'string' ? body.prefix.replace(/[^a-z0-9-]/gi, '').slice(0, 20) : ''
  if (!posting_id || (!urls.length && !images.length && !removePaths.length)) return new Response('bad request', { status: 400 })

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: post, error: pe } = await sb.from('postings').select('id,user_id').eq('id', posting_id).single()
  if (pe || !post) return new Response('posting not found', { status: 404 })

  if (removePaths.length) {
    const dir = `${post.user_id}/${post.id}/`
    const paths = removePaths.filter((p): p is string => typeof p === 'string' && p.startsWith(dir) && !p.includes('..')).slice(0, 20)
    const { error: se } = await sb.storage.from('screenshots').remove(paths)
    const { data: del, error: de } = await sb.from('images').delete().in('path', paths).eq('posting_id', post.id).select('id')
    return json({ removed: paths, storage_error: se?.message ?? null, rows_deleted: del?.length ?? 0, db_error: de?.message ?? null })
  }

  async function save(bytes: Uint8Array, mime: string) {
    const path = `${post!.user_id}/${post!.id}/${prefix}${crypto.randomUUID()}.${extOf(mime)}`
    const { error: ue } = await sb.storage.from('screenshots').upload(path, bytes, { contentType: mime, upsert: false })
    if (ue) throw ue
    const { data: row, error: ie } = await sb.from('images').insert({ posting_id: post!.id, user_id: post!.user_id, path }).select().single()
    if (ie) throw ie
    return { id: row.id, path }
  }

  const results: unknown[] = []
  for (const url of urls.slice(0, 10)) {
    try {
      if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error('url must be https')
      const r = await fetch(url)
      if (!r.ok) throw new Error(`fetch ${r.status}`)
      const type = (r.headers.get('content-type') || '').split(';')[0]
      const mime = type.startsWith('image/') ? type : (url.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg')
      results.push({ url, ok: true, ...(await save(new Uint8Array(await r.arrayBuffer()), mime)) })
    } catch (e) {
      results.push({ url, ok: false, error: String((e as Error)?.message ?? e) })
    }
  }
  for (const [i, img] of images.slice(0, 10).entries()) {
    try {
      if (typeof img?.data !== 'string') throw new Error('data missing')
      const mime = typeof img.mime === 'string' && img.mime.startsWith('image/') ? img.mime : 'image/jpeg'
      results.push({ image: i, ok: true, ...(await save(decodeBase64(img.data), mime)) })
    } catch (e) {
      results.push({ image: i, ok: false, error: String((e as Error)?.message ?? e) })
    }
  }
  return json({ results })
})
