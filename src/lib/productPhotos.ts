// Foto produk dari Google Drive: foto di folder Drive "Foto Produk/<kode item>" (mis. "Foto Produk/B 130")
// masuk ke semua postingan yang memakai produk itu, menggantikan foto lama produk tsb.
// Dikerjakan Edge Function product-photos (cron tiap jam, atau tombol di Pengaturan).
import { supabase } from './supabase'
import { scheduleBackup } from './backup'

export interface ProductPhotoSync {
  products: number
  replaced: string[]
  unchanged: number
  empty: number
  pending: string[]
  created?: string[]
  missing_folders?: number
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
