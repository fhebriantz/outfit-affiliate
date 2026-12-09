import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import {
  exportBackup,
  getLastSync,
  onSync,
  readDriveBackup,
  restoreBackup,
  summarize,
  syncBackupToDrive,
  validateBackup,
  type BackupData,
  type SyncInfo,
} from '../lib/backup'
import { getSettings, saveSettings } from '../lib/db'
import BufferSettingsCard from '../components/BufferSettingsCard'
import ProductPhotosCard from '../components/ProductPhotosCard'

export default function SettingsPage() {
  const { user } = useAuth()
  const { toast } = useToast()
  const [hashtags, setHashtags] = useState('')
  const [kategori, setKategori] = useState('')
  const [nextFolder, setNextFolder] = useState('')
  const [driveUrl, setDriveUrl] = useState('')
  const [driveToken, setDriveToken] = useState('')
  const [savingDrive, setSavingDrive] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savingFolder, setSavingFolder] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [restoringDrive, setRestoringDrive] = useState(false)
  const [lastSync, setLastSync] = useState<SyncInfo | null>(getLastSync())
  const importRef = useRef<HTMLInputElement>(null)

  useEffect(() => onSync(setLastSync), [])

  useEffect(() => {
    if (!user) return
    getSettings(user.id)
      .then((s) => {
        setHashtags(s.default_hashtags)
        setKategori(s.kategori_presets.join(', '))
        setNextFolder(String((s.last_folder ?? 0) + 1))
        setDriveUrl(s.drive_bridge_url ?? '')
        setDriveToken(s.drive_bridge_token ?? '')
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Gagal memuat pengaturan', 'err'))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])

  async function save() {
    if (!user) return
    setSaving(true)
    try {
      const presets = kategori
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      await saveSettings(user.id, {
        default_hashtags: hashtags.trim(),
        kategori_presets: presets,
      })
      toast('Pengaturan disimpan')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan', 'err')
    } finally {
      setSaving(false)
    }
  }

  async function saveDrive() {
    if (!user) return
    const url = driveUrl.trim()
    if (url && !url.startsWith('https://script.google.com/')) {
      toast('URL harus diawali https://script.google.com/', 'err')
      return
    }
    setSavingDrive(true)
    try {
      await saveSettings(user.id, { drive_bridge_url: url || null, drive_bridge_token: driveToken.trim() || null })
      toast('Jembatan Drive disimpan')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan', 'err')
    } finally {
      setSavingDrive(false)
    }
  }

  async function saveNextFolder() {
    if (!user) return
    const n = Number(nextFolder)
    if (!Number.isFinite(n) || n < 1) {
      toast('Masukkan angka >= 1', 'err')
      return
    }
    setSavingFolder(true)
    try {
      await saveSettings(user.id, { last_folder: Math.floor(n) - 1 })
      toast(`Label folder berikutnya mulai dari ${String(Math.floor(n)).padStart(3, '0')}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan', 'err')
    } finally {
      setSavingFolder(false)
    }
  }

  async function exportData() {
    setExporting(true)
    try {
      const payload = await exportBackup()
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `affiliate-backup-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      toast(`Backup ${payload.postings.length} postingan diunduh`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal export', 'err')
    } finally {
      setExporting(false)
    }
  }

  async function syncNow() {
    setSyncing(true)
    try {
      await syncBackupToDrive()
      toast('Database tersimpan ke Drive')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal sync ke Drive', 'err')
    } finally {
      setSyncing(false)
    }
  }

  function confirmReplace(data: BackupData, sumber: string): boolean {
    return confirm(
      `Restore akan MENGGANTI semua data di database dengan isi ${sumber} (${summarize(data)}).\n\n` +
        'Data sekarang disimpan dulu ke Drive (ziyafits-db-sebelum-restore.json). ' +
        'Kalau restore gagal di tengah jalan, tidak ada data yang berubah. Lanjut?',
    )
  }

  async function doRestore(data: BackupData) {
    const res = await restoreBackup(data)
    toast(`Restore berhasil: ${res.postings} postingan, ${res.items} item, ${res.images} gambar`)
  }

  async function restoreFromDrive() {
    setRestoringDrive(true)
    try {
      const { data, updated } = await readDriveBackup()
      const waktu = new Date(updated).toLocaleString('id-ID')
      if (!confirmReplace(data, `backup Drive (${waktu})`)) return
      await doRestore(data)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal restore dari Drive', 'err')
    } finally {
      setRestoringDrive(false)
    }
  }

  async function importData(file: File) {
    if (!user) return
    setImporting(true)
    try {
      let data: unknown
      try {
        data = JSON.parse(await file.text())
      } catch {
        throw new Error('File bukan JSON yang valid')
      }
      validateBackup(data)
      if (!confirmReplace(data, `file ${file.name}`)) return
      await doRestore(data)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal import (file rusak?)', 'err')
    } finally {
      setImporting(false)
      if (importRef.current) importRef.current.value = ''
    }
  }

  if (loading) return <p className="py-12 text-center text-gray-400">Memuat…</p>

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold text-gray-900">Pengaturan</h1>

      <div className="card space-y-4">
        <div>
          <label className="label">Hashtag default caption</label>
          <textarea
            className="input min-h-[80px]"
            value={hashtags}
            onChange={(e) => setHashtags(e.target.value)}
            placeholder="#recomendationoutfithijab #hijaboutfit #hijabootd"
          />
          <p className="mt-1 text-xs text-gray-400">
            Dipakai sebagai default saat membuat postingan baru. Bisa diubah per postingan.
          </p>
        </div>

        <div>
          <label className="label">Preset kategori (pisahkan dengan koma)</label>
          <input
            className="input"
            value={kategori}
            onChange={(e) => setKategori(e.target.value)}
            placeholder="blouse, rok, sepatu, outer, dress"
          />
          <p className="mt-1 text-xs text-gray-400">
            Muncul sebagai pilihan cepat kategori item.
          </p>
        </div>

        <button onClick={save} disabled={saving} className="btn-primary">
          {saving ? 'Menyimpan…' : 'Simpan'}
        </button>
      </div>

      <div className="card space-y-3">
        <div>
          <h2 className="font-bold text-gray-900">Counter label postingan</h2>
          <p className="mt-1 text-sm text-gray-500">
            Label postingan (mis. <code>045</code>) juga jadi prefix kode item (<code>045a</code>,{' '}
            <code>045b</code>…). Atur nomor berikutnya kalau perlu melanjutkan dari angka tertentu.
          </p>
        </div>

        <div>
          <label className="label">Label folder berikutnya mulai dari</label>
          <div className="flex gap-2">
            <input
              type="number"
              min={1}
              className="input w-40"
              value={nextFolder}
              onChange={(e) => setNextFolder(e.target.value)}
            />
            <button onClick={saveNextFolder} disabled={savingFolder} className="btn-secondary">
              {savingFolder ? 'Menyimpan…' : 'Set'}
            </button>
          </div>
          <p className="mt-1 text-xs text-gray-400">
            Postingan baru otomatis pakai label berurutan 3 digit (001, 002, …). Angka tertinggi yang
            sudah ada tetap dihormati agar tidak bentrok.
          </p>
        </div>
      </div>

      <div className="card space-y-3">
        <div>
          <h2 className="font-bold text-gray-900">Simpan otomatis ke Google Drive</h2>
          <p className="mt-1 text-sm text-gray-500">
            Dipakai tombol “Simpan ke Drive otomatis” di langkah 5 wizard. Isi dengan URL Web App Apps Script
            (Deploy → Manage deployments, akhiran <code>/exec</code>) dan TOKEN di Code.gs.
          </p>
        </div>
        <div>
          <label className="label">URL Apps Script</label>
          <input
            className="input font-mono text-xs"
            value={driveUrl}
            onChange={(e) => setDriveUrl(e.target.value)}
            placeholder="https://script.google.com/macros/s/.../exec"
          />
        </div>
        <div>
          <label className="label">Token</label>
          <input
            type="password"
            className="input font-mono text-xs"
            value={driveToken}
            onChange={(e) => setDriveToken(e.target.value)}
          />
        </div>
        <button onClick={saveDrive} disabled={savingDrive} className="btn-secondary">
          {savingDrive ? 'Menyimpan…' : 'Simpan'}
        </button>
      </div>

      <ProductPhotosCard />

      {user && <BufferSettingsCard userId={user.id} />}

      <div className="card space-y-3">
        <div>
          <h2 className="font-bold text-gray-900">Backup database ke Drive</h2>
          <p className="mt-1 text-sm text-gray-500">
            Setiap kali kamu menyimpan/menghapus data, database otomatis disalin ke Drive (folder{' '}
            <code>ziyafits-backup-db</code>, file <code>ziyafits-db.json</code>) beberapa detik kemudian.
            File yang sama selalu ditimpa; versi lama tetap bisa dibuka lewat “Kelola versi” di Drive.
          </p>
          <p className="mt-1 text-xs text-gray-400">
            {lastSync
              ? lastSync.ok
                ? `Sync terakhir: ${new Date(lastSync.at).toLocaleString('id-ID')}`
                : `Sync terakhir GAGAL (${new Date(lastSync.at).toLocaleString('id-ID')}): ${lastSync.error ?? ''}`
              : 'Belum pernah sync dari perangkat ini.'}
            {lastSync?.ok && lastSync.url ? (
              <>
                {' · '}
                <a href={lastSync.url} target="_blank" rel="noreferrer" className="underline">
                  buka file
                </a>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={syncNow} disabled={syncing} className="btn-primary">
            {syncing ? 'Menyimpan ke Drive…' : 'Sync ke Drive sekarang'}
          </button>
          <button onClick={restoreFromDrive} disabled={restoringDrive} className="btn-secondary">
            {restoringDrive ? 'Me-restore…' : 'Restore dari Drive'}
          </button>
        </div>
        <p className="text-xs text-gray-400">
          Restore MENGGANTI semua data dengan isi backup dalam satu transaksi: kalau gagal, database tidak
          berubah sama sekali. Sebelum restore, data saat ini disimpan ke{' '}
          <code>ziyafits-db-sebelum-restore.json</code>. Nomor katalog & label tidak pernah mundur. File gambar
          di Storage tidak disentuh.
        </p>
      </div>

      <div className="card space-y-3">
        <div>
          <h2 className="font-bold text-gray-900">Backup manual (file JSON)</h2>
          <p className="mt-1 text-sm text-gray-500">
            Export = unduh semua postingan, item & data gambar jadi file JSON. Import = GANTI isi database
            dengan file JSON itu (aturan sama dengan Restore dari Drive).
          </p>
        </div>
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) importData(f)
          }}
        />
        <div className="flex flex-wrap gap-2">
          <button onClick={exportData} disabled={exporting} className="btn-secondary">
            {exporting ? 'Menyiapkan…' : 'Export ke JSON'}
          </button>
          <button
            onClick={() => importRef.current?.click()}
            disabled={importing}
            className="btn-secondary"
          >
            {importing ? 'Mengimpor…' : 'Import dari JSON (ganti data)'}
          </button>
        </div>
      </div>
    </div>
  )
}
