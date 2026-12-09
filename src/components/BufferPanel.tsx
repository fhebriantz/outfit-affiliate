import { useEffect, useRef, useState } from 'react'
import AccountSelect from './AccountSelect'
import { accountOf, usesDrive } from '../lib/accounts'
import { listBufferMedia, uploadBufferSlides } from '../lib/bufferMedia'
import { useToast } from '../context/ToastContext'
import { BUFFER_STATUS_LABEL, formatDue, postStateLabel, sendPostingToBuffer, syncPostingFromBuffer } from '../lib/buffer'
import { getPosting } from '../lib/db'
import type { Posting } from '../lib/types'

const SERVICE_LABEL: Record<string, string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' }

/**
 * Tandai postingan "Siap posting" untuk antrian Buffer. Caption diambil dari
 * caption app saat ditandai (bisa diedit). Cron mengirimnya ke Buffer tiap jam.
 */
export default function BufferPanel({
  posting,
  caption,
  onSave,
  onReload,
  title = '4. Jadwal posting (Buffer)',
}: {
  title?: string
  posting: Posting
  caption: string
  onSave: (patch: Partial<Posting>) => Promise<void>
  onReload: (p: Posting) => void
}) {
  const { toast } = useToast()
  const [sending, setSending] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const status = posting.buffer_status ?? null
  const media = posting.buffer_media ?? 'carousel'
  const label = posting.label ?? '<label>'
  const editable = status === null || status === 'siap' || status === 'gagal'
  const account = accountOf(posting)
  const toBuffer = !usesDrive(account)
  const slideInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [waiting, setWaiting] = useState<string[] | null>(null)

  // Tampilkan file yang sudah tersimpan (mis. dari langkah 5), supaya tidak perlu upload ulang.
  useEffect(() => {
    if (!toBuffer || !posting.label) return
    let alive = true
    listBufferMedia(posting.user_id, posting.label)
      .then((l) => alive && setWaiting(l))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [toBuffer, posting.user_id, posting.label, posting.buffer_status])

  /** Akun tanpa Drive: unggah sampul + katalog (urut pilihan) ke penyimpanan sementara. */
  async function uploadSlides(list: FileList | null) {
    if (!list?.length || !posting.label) return
    setUploading(true)
    try {
      const kinds = ['sampul', 'katalog']
      const files = Array.from(list).slice(0, 10).map((f, i) => {
        const ext = /png$/i.test(f.type) ? 'png' : 'jpg'
        return { name: `${posting.label}-${i + 1}-${kinds[i] ?? 'slide'}.${ext}`, blob: f as Blob }
      })
      await uploadBufferSlides(posting.user_id, posting.label, files)
      setWaiting(await listBufferMedia(posting.user_id, posting.label))
      toast(`${files.length} slide siap dikirim ke Buffer (@${account})`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal upload slide', 'err')
    } finally {
      setUploading(false)
      if (slideInput.current) slideInput.current.value = ''
    }
  }

  async function markReady() {
    await onSave({
      buffer_status: 'siap',
      buffer_media: media,
      buffer_caption: (posting.buffer_caption ?? '').trim() || caption,
      buffer_ready_at: new Date().toISOString(),
      buffer_error: null,
    })
    toast('Ditandai siap. Masuk antrian Buffer di pengecekan jam berikutnya.')
  }

  async function sendNow() {
    setSending(true)
    try {
      if (status !== 'siap' && status !== 'gagal' && status !== 'antri') await markReady()
      const r = await sendPostingToBuffer(posting.id)
      onReload(await getPosting(posting.id))
      if (r.errors.length) toast(`Sebagian gagal: ${r.errors.join(' | ')}`, 'err')
      else toast('Masuk antrian Buffer')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal kirim ke Buffer', 'err')
    } finally {
      setSending(false)
    }
  }

  async function syncNow() {
    setSyncing(true)
    try {
      const r = await syncPostingFromBuffer(posting.id)
      onReload(await getPosting(posting.id))
      toast(r.status === 'terkirim' ? 'Sinkron: semua post sudah selesai di Buffer' : 'Jadwal disamakan dengan Buffer')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal sinkron dari Buffer', 'err')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900">{title}</h2>
        {status && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              status === 'gagal' ? 'bg-red-50 text-red-700' : status === 'siap' ? 'bg-amber-50 text-amber-700' : 'bg-green-50 text-green-700'
            }`}
          >
            {BUFFER_STATUS_LABEL[status]}
          </span>
        )}
      </div>

      <AccountSelect
        value={account}
        disabled={!editable}
        onChange={(a) => onSave({ account: a })}
        label="Akun tujuan (channel Buffer yang dipakai)"
      />

      <div>
        <label className="label">Konten yang dikirim</label>
        <div className="flex flex-wrap gap-3 text-sm text-gray-700">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              disabled={!editable}
              checked={media === 'carousel'}
              onChange={() => onSave({ buffer_media: 'carousel' })}
            />
            Carousel ({label}-1-sampul.jpg, {label}-2-katalog.jpg)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              disabled={!editable}
              checked={media === 'video'}
              onChange={() => onSave({ buffer_media: 'video' })}
            />
            Video ({label}-video.mp4)
          </label>
        </div>
        <p className="mt-1 text-xs text-gray-400">
          {toBuffer
            ? `File diambil dari penyimpanan sementara (diupload di app), bukan Drive. Dihapus otomatis setelah terkirim ke Buffer @${account}.`
            : `File diambil dari Drive Generate/${label}.`}
        </p>
      </div>

      {toBuffer && media === 'carousel' && editable && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <p className="text-sm font-medium text-gray-800">Upload sampul &amp; katalog untuk @{account}</p>
          <p className="text-xs text-gray-500">
            Pilih gambar urut: pertama = sampul, kedua = katalog. Dari wizard langkah 5 juga bisa langsung
            "Simpan untuk Buffer".
          </p>
          <input
            ref={slideInput}
            type="file"
            accept="image/jpeg,image/png"
            multiple
            className="hidden"
            onChange={(e) => uploadSlides(e.target.files)}
          />
          <button onClick={() => slideInput.current?.click()} disabled={uploading} className="btn-secondary">
            {uploading ? 'Mengupload…' : waiting?.length ? 'Ganti gambar' : 'Pilih & upload gambar'}
          </button>
          {waiting && (
            <p className={'text-xs ' + (waiting.length ? 'font-medium text-green-700' : 'text-gray-600')}>
              {waiting.length
                ? `✓ Sudah tersimpan, tidak perlu upload lagi: ${waiting.join(', ')}`
                : 'Belum ada file tersimpan.'}
            </p>
          )}
        </div>
      )}

      <div>
        <label className="label">Caption yang dikirim</label>
        <textarea
          className="input min-h-[140px] text-sm"
          disabled={!editable}
          value={posting.buffer_caption ?? caption}
          onChange={(e) => onReload({ ...posting, buffer_caption: e.target.value })}
          onBlur={(e) => onSave({ buffer_caption: e.target.value })}
        />
        {editable && posting.buffer_caption && posting.buffer_caption !== caption && (
          <button onClick={() => onSave({ buffer_caption: caption })} className="btn-ghost mt-1 text-xs">
            Pakai caption terbaru dari app
          </button>
        )}
      </div>

      {posting.buffer_error && (
        <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{posting.buffer_error}</p>
      )}

      {(posting.buffer_posts ?? []).length > 0 && (
        <ul className="space-y-1 text-sm text-gray-700">
          {(posting.buffer_posts ?? []).map((p) => (
            <li key={p.post_id}>
              {SERVICE_LABEL[p.service] ?? p.service}: {formatDue(p.due_at)}
              {p.notification ? ' · notifikasi ke HP' : ' · otomatis'}
              {postStateLabel(p) && <span className="text-gray-500"> · {postStateLabel(p)}</span>}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        {(status === null || status === 'gagal') && (
          <button onClick={markReady} className="btn-primary">
            Tandai siap posting
          </button>
        )}
        {status === 'siap' && (
          <button onClick={() => onSave({ buffer_status: null, buffer_ready_at: null })} className="btn-secondary">
            Batalkan siap
          </button>
        )}
        {status === 'mengirim' && (
          <button
            onClick={() => onSave({ buffer_status: (posting.buffer_posts ?? []).length ? 'antri' : 'siap' })}
            className="btn-ghost text-xs"
          >
            Macet lebih dari 5 menit? Reset
          </button>
        )}
        {status !== 'terkirim' && status !== 'mengirim' && (
          <button onClick={sendNow} disabled={sending} className="btn-secondary">
            {sending ? 'Mengirim…' : 'Kirim ke antrian sekarang'}
          </button>
        )}
        {status === 'terkirim' && (
          <button
            onClick={() => {
              if (!confirm('Kirim ulang ke Buffer? Pakai ini kalau post terhapus di Buffer padahal belum tayang. File slide/video perlu disimpan lagi bila sudah terhapus.')) return
              onSave({
                buffer_status: null,
                buffer_ready_at: null,
                buffer_sent_at: null,
                buffer_posts: null,
                buffer_error: null,
              })
            }}
            className="btn-ghost text-xs"
          >
            Terhapus di Buffer? Kirim ulang
          </button>
        )}
        {(status === 'antri' || status === 'terkirim') && (posting.buffer_posts ?? []).length > 0 && (
          <button onClick={syncNow} disabled={syncing} className="btn-secondary">
            {syncing ? 'Menyinkron…' : 'Sinkron dari Buffer'}
          </button>
        )}
      </div>
      <p className="text-xs text-gray-400">
        Postingan siap dikirim otomatis tiap jam (urut waktu ditandai) sampai batas antrian di Pengaturan. Untuk
        menghapus/mengubah jadwal yang sudah masuk, buka app Buffer; perubahannya ikut tersinkron tiap jam atau
        lewat tombol Sinkron dari Buffer.
      </p>
    </section>
  )
}
