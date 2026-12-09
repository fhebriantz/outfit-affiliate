// Foto produk dari Google Drive: foto di folder Drive Generate/<kode item> (mis. "Generate/B 130")
// menggantikan foto lama produk itu di semua postingan yang memakainya.
// Dikerjakan Edge Function product-photos (cron tiap jam, atau tombol di Pengaturan).
import { supabase } from './supabase'
import { scheduleBackup } from './backup'

export interface ProductPhotoSync {
  products: number
  replaced: string[]
  unchanged: number
  empty: number
  pending: string[]
  errors: string[]
  skipped?: string
}

export async function syncProductPhotos(): Promise<ProductPhotoSync> {
  const { data, error } = await supabase.functions.invoke('product-photos', { body: { action: 'sync' } })
  if (error) {
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      const j = await ctx.json().catch(() => null)
      if (j?.error) throw new Error(j.error)
    }
    throw error
  }
  if (data?.error) throw new Error(data.error)
  if ((data as ProductPhotoSync).replaced?.length) scheduleBackup()
  return data as ProductPhotoSync
}
