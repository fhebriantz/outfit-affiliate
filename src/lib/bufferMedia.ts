// Penyimpanan sementara file untuk Buffer (bucket privat "buffer-media").
// Dipakai akun yang tidak memakai Drive (dyafits, oyafits). Edge Function buffer-queue
// mengambil file dari sini, mengirimnya ke Buffer, lalu menghapusnya.
import { supabase } from './supabase'

const BUCKET = 'buffer-media'
/** Batas file bucket (sama dengan batas Supabase gratis). */
export const BUFFER_MEDIA_MAX_BYTES = 50 * 1024 * 1024

const folder = (userId: string, label: string) => `${userId}/${label}`

export async function listBufferMedia(userId: string, label: string): Promise<string[]> {
  const { data, error } = await supabase.storage.from(BUCKET).list(folder(userId, label), { limit: 100 })
  if (error) throw error
  return (data ?? []).filter((f) => f.name && !f.name.startsWith('.')).map((f) => f.name)
}

async function put(path: string, body: Blob, contentType: string, upsert: boolean) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType, upsert })
  if (error) throw new Error(`Upload ke penyimpanan gagal: ${error.message}`)
}

/** Upload slide carousel (nama harus <label>-<n>-<nama>.jpg|png); file lama bernama sama ditimpa. */
export async function uploadBufferSlides(
  userId: string,
  label: string,
  files: { name: string; blob: Blob }[],
): Promise<void> {
  for (const f of files) {
    if (f.blob.size > BUFFER_MEDIA_MAX_BYTES) throw new Error(`${f.name} lebih dari 50 MB`)
    await put(`${folder(userId, label)}/${f.name}`, f.blob, f.blob.type || 'image/jpeg', true)
  }
}

const videoRe = (label: string) =>
  new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-video(?:-(\\d+))?\\.(mp4|mov|m4v)$`, 'i')

/** Nama video berikutnya: <label>-video.mp4, lalu -1, -2, dst (sama dengan aturan di Drive). */
export function nextVideoName(label: string, existing: string[], ext: string): string {
  const re = videoRe(label)
  const nums = existing.map((n) => re.exec(n)).filter((m): m is RegExpExecArray => !!m).map((m) => (m[1] ? Number(m[1]) : 0))
  const next = nums.length ? Math.max(...nums) + 1 : 0
  return `${label}-video${next ? `-${next}` : ''}.${ext}`
}

export async function uploadBufferVideo(userId: string, label: string, file: File): Promise<{ name: string; count: number }> {
  if (file.size > BUFFER_MEDIA_MAX_BYTES) {
    throw new Error('Video lebih dari 50 MB (batas penyimpanan Supabase gratis). Kompres dulu atau pendekkan videonya.')
  }
  const m = file.name.toLowerCase().match(/\.(mp4|mov|m4v)$/)
  const ext = m ? m[1] : file.type === 'video/quicktime' ? 'mov' : 'mp4'
  const existing = await listBufferMedia(userId, label)
  const name = nextVideoName(label, existing, ext)
  await put(`${folder(userId, label)}/${name}`, file, file.type || 'video/mp4', false)
  return { name, count: existing.filter((n) => videoRe(label).test(n)).length + 1 }
}

export async function removeBufferMedia(userId: string, label: string, names: string[]): Promise<void> {
  if (!names.length) return
  const { error } = await supabase.storage.from(BUCKET).remove(names.map((n) => `${folder(userId, label)}/${n}`))
  if (error) throw error
}
