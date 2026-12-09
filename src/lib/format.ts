import type { Item } from './types'
import { canonicalShopeeUrl } from './shopee'

const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

/**
 * Ubah tanggal (Date atau string "YYYY-MM-DD") jadi "9 Juni 2026".
 * String "YYYY-MM-DD" diparse manual supaya tidak bergeser karena timezone.
 */
export function formatTanggalIndo(input: Date | string): string {
  let y: number, m: number, d: number
  if (typeof input === 'string') {
    const match = input.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (!match) return input
    y = Number(match[1])
    m = Number(match[2]) - 1
    d = Number(match[3])
  } else {
    y = input.getFullYear()
    m = input.getMonth()
    d = input.getDate()
  }
  const namaBulan = BULAN_ID[m] ?? ''
  return `${d} ${namaBulan} ${y}`
}

/** Pad nomor folder jadi 3 digit: 1 -> "001", 12 -> "012". */
export function padFolderLabel(n: number): string {
  return String(n).padStart(3, '0')
}

// Kode katalog item: "A 100".."A 999", lalu "B 100".."B 999", dst (900 per huruf).
const CODE_PER_LETTER = 900
const CODE_MIN = 100

/** Ubah counter integer (1, 2, …) jadi kode katalog "A 100", "A 101", …, "B 100", … */
export function formatItemCode(n: number): string {
  if (!Number.isFinite(n) || n < 1) return String(n)
  const idx = Math.floor(n) - 1
  const letter = String.fromCharCode(65 + Math.floor(idx / CODE_PER_LETTER))
  const num = CODE_MIN + (idx % CODE_PER_LETTER)
  return `${letter} ${num}`
}

/** Ubah kode katalog "A 100" balik jadi counter integer. null kalau format salah. */
export function parseItemCode(s: string | null | undefined): number | null {
  const m = (s ?? '').trim().toUpperCase().match(/^([A-Z])\s*(\d{3})$/)
  if (!m) return null
  const letter = m[1].charCodeAt(0) - 65
  const num = Number(m[2])
  if (num < CODE_MIN || num > 999) return null
  return letter * CODE_PER_LETTER + (num - CODE_MIN) + 1
}

// ---------- Kode per-postingan: "045a", "045b", ... ----------
// Huruf urutan: 0->a, 25->z, 26->aa, 27->ab, ...
export function letterSuffix(i: number): string {
  let n = Math.max(0, Math.floor(i))
  let s = ''
  for (;;) {
    s = String.fromCharCode(97 + (n % 26)) + s
    n = Math.floor(n / 26) - 1
    if (n < 0) break
  }
  return s
}

/** Apakah `code` adalah kode native untuk postingan berlabel `prefix` (mis. "045a" utk "045")? */
export function isNativeCode(code: string | null | undefined, prefix: string): boolean {
  const c = (code ?? '').trim().toLowerCase()
  const p = (prefix ?? '').trim().toLowerCase()
  if (!p || !c.startsWith(p)) return false
  const rest = c.slice(p.length)
  return rest.length > 0 && /^[a-z]+$/.test(rest)
}

/**
 * Kode berikutnya untuk produk BARU di sebuah postingan: {label}{huruf}.
 * Huruf = jumlah item native (kode berawalan label) yang sudah ada di postingan itu.
 * Produk reuse (kode berawalan label postingan lain) tidak ikut menambah huruf.
 */
export function nextItemCode(
  postingLabel: string | null | undefined,
  existingItems: { ref_code: string | null }[],
): string {
  const prefix = (postingLabel ?? '').trim()
  const nativeCount = existingItems.filter((it) => isNativeCode(it.ref_code, prefix)).length
  return prefix + letterSuffix(nativeCount)
}

/** Kode katalog yang ditampilkan untuk sebuah item. Fallback ke kode lama (A 100) bila belum ada. */
export function itemCode(item: { ref_code: string | null; my_number: number }): string {
  const c = (item.ref_code ?? '').trim()
  return c || formatItemCode(item.my_number)
}

