import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { createItem, createPosting, getSettings, listAllItems, listPostings, reserveFolderNumber, updatePosting } from '../lib/db'
import { buildMultiCaption, collshpName, padFolderLabel, todayISO } from '../lib/format'
import { renderLooksCarousel } from '../lib/carousel'
import { fetchGenerateImage, toJpeg, uploadToDrive, type DriveBridge } from '../lib/drive'
import {
  buildVariations,
  defaultVariationHook,
  productKey,
  RECAP_PREFIX,
  type Look,
  type VariationData,
  type VariationGroup,
} from '../lib/variations'
import { DEFAULT_HASHTAGS, DEFAULT_TITLE, type Item } from '../lib/types'
import CopyButton from '../components/CopyButton'

const MAX_LOOKS = 9

const STATUS_LABEL: Record<string, string> = { draft: 'Draft', generated: 'Siap posting', posted: 'Sudah tayang' }

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function lookTitle(l: Look): string {
  return l.posting.label || l.posting.tanggal
}

function hookText(h: string | null | undefined): string {
  return (h ?? '').replace(/\s*\|\s*/g, ' ').trim()
}

// ---------- Pembuat konten recap untuk 1 kelompok ----------
function RecapBuilder({
  group,
  bridge,
  hashtags,
  onCreated,
}: {
  group: VariationGroup
  bridge: DriveBridge | null
  hashtags: string
  onCreated: () => void
}) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [picked, setPicked] = useState<string[]>(() => group.looks.slice(0, MAX_LOOKS).map((l) => l.posting.id))
  const looks = useMemo(
    () => group.looks.filter((l) => picked.includes(l.posting.id)),
    [group.looks, picked],
  )
  const [hook, setHook] = useState(() => defaultVariationHook(group, Math.min(group.looks.length, MAX_LOOKS)))
  const [hookTouched, setHookTouched] = useState(false)
  useEffect(() => {
    if (!hookTouched) setHook(defaultVariationHook(group, looks.length))
  }, [looks.length, group, hookTouched])

  const [photos, setPhotos] = useState<Record<string, { blob: Blob; url: string }>>({})
  const [fetching, setFetching] = useState(false)
  const [slides, setSlides] = useState<{ blob: Blob; url: string }[]>([])
  const [rendering, setRendering] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedLabel, setSavedLabel] = useState('')

  useEffect(
    () => () => {
      Object.values(photos).forEach((p) => URL.revokeObjectURL(p.url))
      slides.forEach((s) => URL.revokeObjectURL(s.url))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  function setPhoto(postingId: string, blob: Blob) {
    setPhotos((prev) => {
      if (prev[postingId]) URL.revokeObjectURL(prev[postingId].url)
      return { ...prev, [postingId]: { blob, url: URL.createObjectURL(blob) } }
    })
  }

  function toggle(id: string) {
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= MAX_LOOKS) {
        toast(`Maksimal ${MAX_LOOKS} look per carousel`, 'err')
        return prev
      }
      // Jaga urutan sesuai urutan postingan.
      return group.looks.map((l) => l.posting.id).filter((x) => x === id || prev.includes(x))
    })
  }

  async function fetchFromDrive() {
    if (!bridge) return
    setFetching(true)
    let ok = 0
    const errors: string[] = []
    for (const l of looks) {
      if (photos[l.posting.id] || !l.posting.label) continue
      try {
        setPhoto(l.posting.id, await fetchGenerateImage(bridge, l.posting.label))
        ok++
      } catch (e) {
        errors.push(`${l.posting.label}: ${e instanceof Error ? e.message : 'gagal'}`)
      }
    }
    setFetching(false)
    if (errors.length) toast(errors[0] + (errors.length > 1 ? ` (+${errors.length - 1} lagi)` : ''), 'err')
    else if (ok) toast(`${ok} foto diambil dari Drive`)
  }

  const missing = looks.filter((l) => !photos[l.posting.id])
  const caption = useMemo(
    () =>
      buildMultiCaption(
        looks.map((l) => ({ label: hookText(l.posting.hook) || lookTitle(l), items: l.items })),
        hashtags,
        undefined,
        2,
      ),
    [looks, hashtags],
  )

  async function render() {
    if (looks.length < 2) {
      toast('Pilih minimal 2 look', 'err')
      return
    }
    if (missing.length) {
      toast(`Foto look ${missing.map(lookTitle).join(', ')} belum ada`, 'err')
      return
    }
    setRendering(true)
    try {
      const blobs = await renderLooksCarousel(
        looks.map((l) => photos[l.posting.id].blob),
        hook,
        looks.map((l) => l.items.map(collshpName)),
      )
      slides.forEach((s) => URL.revokeObjectURL(s.url))
      setSlides(blobs.map((blob) => ({ blob, url: URL.createObjectURL(blob) })))
      setSavedLabel('')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal membuat slide', 'err')
    } finally {
      setRendering(false)
    }
  }

  function slideName(prefix: string, i: number) {
    return `${prefix}-${i + 1}-${i === 0 ? 'sampul' : 'look'}.jpg`
  }

  async function share() {
    const prefix = savedLabel || 'variasi'
    const files = slides.map((s, i) => new File([s.blob], slideName(prefix, i), { type: 'image/jpeg' }))
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    if (nav.canShare && nav.canShare({ files })) {
      try {
        await navigator.share({ files })
      } catch {
        /* dibatalkan */
      }
    } else {
      slides.forEach((s, i) => downloadBlob(s.blob, slideName(prefix, i)))
    }
  }

  // Simpan sebagai postingan baru (label berikutnya) + slide ke Drive Generate/<label>.
  async function saveAsPosting() {
    if (!user || slides.length === 0) return
    setSaving(true)
    try {
      const label = padFolderLabel(await reserveFolderNumber(user.id))
      const p = await createPosting(user.id, {
        tanggal: todayISO(),
        label,
        hook,
        ref_nama: `${RECAP_PREFIX}${collshpName(group.core)} (${looks.map(lookTitle).join(', ')})`,
        catatan: DEFAULT_TITLE,
        caption_hashtags: hashtags,
        status: 'generated',
      })
      // Item unik dari semua look (nomor & link sama -> tidak perlu input collshp lagi).
      const seen = new Set<string>()
      const uniq: Item[] = []
      for (const l of looks) {
        for (const it of l.items) {
          const k = productKey(it)
          if (seen.has(k)) continue
          seen.add(k)
          uniq.push(it)
        }
      }
      let urutan = 1
      for (const it of uniq) {
        await createItem(user.id, {
          posting_id: p.id,
          urutan: urutan++,
          my_number: it.my_number,
          ref_code: it.ref_code,
          kategori: it.kategori,
          source_link: it.source_link,
          affiliate_link: it.affiliate_link,
        })
      }
      if (bridge) {
        const files = await Promise.all(
          slides.map(async (s, i) => ({ name: slideName(label, i), blob: await toJpeg(s.blob) })),
        )
        const { folderUrl } = await uploadToDrive(bridge, label, files)
        if (folderUrl) await updatePosting(p.id, { drive_url: folderUrl })
      }
      setSavedLabel(label)
      toast(`Postingan ${label} dibuat${bridge ? ' & slide tersimpan di Drive' : ''}`)
      onCreated()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan', 'err')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-3 space-y-3 border-t border-gray-100 pt-3">
      <div>
        <p className="label">1. Pilih look ({looks.length} dipilih)</p>
        <div className="space-y-2">
          {group.looks.map((l) => {
            const on = picked.includes(l.posting.id)
            const ph = photos[l.posting.id]
            return (
              <div key={l.posting.id} className={`flex items-center gap-2 rounded-lg p-2 ${on ? 'bg-brand-50' : 'bg-gray-50 opacity-60'}`}>
                <input type="checkbox" checked={on} onChange={() => toggle(l.posting.id)} className="h-4 w-4" />
                {ph ? (
                  <img src={ph.url} alt="" className="h-14 w-11 shrink-0 rounded object-cover" />
                ) : (
                  <div className="grid h-14 w-11 shrink-0 place-items-center rounded bg-white text-[10px] text-gray-400">
                    no foto
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-gray-800">{lookTitle(l)}</p>
                  <p className="truncate text-xs text-gray-500">{l.partners.map(collshpName).join(' · ') || '-'}</p>
                </div>
                {on && (
                  <label className="btn-secondary shrink-0 cursor-pointer px-2 text-xs">
                    {ph ? 'Ganti' : 'Pilih foto'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) setPhoto(l.posting.id, f)
                        e.target.value = ''
                      }}
                    />
                  </label>
                )}
              </div>
            )
          })}
        </div>
        {bridge ? (
          <button onClick={fetchFromDrive} disabled={fetching || missing.length === 0} className="btn-secondary mt-2 w-full text-sm">
            {fetching ? 'Mengambil dari Drive…' : missing.length ? `Ambil ${missing.length} foto dari Drive (Generates)` : 'Semua foto sudah ada'}
          </button>
        ) : (
          <p className="mt-2 text-xs text-gray-400">
            Jembatan Drive belum diatur di Pengaturan, jadi pilih foto tiap look secara manual.
          </p>
        )}
      </div>

      <div>
        <label className="label">2. Judul sampul ( | = ganti baris)</label>
        <input
          className="input"
          value={hook}
          onChange={(e) => {
            setHook(e.target.value)
            setHookTouched(true)
          }}
        />
      </div>

      <button onClick={render} disabled={rendering || looks.length < 2} className="btn-primary w-full">
        {rendering ? 'Membuat slide…' : `3. Buat carousel (${looks.length + 1} slide)`}
      </button>

      {slides.length > 0 && (
        <div className="space-y-3">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {slides.map((s, i) => (
              <img key={s.url} src={s.url} alt={`slide ${i + 1}`} className="h-48 shrink-0 rounded-lg border border-gray-100" />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={share} className="btn-secondary text-sm">
              Bagikan / unduh
            </button>
            <button onClick={saveAsPosting} disabled={saving || !!savedLabel} className="btn-primary text-sm">
              {saving ? 'Menyimpan…' : savedLabel ? `Tersimpan sebagai ${savedLabel}` : 'Simpan jadi postingan baru'}
            </button>
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="label mb-0">Caption</span>
              <CopyButton text={caption} label="Copy caption" className="btn-secondary text-xs" />
            </div>
            <pre className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-xs text-gray-700">{caption}</pre>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Halaman ----------
export default function VariationsPage() {
  const { user } = useAuth()
  const { toast } = useToast()
  const [data, setData] = useState<VariationData | null>(null)
  const [bridge, setBridge] = useState<DriveBridge | null>(null)
  const [hashtags, setHashtags] = useState(DEFAULT_HASHTAGS)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!user) return
    ;(async () => {
      try {
        const [postings, items, settings] = await Promise.all([listPostings(), listAllItems(), getSettings(user.id)])
        setData(buildVariations(postings, items))
        setHashtags(settings.default_hashtags || DEFAULT_HASHTAGS)
        setBridge(
          settings.drive_bridge_url && settings.drive_bridge_token
            ? { url: settings.drive_bridge_url, token: settings.drive_bridge_token }
            : null,
        )
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Gagal memuat data', 'err')
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, reload])

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">Variasi outfit</h1>
        {data && <span className="text-sm text-gray-400">{data.groups.length} produk dipakai ulang</span>}
      </div>
      <p className="mb-4 text-sm text-gray-500">
        Produk yang muncul di lebih dari 1 postingan, lengkap dengan gaya padu padannya. Pilih look-nya untuk
        bikin carousel "1 produk, banyak gaya" dari foto yang sudah ada, tanpa generate baru.
      </p>

      {!data ? (
        <p className="py-12 text-center text-gray-400">Memuat…</p>
      ) : (
        <div className="space-y-4">
          {data.twins.length > 0 && (
            <div className="card border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-semibold text-amber-800">Outfit kembar</p>
              <p className="mb-2 text-xs text-amber-700">
                Postingan ini memakai kombinasi produk yang persis sama. Bagus untuk posting ulang dengan hook lain,
                tapi hindari tayang berdekatan.
              </p>
              {data.twins.map((t) => (
                <p key={t.postings.map((p) => p.id).join()} className="text-xs text-amber-800">
                  {t.postings.map((p) => p.label).join(', ')}: {t.items.map(collshpName).join(' · ')}
                </p>
              ))}
            </div>
          )}

          {data.groups.length === 0 ? (
            <div className="card text-center text-sm text-gray-500">
              Belum ada produk yang dipakai di 2 postingan atau lebih. Saat menambah postingan, pakai lagi link produk
              lama (mis. celana yang sama dengan atasan berbeda), nanti otomatis muncul di sini.
            </div>
          ) : (
            data.groups.map((g) => {
              const open = openKey === g.key
              const posted = g.looks.filter((l) => l.posting.status === 'posted').length
              return (
                <div key={g.key} className="card p-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-brand-700">{collshpName(g.core)}</p>
                      <p className="text-xs text-gray-500">
                        {g.looks.length} gaya · {posted} sudah tayang
                      </p>
                    </div>
                    <button onClick={() => setOpenKey(open ? null : g.key)} className={open ? 'btn-secondary text-sm' : 'btn-primary text-sm'}>
                      {open ? 'Tutup' : 'Buat recap'}
                    </button>
                  </div>

                  {!open && (
                    <div className="mt-2 space-y-1">
                      {g.looks.map((l) => (
                        <Link
                          key={l.posting.id}
                          to={`/posting/${l.posting.id}`}
                          className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-gray-50"
                        >
                          <span className="w-10 shrink-0 font-semibold text-gray-800">{lookTitle(l)}</span>
                          <span className="min-w-0 flex-1 truncate text-gray-600">
                            {hookText(l.posting.hook) ? `${hookText(l.posting.hook)} · ` : ''}
                            {l.partners.map(collshpName).join(' · ') || 'tanpa pasangan'}
                          </span>
                          <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-500">
                            {STATUS_LABEL[l.posting.status] ?? l.posting.status}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}

                  {open && (
                    <RecapBuilder group={g} bridge={bridge} hashtags={hashtags} onCreated={() => setReload((n) => n + 1)} />
                  )}
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
