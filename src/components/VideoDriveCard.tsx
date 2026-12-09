import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useToast } from '../context/ToastContext'
import { accountOf, usesDrive } from '../lib/accounts'
import { listBufferMedia, uploadBufferVideo } from '../lib/bufferMedia'
import { listDriveVideos, uploadVideoToDrive, type DriveBridge, type DriveVideo } from '../lib/drive'
import type { Posting } from '../lib/types'

function mb(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Video final postingan di Drive Generate/<label>. Upload otomatis memberi nama
 * <label>-video.mp4, lalu <label>-video-1.mp4, -2, dst. Antrian Buffer memakai
 * video tanpa nomor (atau nomor terkecil). Tombol "Buka folder video" untuk
 * mengedit manual dari HP.
 */
export default function VideoDriveCard({
  posting,
  bridge,
  onSave,
  title = 'Video final (Google Drive)',
}: {
  posting: Posting
  bridge: DriveBridge | null
  onSave: (patch: Partial<Posting>) => Promise<void>
  title?: string
}) {
  const { toast } = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{ name: string; frac: number } | null>(null)
  const [files, setFiles] = useState<DriveVideo[] | null>(null)
  const [checking, setChecking] = useState(false)
  const label = (posting.label ?? '').trim()
  const account = accountOf(posting)
  // Akun selain ziyafits: video langsung ke penyimpanan sementara Buffer, tanpa Drive.
  const toBuffer = !usesDrive(account)
  const [bufferFiles, setBufferFiles] = useState<string[] | null>(null)
  const count = posting.video_count ?? 0
  const folderUrl = /^https?:\/\//i.test((posting.drive_url ?? '').trim()) ? (posting.drive_url ?? '').trim() : ''

  async function uploadToBuffer(list: FileList | null) {
    if (!label || !list?.length) return
    let count = 0
    try {
      for (const file of Array.from(list)) {
        setProgress({ name: file.name, frac: 0 })
        const r = await uploadBufferVideo(posting.user_id, label, file)
        count = r.count
        toast(`Siap dikirim ke Buffer (@${account}): ${r.name}`)
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal upload video', 'err')
    } finally {
      setProgress(null)
      if (inputRef.current) inputRef.current.value = ''
    }
    if (count) {
      await onSave({ video_count: count, buffer_media: 'video' })
      setBufferFiles(null)
    }
  }

  async function upload(list: FileList | null) {
    if (toBuffer) return uploadToBuffer(list)
    if (!bridge || !label || !list?.length) return
    let last: { count: number; folderUrl: string } | null = null
    try {
      for (const file of Array.from(list)) {
        setProgress({ name: file.name, frac: 0 })
        const r = await uploadVideoToDrive(bridge, label, file, (frac) => setProgress({ name: file.name, frac }))
        last = r
        toast(`Tersimpan: Generate/${label}/${r.name}`)
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal upload video', 'err')
    } finally {
      setProgress(null)
      if (inputRef.current) inputRef.current.value = ''
    }
    if (last) {
      await onSave({ video_count: last.count, ...(last.folderUrl && !folderUrl ? { drive_url: last.folderUrl } : {}) })
      setFiles(null)
    }
  }

  async function check() {
    if (toBuffer) {
      setChecking(true)
      try {
        setBufferFiles(await listBufferMedia(posting.user_id, label))
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Gagal cek penyimpanan', 'err')
      } finally {
        setChecking(false)
      }
      return
    }
    if (!bridge || !label) return
    setChecking(true)
    try {
      const r = await listDriveVideos(bridge, label)
      setFiles(r.files)
      const patch: Partial<Posting> = {}
      if (r.files.length !== count) patch.video_count = r.files.length
      if (r.folderUrl && !folderUrl) patch.drive_url = r.folderUrl
      if (Object.keys(patch).length) await onSave(patch)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal cek video di Drive', 'err')
    } finally {
      setChecking(false)
    }
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900">{title}</h2>
        <span
          className={
            'rounded-full px-2.5 py-0.5 text-xs font-semibold ' +
            (count > 0 ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-500')
          }
        >
          {count > 0 ? `🎬 ${count} video` : 'Belum ada video'}
        </span>
      </div>

      {!toBuffer && !bridge ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-700">
          Isi URL & token Apps Script di <Link to="/settings" className="underline">Pengaturan</Link> dulu supaya
          video bisa langsung masuk Drive.
        </p>
      ) : !label ? (
        <p className="text-sm text-gray-500">Postingan belum punya nomor.</p>
      ) : (
        <>
          {toBuffer ? (
            <p className="text-sm text-gray-600">
              Upload video final (mp4, maks 50 MB). Disimpan sementara untuk dikirim ke Buffer akun{' '}
              <strong>@{account}</strong> (tanpa Drive) dan dihapus otomatis setelah terkirim. Pilih konten{' '}
              <strong>Video</strong> di panel Buffer di bawah.
            </p>
          ) : (
          <p className="text-sm text-gray-600">
            Upload video final (mp4). Otomatis masuk Drive <strong>Generate/{label}</strong> dengan nama{' '}
            <code>{label}-video.mp4</code>; video berikutnya jadi <code>{label}-video-1.mp4</code>,{' '}
            <code>-2</code>, dst. Buffer memakai <code>{label}-video.mp4</code> (atau nomor terkecil).
          </p>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/*"
            multiple
            className="hidden"
            onChange={(e) => upload(e.target.files)}
          />
          {progress ? (
            <div className="space-y-1">
              <p className="truncate text-sm text-gray-700">
                Mengupload {progress.name}… {Math.round(progress.frac * 100)}%
              </p>
              <div className="h-2 overflow-hidden rounded-full bg-gray-200">
                <div className="h-full bg-brand-600 transition-all" style={{ width: `${progress.frac * 100}%` }} />
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => inputRef.current?.click()} className="btn-primary">
                Upload video ke Drive
              </button>
              {!toBuffer && folderUrl && (
                <a href={folderUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary">
                  Buka folder video ↗
                </a>
              )}
              <button onClick={check} disabled={checking} className="btn-ghost text-sm">
                {checking ? 'Mengecek…' : 'Cek video di Drive'}
              </button>
            </div>
          )}
          {bufferFiles && (
            <ul className="space-y-1 text-sm text-gray-700">
              {bufferFiles.length === 0 && <li className="text-gray-500">Tidak ada file menunggu di penyimpanan.</li>}
              {bufferFiles.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {files && (
            <ul className="space-y-1 text-sm text-gray-700">
              {files.length === 0 && <li className="text-gray-500">Belum ada video di Generate/{label}.</li>}
              {files.map((f, i) => (
                <li key={f.id}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="underline">
                    {f.name}
                  </a>{' '}
                  <span className="text-gray-400">· {mb(f.size)}</span>
                  {i === 0 && <span className="text-purple-700"> · dipakai Buffer</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
