// Backup database ke Google Drive lewat jembatan Apps Script (drive-bridge/Code.gs).
// - 1 file JSON di Drive (ziyafits-db.json) yang selalu DITIMPA tiap sync.
// - Sync dipicu aksi di web (simpan/hapus data) dengan jeda singkat, atau tombol manual.
//   Tanpa cron.
// - Restore memanggil RPC restore_backup: 1 transaksi Postgres, jadi kalau gagal
//   tidak ada data yang berubah.
import { supabase } from './supabase'

export const BACKUP_FILE = 'ziyafits-db.json'
export const PRE_RESTORE_FILE = 'ziyafits-db-sebelum-restore.json'
type BackupName = typeof BACKUP_FILE | typeof PRE_RESTORE_FILE

const AUTO_DELAY_MS = 15_000
const LAST_SYNC_KEY = 'backup:lastSync'

export interface BackupData {
  app?: string
  version?: number
  exported_at?: string
  postings: unknown[]
  items?: unknown[]
  images?: unknown[]
  settings?: Record<string, unknown> | null
}

export interface SyncInfo {
  at: string
  url?: string
  ok: boolean
  error?: string
}

interface Bridge {
  url: string
  token: string
}

async function getBridge(): Promise<Bridge | null> {
  const { data, error } = await supabase.from('settings').select('drive_bridge_url, drive_bridge_token').maybeSingle()
  if (error) throw error
  if (!data?.drive_bridge_url || !data?.drive_bridge_token) return null
  return { url: data.drive_bridge_url, token: data.drive_bridge_token }
}

async function callBridge<T>(bridge: Bridge, body: Record<string, unknown>): Promise<T> {
  // text/plain supaya tidak ada preflight CORS (Apps Script tidak menjawab OPTIONS).
  const r = await fetch(bridge.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: bridge.token, ...body }),
    redirect: 'follow',
  })
  const text = await r.text()
  let json: { ok?: boolean; error?: string } & T
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('Jawaban Drive tidak dikenali (cek URL Apps Script di Pengaturan)')
  }
  if (!json.ok) {
    const err = json.error ?? 'tidak diketahui'
    if (/label tidak valid/.test(err)) {
      throw new Error('Apps Script belum versi terbaru (belum ada fitur backup). Update Code.gs lalu deploy versi baru.')
    }
    throw new Error(`Drive menolak: ${err}`)
  }
  return json
}

/** Snapshot semua data user (konsisten, 1 query) dari RPC export_backup. */
export async function exportBackup(): Promise<BackupData> {
  const { data, error } = await supabase.rpc('export_backup')
  if (error) throw new Error(`Gagal membaca database: ${error.message}`)
  return data as BackupData
}

export function getLastSync(): SyncInfo | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_KEY)
    return raw ? (JSON.parse(raw) as SyncInfo) : null
  } catch {
    return null
  }
}

const listeners = new Set<(s: SyncInfo) => void>()
export function onSync(fn: (s: SyncInfo) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
function setLastSync(s: SyncInfo) {
  try {
    localStorage.setItem(LAST_SYNC_KEY, JSON.stringify(s))
  } catch {
    /* abaikan */
  }
  listeners.forEach((fn) => fn(s))
}

async function putBackup(bridge: Bridge, name: BackupName, data: BackupData) {
  return callBridge<{ url: string; updated: string }>(bridge, {
    action: 'backup_put',
    name,
    content: JSON.stringify(data),
  })
}

let running: Promise<SyncInfo> | null = null

/** Upload snapshot database ke Drive (menimpa file backup yang ada). */
export async function syncBackupToDrive(opts: { auto?: boolean } = {}): Promise<SyncInfo | null> {
  if (running) await running.catch(() => undefined)
  let skipped = false
  running = (async () => {
    try {
      const bridge = await getBridge()
      if (!bridge && opts.auto) {
        skipped = true // sync otomatis diam saja kalau jembatan Drive belum diisi
        return { at: new Date().toISOString(), ok: false }
      }
      if (!bridge) throw new Error('Jembatan Drive belum diisi di Pengaturan')
      const data = await exportBackup()
      const res = await putBackup(bridge, BACKUP_FILE, data)
      const info: SyncInfo = { at: res.updated || new Date().toISOString(), url: res.url, ok: true }
      setLastSync(info)
      return info
    } catch (e) {
      const info: SyncInfo = { at: new Date().toISOString(), ok: false, error: e instanceof Error ? e.message : String(e) }
      setLastSync(info)
      throw e
    }
  })()
  try {
    const info = await running
    return skipped ? null : info
  } finally {
    running = null
  }
}

// ---------- Sync otomatis setelah ada perubahan data ----------
let timer: ReturnType<typeof setTimeout> | null = null
let suspended = false

/** Dipanggil setiap kali data berubah. Sync berjalan sekali setelah jeda singkat. */
export function scheduleBackup(): void {
  if (suspended || typeof window === 'undefined') return
  if (timer) clearTimeout(timer)
  timer = setTimeout(flushBackup, AUTO_DELAY_MS)
}

function flushBackup() {
  if (!timer) return
  clearTimeout(timer)
  timer = null
  syncBackupToDrive({ auto: true }).catch(() => undefined) // status gagal tersimpan di getLastSync()
}

if (typeof document !== 'undefined') {
  // Kalau tab ditutup/diminimize sebelum jeda habis, langsung sync.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushBackup()
  })
}

/** Baca file backup dari Drive. */
export async function readDriveBackup(
  name: BackupName = BACKUP_FILE,
): Promise<{ data: BackupData; updated: string; url: string }> {
  const bridge = await getBridge()
  if (!bridge) throw new Error('Jembatan Drive belum diisi di Pengaturan')
  const res = await callBridge<{ content: string; updated: string; url: string }>(bridge, { action: 'backup_get', name })
  let data: BackupData
  try {
    data = JSON.parse(res.content)
  } catch {
    throw new Error('File backup di Drive rusak (bukan JSON)')
  }
  validateBackup(data)
  return { data, updated: res.updated, url: res.url }
}

export function validateBackup(data: unknown): asserts data is BackupData {
  const d = data as BackupData
  if (!d || !Array.isArray(d.postings)) throw new Error('File backup tidak valid (tidak ada data postingan)')
}

export function summarize(d: BackupData): string {
  return `${d.postings.length} postingan, ${d.items?.length ?? 0} item, ${d.images?.length ?? 0} gambar`
}

/**
 * GANTI seluruh data user dengan isi backup.
 * 1) Data saat ini disimpan dulu ke Drive (ziyafits-db-sebelum-restore.json) kalau jembatan ada.
 * 2) RPC restore_backup berjalan dalam 1 transaksi: gagal = tidak ada yang berubah.
 */
export async function restoreBackup(data: BackupData): Promise<{ postings: number; items: number; images: number }> {
  validateBackup(data)
  suspended = true
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  try {
    const bridge = await getBridge()
    if (bridge) {
      const current = await exportBackup()
      await putBackup(bridge, PRE_RESTORE_FILE, current)
    }
    const { data: res, error } = await supabase.rpc('restore_backup', { p_data: data })
    if (error) throw new Error(`Restore dibatalkan, database tidak berubah: ${error.message}`)
    suspended = false
    scheduleBackup() // file utama di Drive ikut diperbarui ke isi yang baru di-restore
    return res as { postings: number; items: number; images: number }
  } finally {
    suspended = false
  }
}
