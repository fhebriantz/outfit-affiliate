// Renderer carousel @ziyafits di server — meniru persis drawSlide() di
// src/pages/CollagePage.tsx (tombol "Carousel otomatis"), supaya hasil dari
// otomasi dan dari app konsisten: 900x1200 (3:4), hook serif Cinzel 400 di tengah,
// daftar nama collshp (mis. "B 105 ATASAN") Outfit 300 rata kiri, watermark -ziyafits- Cinzel.
// Judul sampul: Cinzel lebih tebal (HOOK_WEIGHT), putih polos tanpa bayangan/glow.
// Tata letak & gambar label ada di ./_carousel-layout.js (dipakai juga oleh browser).
// Font dibundel di api/_fonts (lisensi OFL, dari github.com/google/fonts).
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { W, H, carouselLabels, drawImageCoverBlur, drawLabel } from './_carousel-layout.js'
export { W, H, WATERMARK, carouselLabels } from './_carousel-layout.js'

const here = dirname(fileURLToPath(import.meta.url))
let fontsReady = false
function ensureFonts() {
  if (fontsReady) return
  GlobalFonts.registerFromPath(join(here, '_fonts', 'Outfit.ttf'), 'Outfit')
  GlobalFonts.registerFromPath(join(here, '_fonts', 'Cinzel.ttf'), 'Cinzel')
  fontsReady = true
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
