import { supabase } from './supabase'
import type { Item, Posting } from './types'
import { parseShopeeKey } from './shopee'

/** Urutan kategori di postingan & katalog (yang tidak dikenal ditaruh di akhir). */
const KATEGORI_ORDER = ['hijab', 'kerudung', 'outer', 'atasan', 'blouse', 'dress', 'celana', 'rok', 'tas', 'sepatu']

export function kategoriRank(k: string | null | undefined): number {
  const i = KATEGORI_ORDER.indexOf((k ?? '').trim().toLowerCase())
  return i < 0 ? KATEGORI_ORDER.length : i
}

export async function listBatchPostings(batchId: string): Promise<Posting[]> {
  const { data, error } = await supabase
    .from('postings')
    .select('*')
    .eq('batch_id', batchId)
    .order('label', { ascending: true })
  if (error) throw error
  return data as Posting[]
}

export function newBatchId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/**
 * Peta itemId -> label postingan LAIN (di luar `excludePostingIds`) yang sudah
 * memakai produk yang sama. Produk seperti itu dianggap sudah diinput ke collshp.
 */
export function usedOutside(
  items: Item[],
  allItems: Item[],
  excludePostingIds: Set<string>,
  labels: Record<string, string>,
): Record<string, string> {
  const map: Record<string, string> = {}
  for (const it of items) {
    const key = parseShopeeKey(it.source_link)
    const other = allItems.find(
      (o) =>
        !excludePostingIds.has(o.posting_id) &&
        (o.my_number === it.my_number || (key !== null && parseShopeeKey(o.source_link) === key)),
    )
    if (other) map[it.id] = labels[other.posting_id] ?? 'postingan lain'
  }
  return map
}

/** Langkah Mode langkah yang ditampilkan di antrian. */
export const WIZARD_STEPS = [
  'Produk',
  'Foto produk',
  'Try-on Canva',
  'Upscale',
  'Sampul & katalog',
  'Collshp & caption',
  'Video (opsional)',
  'Selesai',
]
