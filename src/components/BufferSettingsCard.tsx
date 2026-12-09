import { useEffect, useState } from 'react'
import { useToast } from '../context/ToastContext'
import { fetchBufferChannels, fillBufferQueue, NOTIFICATION_SERVICES } from '../lib/buffer'
import { ACCOUNTS, channelAccount } from '../lib/accounts'
import { getSettings, saveSettings } from '../lib/db'
import type { BufferChannelCfg } from '../lib/types'

const SERVICE_LABEL: Record<string, string> = {
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  pinterest: 'Pinterest',
}

/** Pengaturan antrian Buffer: API key, channel tujuan, mode notifikasi, jumlah antrian. */
export default function BufferSettingsCard({ userId }: { userId: string }) {
  const { toast } = useToast()
  const [apiKey, setApiKey] = useState('')
  const [channels, setChannels] = useState<BufferChannelCfg[]>([])
  const [maxAhead, setMaxAhead] = useState('3')
  const [loadingCh, setLoadingCh] = useState(false)
  const [saving, setSaving] = useState(false)
  const [filling, setFilling] = useState(false)

  useEffect(() => {
    getSettings(userId)
      .then((s) => {
        setApiKey(s.buffer_api_key ?? '')
        setChannels(s.buffer_channels ?? [])
        setMaxAhead(String(s.buffer_max_ahead ?? 3))
      })
      .catch(() => {})
  }, [userId])

  async function loadChannels() {
    setLoadingCh(true)
    try {
      const r = await fetchBufferChannels(apiKey.trim() || undefined)
      const old = new Map(channels.map((c) => [c.id, c]))
      setChannels(
        r.channels
          .filter((c) => !c.isDisconnected)
          .map((c) => ({
            id: c.id,
            service: c.service,
            name: c.name,
            enabled: old.get(c.id)?.enabled ?? true,
            // Default: TikTok notifikasi (lagu & label AI dari HP), lainnya otomatis.
            notification: old.get(c.id)?.notification ?? c.service === 'tiktok',
            account: old.get(c.id)?.account ?? channelAccount({ name: c.name }),
          })),
      )
      toast(`${r.channels.length} channel ditemukan. Jangan lupa Simpan.`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal memuat channel', 'err')
    } finally {
      setLoadingCh(false)
    }
  }

  async function save() {
    const n = Math.max(1, Math.min(9, Math.floor(Number(maxAhead) || 3)))
    setSaving(true)
    try {
      await saveSettings(userId, {
        buffer_api_key: apiKey.trim() || null,
        buffer_channels: channels,
        buffer_max_ahead: n,
        ...(apiKey.trim() ? {} : { buffer_org_id: null }),
      })
      setMaxAhead(String(n))
      toast('Pengaturan Buffer disimpan')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan', 'err')
    } finally {
      setSaving(false)
    }
  }

  async function fillNow() {
    setFilling(true)
    try {
      const r = await fillBufferQueue()
      toast(`Antrian dicek: ${r.results.length} postingan baru dikirim ke Buffer`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal mengisi antrian', 'err')
    } finally {
      setFilling(false)
    }
  }

  const patch = (id: string, p: Partial<BufferChannelCfg>) =>
    setChannels((cs) => cs.map((c) => (c.id === id ? { ...c, ...p } : c)))

  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-bold text-gray-900">Jadwal posting lewat Buffer</h2>
        <p className="mt-1 text-sm text-gray-500">
          Postingan yang ditandai <strong>Siap posting</strong> dikirim otomatis ke antrian Buffer tiap jam, lalu
          Buffer menaruhnya di slot jadwal tiap channel. Channel bermode <strong>notifikasi</strong> mengingatkanmu
          lewat app Buffer di HP untuk posting sendiri (tambah lagu + label AI). Buat API key di{' '}
          <a href="https://developers.buffer.com/guides/authentication.html" target="_blank" rel="noreferrer" className="underline">
            panduan API key Buffer
          </a>
          .
        </p>
      </div>
      <div>
        <label className="label">API key Buffer</label>
        <input
          type="password"
          className="input font-mono text-xs"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          autoComplete="off"
        />
      </div>
      <button onClick={loadChannels} disabled={loadingCh || !apiKey.trim()} className="btn-secondary">
        {loadingCh ? 'Memuat…' : 'Muat channel dari Buffer'}
      </button>
      {channels.length > 0 && (
        <div className="space-y-2">
          {channels.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-gray-50 p-3 text-sm">
              <label className="flex items-center gap-2 font-medium text-gray-800">
                <input type="checkbox" checked={c.enabled} onChange={(e) => patch(c.id, { enabled: e.target.checked })} />
                {SERVICE_LABEL[c.service] ?? c.service} · {c.name}
              </label>
              <select
                className="input w-auto py-1 text-xs"
                value={channelAccount(c) ?? ''}
                onChange={(e) => patch(c.id, { account: e.target.value || null })}
                title="Akun tujuan channel ini"
              >
                <option value="">(akun belum dipilih)</option>
                {ACCOUNTS.map((a) => (
                  <option key={a} value={a}>
                    Akun @{a}
                  </option>
                ))}
              </select>
              {NOTIFICATION_SERVICES.includes(c.service) ? (
                <select
                  className="input w-auto py-1 text-xs"
                  value={c.notification ? 'notification' : 'automatic'}
                  onChange={(e) => patch(c.id, { notification: e.target.value === 'notification' })}
                >
                  <option value="notification">Notifikasi (posting dari HP)</option>
                  <option value="automatic">Otomatis</option>
                </select>
              ) : (
                <span className="text-xs text-gray-500">Otomatis</span>
              )}
            </div>
          ))}
        </div>
      )}
      <div>
        <label className="label">Maksimal postingan di antrian sekaligus</label>
        <input
          type="number"
          min={1}
          max={9}
          className="input w-28"
          value={maxAhead}
          onChange={(e) => setMaxAhead(e.target.value)}
        />
        <p className="mt-1 text-xs text-gray-400">
          Paket gratis Buffer menampung ±10 post terjadwal per channel, jadi antrian diisi sedikit demi sedikit.
          Satu postingan dikirim ke channel aktif milik akun tujuannya (dipilih per postingan); channel tanpa akun
          tidak dipakai.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={save} disabled={saving} className="btn-primary">
          {saving ? 'Menyimpan…' : 'Simpan'}
        </button>
        <button onClick={fillNow} disabled={filling} className="btn-secondary">
          {filling ? 'Mengisi…' : 'Isi antrian sekarang'}
        </button>
      </div>
    </div>
  )
}
