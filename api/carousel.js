// Serverless function (Vercel): render carousel @ziyafits (sampul hook + slide
// nomor katalog, 3:4) di server dengan font & tata letak yang sama dengan app.
// Input : { image_url, hook, lines: ["Atasan __ B 101", ...] }
// Output: { slides: [{ data(base64), mime }, ...] }
// Akses:
// - akun yang login di app (token Supabase) -> slide dikembalikan ke browser;
// - otomasi: body { import_token, posting_id, ... } -> token dicek oleh Edge
//   Function Supabase "import-image", lalu slide langsung disimpan ke postingan.
//   Tidak ada rahasia yang disimpan di Vercel.
// - Hasil ke Google Drive (bukan Supabase): tambah body
//   drive: { url (Apps Script web app), token, label (nomor postingan) }.
//   Foto try-on (image_url) + 2 slide disimpan ke Drive Generate/<label>/.
import { renderCarousel, selfTest } from './_carousel-core.js'

export const config = { maxDuration: 60 }

const importUrl = () => `${process.env.VITE_SUPABASE_URL}/functions/v1/import-image`

async function importCall(payload) {
  const r = await fetch(importUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const text = await r.text()
  return { ok: r.ok, status: r.status, text }
}

async function userAuthorized(req) {
  const url = process.env.VITE_SUPABASE_URL
  const anon = process.env.VITE_SUPABASE_ANON_KEY
  const auth = req.headers?.authorization || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return false
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } })
  return r.ok
}

export default async function handler(req, res) {
  if (req.method === 'GET' && req.query?.selftest) {
    try {
      return res.status(200).json(await selfTest())
    } catch (e) {
      return res.status(500).json({ error: e?.message || String(e) })
    }
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Pakai POST' })
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}
  const { image_url, hook, lines, import_token, posting_id, drive } = body
  const automation = typeof import_token === 'string' && typeof posting_id === 'string'
  if (automation) {
    const c = await importCall({ token: import_token, check: true })
    if (!c.ok) return res.status(401).json({ error: 'Token otomasi salah' })
  } else if (!(await userAuthorized(req))) {
    return res.status(401).json({ error: 'Tidak diizinkan' })
  }
  if (typeof image_url !== 'string' || !image_url.startsWith('https://'))
    return res.status(400).json({ error: 'image_url wajib (https)' })
  if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string'))
    return res.status(400).json({ error: 'lines wajib (array teks)' })
  try {
    const r = await fetch(image_url)
    if (!r.ok) throw new Error(`gagal ambil gambar (HTTP ${r.status})`)
    const image = Buffer.from(await r.arrayBuffer())
    const slides = await renderCarousel({ image, hook: typeof hook === 'string' ? hook : '', lines: lines.slice(0, 10) })
    const out = slides.map((b) => ({ data: b.toString('base64'), mime: 'image/jpeg' }))
    if (automation && drive && typeof drive.url === 'string' && drive.url.startsWith('https://script.google.com/')) {
      const files = [
        ...(drive.include_source === false ? [] : [{ name: `${drive.label}-tryon.jpg`, url: image_url }]),
        { name: `${drive.label}-1-sampul.jpg`, data: out[0].data, mime: 'image/jpeg' },
        { name: `${drive.label}-2-katalog.jpg`, data: out[1].data, mime: 'image/jpeg' },
      ]
      const r = await fetch(drive.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: drive.token, label: String(drive.label), files }),
        redirect: 'follow',
      })
      const text = await r.text()
      let json
      try {
        json = JSON.parse(text)
      } catch {
        json = { ok: false, error: text.slice(0, 300) }
      }
      return res.status(json.ok ? 200 : 502).json({ saved: !!json.ok, drive: json })
    }
    if (automation) {
      const r = await importCall({ token: import_token, posting_id, images: out, prefix: 'carousel-' })
      return res.status(r.ok ? 200 : 502).json({ saved: r.ok, import: JSON.parse(r.text || '{}') })
    }
    return res.status(200).json({ slides: out })
  } catch (e) {
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
