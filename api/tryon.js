// Serverless function (Vercel): try-on AI "Ziya" pakai Gemini (Nano Banana).
// Input : gambar dasar Ziya + 1..6 foto produk (base64, sudah dikompres di browser).
// Output: 1 gambar hasil (base64). Browser yang menyimpan hasilnya ke postingan.
//
// Keamanan: hanya untuk akun yang sudah login di app (token Supabase dicek),
// supaya kuota/biaya GEMINI_API_KEY tidak bisa dipakai orang lain.
// Env yang dipakai: GEMINI_API_KEY, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY,
// GEMINI_IMAGE_MODEL (opsional, default di bawah).

export const config = { maxDuration: 120 }

const DEFAULT_MODEL = 'gemini-3.1-flash-image'
const MAX_PRODUCTS = 6

const BASE_PROMPT = `Virtual try-on for a fashion affiliate post.
Image 1 is the model "Ziya". The other images are product photos from an online shop.
Edit image 1 so Ziya wears the products shown in the product photos.
Keep EXACTLY the same person, face, skin tone, body shape, hijab style (unless a hijab product is given), sunglasses, pose, hand holding the phone, mirror selfie framing, room, background, lighting and camera angle as image 1.
Reproduce each product faithfully: same color, pattern, fabric texture, cut, length, buttons, details and logos. Do not invent extra garments.
Only replace the clothing items that appear in the product photos; keep every other item from image 1.
Photorealistic smartphone photo, natural lighting, sharp details, no text, no watermark.`

async function verifyUser(req) {
  const url = process.env.VITE_SUPABASE_URL
  const anon = process.env.VITE_SUPABASE_ANON_KEY
  const auth = req.headers?.authorization || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return null
  const r = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, Authorization: auth },
  })
  if (!r.ok) return null
  const user = await r.json()
  return user?.id ? user : null
}

function isImg(x) {
  return (
    x &&
    typeof x.data === 'string' &&
    x.data.length > 100 &&
    typeof x.mime === 'string' &&
    x.mime.startsWith('image/')
  )
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Pakai POST' })

  const key = process.env.GEMINI_API_KEY
  if (!key) return res.status(500).json({ error: 'GEMINI_API_KEY belum diisi di Vercel' })

  const user = await verifyUser(req)
  if (!user) return res.status(401).json({ error: 'Harus login dulu' })

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}
  const { base, products, note } = body
  if (!isImg(base)) return res.status(400).json({ error: 'Gambar dasar tidak valid' })
  if (!Array.isArray(products) || products.length === 0 || !products.every(isImg))
    return res.status(400).json({ error: 'Foto produk belum ada / tidak valid' })
  if (products.length > MAX_PRODUCTS)
    return res.status(400).json({ error: `Maksimal ${MAX_PRODUCTS} foto produk` })

  const extra = typeof note === 'string' && note.trim() ? `\nExtra instruction: ${note.trim().slice(0, 500)}` : ''
  const parts = [
    { text: BASE_PROMPT + extra },
    { inline_data: { mime_type: base.mime, data: base.data } },
    ...products.map((p) => ({ inline_data: { mime_type: p.mime, data: p.data } })),
  ]

  const model = process.env.GEMINI_IMAGE_MODEL || DEFAULT_MODEL
  let r
  try {
    r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
            imageConfig: { aspectRatio: '3:4' },
          },
        }),
      },
    )
  } catch (e) {
    return res.status(502).json({ error: `Gagal menghubungi Gemini: ${e?.message || e}` })
  }

  const json = await r.json().catch(() => ({}))
  if (!r.ok) {
    const msg = json?.error?.message || `HTTP ${r.status}`
    return res.status(r.status === 429 ? 429 : 502).json({ error: `Gemini: ${msg}` })
  }

  const outParts = json?.candidates?.[0]?.content?.parts || []
  const img = outParts.find((p) => (p.inlineData || p.inline_data) && !p.thought)
  const data = img?.inlineData || img?.inline_data
  if (!data?.data) {
    const text = outParts.map((p) => p.text).filter(Boolean).join(' ').slice(0, 300)
    const reason = json?.candidates?.[0]?.finishReason || json?.promptFeedback?.blockReason || ''
    return res.status(422).json({ error: `Gemini tidak mengembalikan gambar ${reason} ${text}`.trim() })
  }

  return res.status(200).json({ image: data.data, mime: data.mimeType || data.mime_type || 'image/png', model })
}
