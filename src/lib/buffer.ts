// Antrian Buffer: app hanya menandai postingan "siap"; Edge Function
// buffer-queue (dipanggil cron tiap jam atau tombol di app) yang mengambil
// file dari Drive, mengunggah ke Buffer, dan menaruhnya di slot jadwal.
import { supabase } from './supabase'
import type { BufferSentPost, BufferStatus } from './types'

export interface BufferChannel {
  id: string
  name: string
  service: string
  type: string
  isDisconnected: boolean
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('buffer-queue', { body })
  if (error) {
    // Ambil pesan dari body jawaban kalau ada.
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      const j = await ctx.json().catch(() => null)
      if (j?.error) throw new Error(j.error)
    }
    throw error
  }
  if (data?.error) throw new Error(data.error)
  return data as T
}

export function fetchBufferChannels(apiKey?: string) {
  return call<{ organization_id: string; channels: BufferChannel[] }>({ action: 'channels', api_key: apiKey })
}

export function sendPostingToBuffer(postingId: string) {
  return call<{ status: string; sent: BufferSentPost[]; errors: string[] }>({ action: 'send', posting_id: postingId })
}

/** Samakan jadwal/status 1 postingan dengan Buffer (jadwal yang digeser di Buffer ikut tersimpan). */
export function syncPostingFromBuffer(postingId: string) {
  return call<{ status: BufferStatus; posts: BufferSentPost[] }>({ action: 'sync', posting_id: postingId })
}

export function fillBufferQueue() {
  return call<{ pending: number; results: unknown[] }>({ action: 'fill' })
}

/** Mode notifikasi hanya didukung Buffer untuk TikTok, Instagram, YouTube. */
export const NOTIFICATION_SERVICES = ['tiktok', 'instagram', 'youtube']

export const BUFFER_STATUS_LABEL: Record<BufferStatus, string> = {
  siap: 'Siap posting (menunggu antrian)',
  mengirim: 'Sedang dikirim ke Buffer…',
  antri: 'Di antrian Buffer',
  terkirim: 'Selesai di Buffer',
  gagal: 'Gagal dikirim ke Buffer',
}

/** Keterangan status 1 post hasil sinkron Buffer. */
export function postStateLabel(p: BufferSentPost): string {
  switch (p.state) {
    case 'sent':
      return p.sent_at ? `terkirim ${formatDue(p.sent_at)}` : 'terkirim'
    case 'removed':
      return 'selesai / dihapus dari Buffer'
    case 'error':
      return 'error di Buffer'
    case 'sending':
      return 'sedang dikirim'
    default:
      return ''
  }
}

export function formatDue(iso: string | null): string {
  if (!iso) return 'slot berikutnya'
  return new Date(iso).toLocaleString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }) + ' WIB'
}
