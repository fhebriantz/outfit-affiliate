// Kelompokkan postingan berdasarkan produk yang dipakai ulang, supaya kelihatan
// "1 produk, banyak gaya" dan bisa dijadikan konten recap tanpa generate baru.
import { kategoriRank } from './batch'
import { collshpName } from './format'
import { parseShopeeKey } from './shopee'
import type { Item, Posting } from './types'

/** Awalan ref_nama postingan recap buatan halaman Variasi (tidak dihitung sebagai look). */
export const RECAP_PREFIX = 'Variasi '

export function isRecapPosting(p: Posting): boolean {
  return (p.ref_nama ?? '').startsWith(RECAP_PREFIX)
}

/** Kunci produk: id produk Shopee; fallback link / nomor katalog. */
export function productKey(it: Item): string {
  return (
    parseShopeeKey(it.source_link) ||
    (it.source_link ?? '').trim() ||
    (it.affiliate_link ?? '').trim() ||
    `no:${it.my_number}`
  )
}

export function sortItems(items: Item[]): Item[] {
  return items
    .slice()
    .sort((a, b) => kategoriRank(a.kategori) - kategoriRank(b.kategori) || a.urutan - b.urutan)
}

export interface Look {
  posting: Posting
  /** Semua item postingan ini (urut kategori). */
  items: Item[]
  /** Item pasangan (selain produk inti) = pembeda gaya. */
  partners: Item[]
}

export interface VariationGroup {
  key: string
  /** Item wakil produk inti (untuk kode & kategori). */
  core: Item
  looks: Look[]
}

export interface TwinGroup {
  /** Postingan dengan kombinasi produk yang persis sama. */
  postings: Posting[]
  items: Item[]
}

export interface VariationData {
  groups: VariationGroup[]
  twins: TwinGroup[]
  /** Jumlah postingan aktif yang dianalisis. */
  postingCount: number
}

/** Urutan label numerik (145 < 146), fallback tanggal. */
function postingOrder(a: Posting, b: Posting): number {
  const na = parseInt(a.label ?? '', 10)
  const nb = parseInt(b.label ?? '', 10)
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb
  return a.tanggal.localeCompare(b.tanggal) || a.created_at.localeCompare(b.created_at)
}

export function buildVariations(postings: Posting[], allItems: Item[]): VariationData {
  const active = postings.filter((p) => !p.archived_at && !isRecapPosting(p))
  const byId = new Map(active.map((p) => [p.id, p]))
  const itemsByPosting = new Map<string, Item[]>()
  for (const it of allItems) {
    if (!byId.has(it.posting_id)) continue
    const arr = itemsByPosting.get(it.posting_id) ?? []
    arr.push(it)
    itemsByPosting.set(it.posting_id, arr)
  }

  // Produk -> postingan (unik) yang memakainya.
  const usage = new Map<string, { core: Item; postingIds: Set<string> }>()
  for (const [pid, its] of itemsByPosting) {
    for (const it of its) {
      const k = productKey(it)
      const u = usage.get(k) ?? { core: it, postingIds: new Set<string>() }
      u.postingIds.add(pid)
      usage.set(k, u)
    }
  }

  const groups: VariationGroup[] = []
  for (const [key, u] of usage) {
    if (u.postingIds.size < 2) continue
    const looks: Look[] = [...u.postingIds]
      .map((pid) => byId.get(pid)!)
      .sort(postingOrder)
      .map((posting) => {
        const items = sortItems(itemsByPosting.get(posting.id) ?? [])
        return { posting, items, partners: items.filter((i) => productKey(i) !== key) }
      })
    groups.push({ key, core: u.core, looks })
  }
  groups.sort(
    (a, b) =>
      b.looks.length - a.looks.length ||
      kategoriRank(a.core.kategori) - kategoriRank(b.core.kategori) ||
      collshpName(a.core).localeCompare(collshpName(b.core), 'id', { numeric: true }),
  )

  // Postingan dengan set produk identik (outfit kembar).
  const bySet = new Map<string, Posting[]>()
  for (const [pid, its] of itemsByPosting) {
    if (its.length === 0) continue
    const sig = [...new Set(its.map(productKey))].sort().join('|')
    const arr = bySet.get(sig) ?? []
    arr.push(byId.get(pid)!)
    bySet.set(sig, arr)
  }
  const twins: TwinGroup[] = []
  for (const ps of bySet.values()) {
    if (ps.length < 2) continue
    ps.sort(postingOrder)
    twins.push({ postings: ps, items: sortItems(itemsByPosting.get(ps[0].id) ?? []) })
  }

  return { groups, twins, postingCount: active.length }
}

/** Hook sampul default, mis. "1 Celana|3 Gaya". */
export function defaultVariationHook(group: VariationGroup, lookCount: number): string {
  const kat = (group.core.kategori ?? '').trim()
  const nama = kat ? kat.charAt(0).toUpperCase() + kat.slice(1).toLowerCase() : 'Item'
  return `1 ${nama}|${lookCount} Gaya`
}