/** Tanggal hari ini dalam format "YYYY-MM-DD" (zona waktu lokal). */
export function todayISO(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Pecah teks multi-link jadi array link bersih.
 * Pemisah: baris baru, spasi, tab, atau koma (sesuai aplikasi affiliate Shopee).
 */
export function parseBulkLinks(text: string): string[] {
  if (!text) return []
  return text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/**
 * Gabungkan link sumber jadi teks per-baris untuk di-paste ke aplikasi affiliate.
 * - Link Shopee dibersihkan jadi bentuk seragam (tanpa query): /product/{shop}/{item}.
 * - opts.onlyPending (default true): hanya item yang BELUM punya link affiliate,
 *   supaya produk yang di-reuse (sudah ada link affiliate) tidak ikut di-paste lagi.
 */
export function buildSourceBulk(items: Item[], opts: { onlyPending?: boolean } = {}): string {
  const onlyPending = opts.onlyPending ?? true
  return items
    .slice()
    .sort((a, b) => a.urutan - b.urutan)
    .filter((it) => (onlyPending ? !(it.affiliate_link ?? '').trim() : true))
    .map((it) => canonicalShopeeUrl(it.source_link) ?? (it.source_link ?? '').trim())
    .filter((s) => s.length > 0)
    .join('\n')
}

/** Blok info cara order yang dipasang sebelum hashtag. */
export const ORDER_INFO = `Cara order:
1. Klik link di bio
2. Cari nama persis seperti di atas (contoh: {contoh})
3. Klik produknya, langsung checkout di Shopee`

/** Nama produk persis seperti di collshp, mis. "B 105 ATASAN". */
export function collshpName(it: Item): string {
  const kat = ((it.kategori ?? 'item').trim() || 'item').toUpperCase()
  return `${itemCode(it).toUpperCase()} ${kat}`
}

function orderInfo(contoh: string | undefined): string {
  return ORDER_INFO.replace('{contoh}', contoh || 'B 105 ATASAN')
}

/**
 * Susun caption TikTok sesuai template:
 *   {title}                 <- baris pembuka (opsional, dari field Title)
 *   Detail outfit :
 *   -blouse : no 1
 *   -rok : no 2
 *   ...
 *   Cara order
 *   1. ... 2. ... 3. ...
 *   #hashtag ...
 */
export function buildCaption(
  items: Item[],
  hashtags: string,
  title = '',
  intro = 'Detail outfit:',
): string {
  const baris = items
    .slice()
    .sort((a, b) => a.urutan - b.urutan)
    .map(collshpName)
  // Tiap section dipisah 1 baris kosong (join '\n\n'); di dalam section tetap '\n'.
  const sections: string[] = []
  sections.push(title && title.trim() ? title.trim() : `( ${SPILL_HEADER} )`)
  sections.push([intro, ...baris].join('\n'))
  sections.push(orderInfo(baris[0]))
  if (hashtags && hashtags.trim()) sections.push(hashtags.trim())
  return sections.join('\n\n')
}

export const SPILL_HEADER = 'SPILL OUTFIT DI CAPTION 👇'

/**
 * Caption gabungan beberapa postingan jadi 1 carousel:
 *   SPILL OUTFIT DI CAPTION 👇
 *
 *   Slide 1 : (017)
 *   -Pashmina : no A 116
 *   ...
 *
 *   Slide 2 : (021)
 *   ...
 *
 *   Cara order
 *   1. ... 2. ... 3. ...
 *   #hashtag ...
 */
export function buildMultiCaption(
  slides: { label: string; items: Item[] }[],
  hashtags: string,
  header = SPILL_HEADER,
  /** Nomor slide untuk postingan pertama (2 bila slide 1 = sampul). */
  startSlide = 1,
): string {
  const sections: string[] = []
  if (header && header.trim()) sections.push(header.trim())
  slides.forEach((s, i) => {
    const baris = s.items
      .slice()
      .sort((a, b) => a.urutan - b.urutan)
      .map(collshpName)
    const head = `Slide ${i + startSlide} :${s.label && s.label.trim() ? ` (${s.label.trim()})` : ''}`
    sections.push([head, ...baris].join('\n'))
  })
  sections.push(orderInfo(slides[0]?.items.slice().sort((a, b) => a.urutan - b.urutan).map(collshpName)[0]))
  if (hashtags && hashtags.trim()) sections.push(hashtags.trim())
  return sections.join('\n\n')
}

/** Saran nomor berikutnya berdasarkan nomor global tertinggi yang sudah dipakai. */
export function nextNumber(maxUsed: number | null | undefined): number {
  const base = typeof maxUsed === 'number' && Number.isFinite(maxUsed) ? maxUsed : 0
  return base + 1
}

export interface SyncCheck {
  key: string
  label: string
  ok: boolean
  detail?: string
  /** Opsional: tidak memengaruhi status lengkap/sinkron. */
  optional?: boolean
}

/** Hitung daftar pemeriksaan sinkron untuk satu postingan. */
export function computeSyncChecks(
  posting: { ref_url: string | null },
  items: Item[],
): SyncCheck[] {
  const total = items.length
  const adaSumber = items.filter((i) => (i.source_link ?? '').trim()).length
  const adaAff = items.filter((i) => (i.affiliate_link ?? '').trim()).length

  const numbers = items.map((i) => i.my_number)
  const dupNumbers = numbers.length !== new Set(numbers).size

  return [
    {
      key: 'ada_item',
      label: 'Ada minimal 1 item produk',
      ok: total > 0,
      detail: `${total} item`,
    },
    {
      key: 'sumber_lengkap',
      label: 'Semua item punya link sumber',
      ok: total > 0 && adaSumber === total,
      detail: `${adaSumber}/${total}`,
    },
    {
      key: 'affiliate_lengkap',
      label: 'Semua item punya link affiliate',
      ok: total > 0 && adaAff === total,
      detail: `${adaAff}/${total}`,
    },
    {
      key: 'jumlah_cocok',
      label: 'Jumlah link affiliate = jumlah item',
      ok: total > 0 && adaAff === total,
      detail: `${adaAff} link / ${total} item`,
    },
    {
      key: 'nomor_unik',
      label: 'Nomor tidak ada yang duplikat',
      ok: !dupNumbers,
    },
    {
      key: 'ref_url',
      label: 'Link referensi TikTok terisi (opsional)',
      ok: Boolean((posting.ref_url ?? '').trim()),
      optional: true,
    },
  ]
}

export function isPostingSynced(checks: SyncCheck[]): boolean {
  return checks.every((c) => c.ok || c.optional)
}

export interface PostingStage {
  hasScreenshot: boolean
  hasGenerate: boolean
  hasAffiliate: boolean
  needsScreenshot: boolean
  needsGenerate: boolean
  needsAffiliate: boolean
  done: boolean
}

/**
 * Tahap penyiapan satu postingan:
 * - screenshot referensi sudah diupload? (imageCount > 0)
 * - hasil generate sudah ada? (link Drive terisi)
 * - link affiliate sudah dibuat? (semua item punya affiliate_link)
 * "done" = ketiganya sudah lengkap.
 */
export function computePostingStage(
  posting: { drive_url: string | null },
  imageCount: number,
  items: { affiliate_link: string | null }[] = [],
): PostingStage {
  const hasScreenshot = imageCount > 0
  const hasGenerate = Boolean((posting.drive_url ?? '').trim())
  const hasItems = items.length > 0
  const withAff = items.filter((i) => (i.affiliate_link ?? '').trim()).length
  const hasAffiliate = hasItems && withAff === items.length
  return {
    hasScreenshot,
    hasGenerate,
    hasAffiliate,
    needsScreenshot: !hasScreenshot,
    needsGenerate: hasScreenshot && !hasGenerate,
    needsAffiliate: hasItems && withAff < items.length,
    done: hasScreenshot && hasGenerate && hasAffiliate,
  }
}

/**
 * Daftar hal yang belum lengkap untuk satu postingan (untuk collapse di dashboard):
 * tahap konten (screenshot/generate) + pemeriksaan sinkron yang masih gagal.
 */
export function incompleteReasons(stage: PostingStage, checks: SyncCheck[]): string[] {
  const reasons: string[] = []
  if (stage.needsScreenshot) reasons.push('Belum upload screenshot referensi')
  if (stage.needsGenerate) reasons.push('Belum ada hasil generate (link Drive kosong)')
  for (const c of checks) if (!c.ok && !c.optional) reasons.push(c.label)
  return reasons
}

export type StageFilter = 'all' | 'needs_screenshot' | 'needs_generate' | 'needs_affiliate' | 'done'

export function matchStageFilter(stage: PostingStage, filter: StageFilter): boolean {
  switch (filter) {
    case 'needs_screenshot':
      return stage.needsScreenshot
    case 'needs_generate':
      return stage.needsGenerate
    case 'needs_affiliate':
      return stage.needsAffiliate
    case 'done':
      return stage.done
    default:
      return true
  }
}

const TITLE_VARIANTS = [
  '( SPILL OUTFIT DI CAPTION 👇 )',
  '( DETAIL OUTFIT ADA DI CAPTION 👇 )',
  '( CEK OUTFIT LENGKAP DI CAPTION 👇 )',
  '( LIST OUTFIT DI CAPTION 👇 )',
  '( NAMA PRODUK LENGKAP DI CAPTION 👇 )',
]

/**
 * Variasi caption supaya postingan yang sama di akun lain tidak terbaca duplikat:
 * judul diganti ke varian lain dan urutan hashtag diacak sedikit (deterministik per akun).
 */
export function varyCaptionFields(
  title: string | null | undefined,
  hashtags: string | null | undefined,
  seed: number,
): { title: string; hashtags: string } {
  const cur = (title ?? '').trim()
  const pool = TITLE_VARIANTS.filter((t) => t !== cur)
  const newTitle = pool[seed % pool.length]
  const tags = (hashtags ?? '').split(/\s+/).filter(Boolean)
  if (tags.length > 1) {
    const k = (seed % (tags.length - 1)) + 1
    tags.push(...tags.splice(0, k)) // putar urutan
  }
  return { title: newTitle, hashtags: tags.join(' ') }
}
