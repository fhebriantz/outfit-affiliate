// Serverless function (Vercel): render carousel @ziyafits (sampul hook + slide
// nomor katalog, 3:4) di server dengan font & tata letak yang sama dengan app.
// Input : { image_url, hook, lines: ["Atasan __ B 101", ...] }
// Output: { slides: [{ data(base64), mime }, ...] }
// Akses: akun yang login di app (token Supabase) ATAU header x-carousel-token
// = env CAROUSEL_TOKEN (dipakai otomasi).
import { renderCarousel } from './_carousel-core.js'

export const config = { maxDuration: 60 }

async function authorized(req) {
  const tok = process.env.CAROUSEL_TOKEN
  if (tok && req.headers?.['x-carousel-token'] === tok) return true
  const url = process.env.VITE_SUPABASE_URL
  const anon = process.env.VITE_SUPABASE_ANON_KEY
  const auth = req.headers?.authorization || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return false
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } })
  return r.ok
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Pakai POST' })
  if (!(await authorized(req))) return res.status(401).json({ error: 'Tidak diizinkan' })
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}
  const { image_url, hook, lines } = body
  if (typeof image_url !== 'string' || !image_url.startsWith('https://'))
    return res.status(400).json({ error: 'image_url wajib (https)' })
  if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string'))
    return res.status(400).json({ error: 'lines wajib (array teks)' })
  try {
    const r = await fetch(image_url)
    if (!r.ok) throw new Error(`gagal ambil gambar (HTTP ${r.status})`)
    const image = Buffer.from(await r.arrayBuffer())
    const slides = await renderCarousel({ image, hook: typeof hook === 'string' ? hook : '', lines: lines.slice(0, 10) })
    return res.status(200).json({ slides: slides.map((b) => ({ data: b.toString('base64'), mime: 'image/jpeg' })) })
  } catch (e) {
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
