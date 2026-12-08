// Renderer carousel @ziyafits di server — meniru persis drawSlide() di
// src/pages/CollagePage.tsx (tombol "Carousel otomatis"), supaya hasil dari
// otomasi dan dari app konsisten: 900x1200 (3:4), hook serif Cinzel 400 di tengah,
// daftar nama collshp (mis. "B 105 ATASAN") Outfit 300 rata kiri, watermark -ziyafits- Cinzel.
// Judul sampul: Cinzel lebih tebal (HOOK_WEIGHT), putih polos tanpa bayangan/glow.
// Font dibundel di api/_fonts (lisensi OFL, dari github.com/google/fonts).
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
let fontsReady = false
function ensureFonts() {
  if (fontsReady) return
  GlobalFonts.registerFromPath(join(here, '_fonts', 'Outfit.ttf'), 'Outfit')
  GlobalFonts.registerFromPath(join(here, '_fonts', 'Cinzel.ttf'), 'Cinzel')
  fontsReady = true
}

// Ukuran asli foto TikTok 3:4. Tata letak relatif sama dengan app (900x1200),
// ukuran teks diskalakan dengan S supaya proporsinya identik.
export const W = 1080
export const H = 1440
const S = W / 900
const TEXT_FONT = '"Outfit", sans-serif'
const TEXT_WEIGHT = 300
const SERIF_FONT = '"Cinzel", serif'
const SERIF_WEIGHT = 400
const HOOK_WEIGHT = 600
export const WATERMARK = '-ziyafits-'

function labelFont(l) {
  const size = l.size * S
  if (l.font === 'serif') return `${l.weight ?? SERIF_WEIGHT} ${size}px ${SERIF_FONT}`
  return `${TEXT_WEIGHT} ${size}px ${TEXT_FONT}`
}

/** Label sama seperti autoCarousel() di app. */
export function carouselLabels({ hook, lines }) {
  const watermark = { text: WATERMARK, x: 0.5, y: 0.955, size: 22, color: 'white', align: 'center', font: 'serif' }
  const h = (hook ?? '').trim()
  const cover = [
    // Tanpa watermark: user menambahkan -ziyafits- sendiri di TikTok (khusus sampul).
    ...(h ? [{ text: h.replace(/\s*\|\s*/g, '\n'), x: 0.5, y: 0.56, size: 64, color: 'white', align: 'center', font: 'serif', weight: HOOK_WEIGHT, plain: true }] : []),
  ]
  const catalog = [
    ...lines.map((text, i) => ({ text, x: 0.08, y: 0.16 + i * 0.09, size: 34, color: 'white' })),
    watermark,
  ]
  return [cover, catalog]
}

function drawImageCoverBlur(ctx, img) {
  const iw = img.width
  const ih = img.height
  // Background blur (sama dengan bg 'blur' di app).
  const cover = Math.max(W / iw, H / ih) * 1.08
  ctx.save()
  ctx.filter = `blur(${Math.max(4, W * 0.022)}px)`
  ctx.drawImage(img, (W - iw * cover) / 2, (H - ih * cover) / 2, iw * cover, ih * cover)
  ctx.restore()
  const s = Math.max(W / iw, H / ih)
  ctx.drawImage(img, (W - iw * s) / 2, (H - ih * s) / 2, iw * s, ih * s)
}

function drawLabel(ctx, l) {
  const px = l.x * W
  const py = l.y * H
  ctx.font = labelFont(l)
  ctx.textAlign = l.align === 'center' ? 'center' : 'left'
  ctx.textBaseline = 'middle'
  const lines = l.text.split('\n')
  const size = l.size * S
  const lineH = size * 1.2
  const fill = l.color === 'white' ? '#ffffff' : '#111111'
  if (l.plain) {
    // Tanpa bayangan/glow: teks putih polos.
    ctx.fillStyle = fill
    lines.forEach((ln, i) => ctx.fillText(ln, px, py + i * lineH))
    return
  }
  ctx.save()
  ctx.shadowColor = l.color === 'white' ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.85)'
  ctx.shadowBlur = Math.max(2, size * 0.12)
  ctx.fillStyle = fill
  lines.forEach((ln, i) => ctx.fillText(ln, px, py + i * lineH))
  lines.forEach((ln, i) => ctx.fillText(ln, px, py + i * lineH))
  ctx.restore()
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.5)'
  ctx.shadowBlur = Math.max(2, size * 0.06)
  ctx.shadowOffsetX = Math.max(1.5, size * 0.08)
  ctx.shadowOffsetY = Math.max(1.5, size * 0.08)
  ctx.fillStyle = fill
  lines.forEach((ln, i) => ctx.fillText(ln, px, py + i * lineH))
  ctx.restore()
  ctx.fillStyle = fill
  lines.forEach((ln, i) => ctx.fillText(ln, px, py + i * lineH))
}

/** Render 2 slide (sampul + katalog) 1080x1440 -> array Buffer JPEG kualitas tinggi. */
export async function renderCarousel({ image, hook, lines }) {
  ensureFonts()
  const img = await loadImage(image)
  const out = []
  for (const labels of carouselLabels({ hook, lines })) {
    const canvas = createCanvas(W, H)
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, W, H)
    drawImageCoverBlur(ctx, img)
    for (const l of labels) drawLabel(ctx, l)
    out.push(await canvas.encode('jpeg', 97))
  }
  return out
}

/** Cek cepat: font terdaftar & render berhasil (untuk GET /api/carousel?selftest=1). */
export async function selfTest() {
  ensureFonts()
  const c = createCanvas(W, H)
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#888'
  ctx.fillRect(0, 0, W, H)
  for (const l of carouselLabels({ hook: 'Test | hook', lines: ['Atasan __ B 101'] })[0]) drawLabel(ctx, l)
  const buf = await c.encode('jpeg', 80)
  return { outfit: GlobalFonts.has('Outfit'), cinzel: GlobalFonts.has('Cinzel'), bytes: buf.length }
}
