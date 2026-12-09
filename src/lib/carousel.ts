// Render carousel @ziyafits (sampul + katalog 1080x1440) LANGSUNG di browser,
// memakai tata letak yang sama persis dengan server (/api/carousel), jadi
// hasilnya identik tanpa perlu upload foto ke mana pun.
import { H, W, carouselLabels, drawImageCoverBlur, drawLabel } from '../../api/_carousel-layout.js'
import cinzelUrl from '../../api/_fonts/Cinzel.ttf?url'
import outfitUrl from '../../api/_fonts/Outfit.ttf?url'

let fontsPromise: Promise<void> | null = null

/** Muat font Cinzel & Outfit (file yang sama dengan server) sekali saja. */
function ensureFonts(): Promise<void> {
  if (!fontsPromise) {
    fontsPromise = (async () => {
      const faces = [
        new FontFace('Cinzel', `url(${cinzelUrl})`, { weight: '400 900' }),
        new FontFace('Outfit', `url(${outfitUrl})`, { weight: '100 900' }),
      ]
      const loaded = await Promise.all(faces.map((f) => f.load()))
      for (const f of loaded) document.fonts.add(f)
    })().catch((e) => {
      fontsPromise = null
      throw e
    })
  }
  return fontsPromise
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Gambar tidak bisa dibaca'))
    }
    img.src = url
  })
}

/** Render 2 slide (sampul + katalog) -> Blob JPEG kualitas tinggi. */
export async function renderCarouselInBrowser(
  image: Blob,
  hook: string,
  lines: string[],
  account?: string,
): Promise<Blob[]> {
  await ensureFonts()
  const img = await loadImage(image)
  const out: Blob[] = []
  for (const labels of carouselLabels({ hook, lines: lines.slice(0, 10), account })) {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas tidak didukung browser ini')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, W, H)
    drawImageCoverBlur(ctx, img)
    for (const l of labels) drawLabel(ctx, l)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.97))
    if (!blob) throw new Error('Gagal membuat gambar')
    out.push(blob)
  }
  URL.revokeObjectURL(img.src)
  return out
}

/**
 * Carousel "1 produk, banyak gaya" dari foto yang SUDAH ada (tanpa generate baru):
 * slide 1 = sampul (foto look pertama + hook), lalu 1 slide katalog per look
 * (foto look itu + daftar kodenya). Tata letak sama dengan carousel biasa.
 */
export async function renderLooksCarousel(
  images: Blob[],
  hook: string,
  linesPerLook: string[][],
): Promise<Blob[]> {
  if (images.length === 0) throw new Error('Belum ada foto look')
  await ensureFonts()
  const imgs = await Promise.all(images.map(loadImage))
  const slides: { img: HTMLImageElement; labels: ReturnType<typeof carouselLabels>[number] }[] = []
  slides.push({ img: imgs[0], labels: carouselLabels({ hook, lines: [] })[0] })
  imgs.forEach((img, i) => {
    slides.push({ img, labels: carouselLabels({ hook: '', lines: (linesPerLook[i] ?? []).slice(0, 10) })[1] })
  })
  const out: Blob[] = []
  for (const s of slides) {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas tidak didukung browser ini')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, W, H)
    drawImageCoverBlur(ctx, s.img)
    for (const l of s.labels) drawLabel(ctx, l)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.97))
    if (!blob) throw new Error('Gagal membuat gambar')
    out.push(blob)
  }
  imgs.forEach((img) => URL.revokeObjectURL(img.src))
  return out
}
