// Tata letak carousel @ziyafits (sampul + katalog) yang DIPAKAI BERSAMA oleh
// server (api/_carousel-core.js, @napi-rs/canvas) dan browser (wizard tambah
// postingan, src/lib/carousel.ts). Hanya memakai API Canvas 2D standar, tanpa
// import, supaya hasil di server dan di app identik.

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

export function labelFont(l) {
  const size = l.size * S
  if (l.font === 'serif') return `${l.weight ?? SERIF_WEIGHT} ${size}px ${SERIF_FONT}`
  return `${TEXT_WEIGHT} ${size}px ${TEXT_FONT}`
}

/** Label sama seperti autoCarousel() di app. */
export function carouselLabels({ hook, lines, account }) {
  const mark = account ? `-${account}-` : WATERMARK
  const watermark = { text: mark, x: 0.5, y: 0.955, size: 22, color: 'white', align: 'center', font: 'serif' }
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

export function drawImageCoverBlur(ctx, img) {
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

export function drawLabel(ctx, l) {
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
