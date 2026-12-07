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
const DEFAULT_TEXT_MODEL = 'gemini-2.5-flash'
const MAX_PRODUCTS = 6

// Langkah 1: model teks melihat foto produk & menulis deskripsi detail tiap produk
// (warna, bahan, potongan, detail). Langkah 2: deskripsi itu dipakai di prompt try-on,
// sama seperti cara prompt Canva dibuat (produk dideskripsikan satu per satu).
const DESCRIBE_PROMPT = (cats) => `You are a fashion product cataloguer.
Each image after this text is a product photo/screenshot from an online shop (image 1 = first product photo, etc.).
${cats.length ? `The outfit categories are: ${cats.join(', ')}.` : ''}
For EACH image write one line: "Product N: <category in English> - <very specific visual description>".
Describe exact color names/shades, fabric & texture, cut/fit, length, neckline, sleeves, closures, pattern, hardware, and any visible details.
Ignore prices, text overlays, models' faces, backgrounds and UI elements. If one image shows several products, describe only the main one.
Output only the lines.`

function tryonPrompt(descriptions, note) {
  return `Photorealistic virtual try-on edit for a fashion affiliate post.

Image 1 is the reference photo of the model "Ziya": a young Indonesian woman in hijab and black sunglasses taking a mirror selfie with her phone.
The following images are the products she must wear:
${descriptions}

Instructions:
- Edit image 1 so Ziya wears exactly these products. Each product must match its photo faithfully: same color, shade, pattern, fabric texture, cut, length and details. Do not redesign or simplify them.
- Replace only the matching items (a top replaces her top, pants/skirt replace her bottom, a hijab replaces her hijab, a bag is held or carried naturally, shoes replace her shoes). Keep every other item from image 1.
- Keep EXACTLY the same person, face, skin tone, body proportions (160 cm, 55 kg), sunglasses, pose, hand holding the phone, mirror selfie framing, room, background, lighting and camera angle as image 1.
- Natural fabric drape and realistic fit for her body, realistic shadows and wrinkles.
- Vertical 3:4 smartphone photo, sharp, no text, no watermark, no extra people.${note ? `\n- Extra: ${note}` : ''}`
}

async function gemini(key, model, body) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    },
  )
  const json = await r.json().catch(() => ({}))
  if (!r.ok) {
    const err = new Error(`Gemini (${model}): ${json?.error?.message || `HTTP ${r.status}`}`)
    err.status = r.status === 429 ? 429 : 502
    throw err
  }
  return json
}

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

  const cats = Array.isArray(body.categories)
    ? body.categories.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim().slice(0, 40)).slice(0, 10)
    : []
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 500) : ''
  const productParts = products.map((p) => ({ inline_data: { mime_type: p.mime, data: p.data } }))
  const model = process.env.GEMINI_IMAGE_MODEL || DEFAULT_MODEL
  const textModel = process.env.GEMINI_TEXT_MODEL || DEFAULT_TEXT_MODEL

  let json, prompt
  try {
    // Langkah 1: deskripsi produk otomatis.
    let descriptions = ''
    try {
      const d = await gemini(key, textModel, {
        contents: [{ parts: [{ text: DESCRIBE_PROMPT(cats) }, ...productParts] }],
      })
      descriptions = (d?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim()
    } catch {
      descriptions = ''
    }
    if (!descriptions) {
      descriptions = products
        .map((_, i) => `Product ${i + 1}: ${cats[i] || 'clothing item'} - exactly as shown in image ${i + 2}`)
        .join('\n')
    }
    // Nomor gambar: image 1 = Ziya, produk N = image N+1.
    descriptions = descriptions.replace(/Product (\d+):/g, (_, n) => `Image ${Number(n) + 1} (product ${n}):`)
    prompt = tryonPrompt(descriptions, cleanNote)

    // Langkah 2: try-on.
    json = await gemini(key, model, {
      contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: base.mime, data: base.data } }, ...productParts] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: '3:4' },
      },
    })
  } catch (e) {
    return res.status(e?.status || 502).json({ error: e?.message || String(e) })
  }

  const outParts = json?.candidates?.[0]?.content?.parts || []
  const img = outParts.find((p) => (p.inlineData || p.inline_data) && !p.thought)
  const data = img?.inlineData || img?.inline_data
  if (!data?.data) {
    const text = outParts.map((p) => p.text).filter(Boolean).join(' ').slice(0, 300)
    const reason = json?.candidates?.[0]?.finishReason || json?.promptFeedback?.blockReason || ''
    return res.status(422).json({ error: `Gemini tidak mengembalikan gambar ${reason} ${text}`.trim() })
  }

  return res.status(200).json({ image: data.data, mime: data.mimeType || data.mime_type || 'image/png', model, prompt })
}
