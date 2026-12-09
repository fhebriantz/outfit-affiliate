import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import {
  createItem,
  createPosting,
  getPosting,
  getSettings,
  listAllItems,
  listItems,
  listPostings,
  reserveFolderNumber,
  reserveNumbers,
  updateItem,
  updatePosting,
} from '../lib/db'
import { copyImageToPosting, imagePublicUrl, listImages } from '../lib/images'
import type { Item, Posting, PostingImage } from '../lib/types'
import { DEFAULT_HASHTAGS, DEFAULT_KATEGORI, DEFAULT_TITLE } from '../lib/types'
import {
  buildCaption,
  buildSourceBulk,
  collshpName,
  padFolderLabel,
  parseBulkLinks,
  todayISO,
} from '../lib/format'
import {
  canonicalShopeeUrl,
  expandSourceLink,
  findExistingByKey,
  parseShopeeKey,
  resolveAffiliateLinks,
} from '../lib/shopee'
import { PROMPT_TRYON, PROMPT_UPSCALE, promptVideoFullBody, promptVideoMedium } from '../lib/prompts'
import { renderCarouselInBrowser } from '../lib/carousel'
import { toJpeg, uploadToDrive, type DriveBridge } from '../lib/drive'
import CopyButton from '../components/CopyButton'
import ImageGallery from '../components/ImageGallery'
import BufferPanel from '../components/BufferPanel'
import VideoDriveCard from '../components/VideoDriveCard'
import AccountSelect from '../components/AccountSelect'
import { accountOf, baseAccount, DEFAULT_ACCOUNT, loadBaseAccounts, usesDrive, type Account, type BaseAccountMap } from '../lib/accounts'
import { uploadBufferSlides } from '../lib/bufferMedia'

const STEPS = [
  'Produk',
  'Foto produk',
  'Try-on Canva',
  'Upscale',
  'Sampul & katalog',
  'Collshp & caption',
  'Video (opsional)',
  'Selesai',
]

const KATEGORI_UTAMA = ['hijab', 'atasan', 'celana', 'rok', 'dress', 'outer', 'tas', 'sepatu']

interface Row {
  kategori: string
  link: string
}

// ---------- Komponen kecil ----------
function PromptBox({ title, text }: { title: string; text: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="label mb-0">{title}</span>
        <CopyButton text={text} label="Copy prompt" />
      </div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
        {text}
      </pre>
    </div>
  )
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal space-y-1.5 pl-5 text-sm text-gray-700">{children}</ol>
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="btn-primary text-sm">
      {children}
    </a>
  )
}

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

// ---------- Halaman ----------
export default function WizardPage() {
  const { id } = useParams<{ id: string }>()
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  const { toast } = useToast()
  const navigate = useNavigate()

  const step = id ? Math.min(Math.max(Number(params.get('step')) || 1, 1), STEPS.length) : 1

  const [posting, setPosting] = useState<Posting | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [allItems, setAllItems] = useState<Item[]>([])
  const [postingLabels, setPostingLabels] = useState<Record<string, string>>({})
  const [batchPostings, setBatchPostings] = useState<Posting[]>([])
  const [batchImages, setBatchImages] = useState<(PostingImage & { fromLabel: string })[]>([])
  const [galleryKey, setGalleryKey] = useState(0)
  const [copyingImg, setCopyingImg] = useState<string | null>(null)
  const [presets, setPresets] = useState<string[]>(DEFAULT_KATEGORI)
  const [defaultHashtags, setDefaultHashtags] = useState(DEFAULT_HASHTAGS)
  const [loading, setLoading] = useState(Boolean(id))

  // Langkah 1
  const [rows, setRows] = useState<Row[]>([
    { kategori: 'atasan', link: '' },
    { kategori: 'celana', link: '' },
  ])
  const [saving, setSaving] = useState(false)

  // Langkah 3
  const [bases, setBases] = useState<string[]>([])
  const [baseIdx, setBaseIdx] = useState<number | null>(null)
  const [productImages, setProductImages] = useState<PostingImage[]>([])

  // Langkah 5
  const [upscale, setUpscale] = useState<File | null>(null)
  const [upscaleUrl, setUpscaleUrl] = useState('')
  const [slides, setSlides] = useState<{ blob: Blob; url: string }[]>([])
  const [rendering, setRendering] = useState(false)
  const [bridge, setBridge] = useState<DriveBridge | null>(null)
  const [driveSaving, setDriveSaving] = useState(false)
  const [driveDone, setDriveDone] = useState(false)
  const [bufferSaving, setBufferSaving] = useState(false)
  const [bufferDone, setBufferDone] = useState(false)
  const [newAccount, setNewAccount] = useState<Account>(DEFAULT_ACCOUNT)
  const [baseMap, setBaseMap] = useState<BaseAccountMap>({})
  const [showAllBases, setShowAllBases] = useState(false)
  const account = accountOf(posting)

  // Langkah 6
  const [affPaste, setAffPaste] = useState('')
  const [applyingAff, setApplyingAff] = useState(false)

  // Langkah 7
  const [hasBag, setHasBag] = useState(false)

  const kategoriOptions = useMemo(() => {
    const out: string[] = []
    for (const k of [...KATEGORI_UTAMA, ...presets]) {
      const v = k.trim().toLowerCase()
      if (v && !out.includes(v)) out.push(v)
    }
    return out
  }, [presets])

  async function load() {
    if (!user) return
    try {
      const [settings, all, posts] = await Promise.all([getSettings(user.id), listAllItems(), listPostings()])
      setPresets(settings.kategori_presets)
      setDefaultHashtags(settings.default_hashtags)
      setBridge(
        settings.drive_bridge_url && settings.drive_bridge_token
          ? { url: settings.drive_bridge_url, token: settings.drive_bridge_token }
          : null,
      )
      setAllItems(all)
      setPostingLabels(Object.fromEntries(posts.map((x) => [x.id, x.label || x.tanggal])))
      if (id) {
        const [p, its] = await Promise.all([getPosting(id), listItems(id)])
        setPosting(p)
        setItems(its)
        setBatchPostings(
          p.batch_id
            ? posts
                .filter((x) => x.batch_id === p.batch_id && !x.archived_at)
                .sort((a, b) => (a.label ?? '').localeCompare(b.label ?? '', undefined, { numeric: true }))
            : [],
        )
        // Buka langsung di langkah terakhir kalau URL tidak menyebut langkah.
        if (!params.get('step') && p.wizard_step && p.wizard_step > 1)
          setParams({ step: String(p.wizard_step) }, { replace: true })
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal memuat data', 'err')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.id])

  useEffect(() => {
    loadBaseAccounts().then(setBaseMap)
  }, [])

  useEffect(() => {
    fetch('/base/manifest.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => setBases(Array.isArray(list) ? list : []))
      .catch(() => setBases([]))
  }, [])

  useEffect(() => {
    if (step === 3 && posting) listImages(posting.id).then(setProductImages).catch(() => {})
  }, [step, posting])

  // Langkah 2 (batch): foto produk yang sudah diupload di postingan lain dalam batch.
  useEffect(() => {
    if (step !== 2 || !posting) return
    const others = batchPostings.filter((b) => b.id !== posting.id)
    if (others.length === 0) return
    Promise.all(others.map((b) => listImages(b.id).then((imgs) => imgs.map((im) => ({ ...im, fromLabel: b.label ?? '' })))))
      .then((lists) => setBatchImages(lists.flat()))
      .catch(() => {})
  }, [step, posting, batchPostings])

  // Simpan langkah terakhir supaya bisa dilanjutkan nanti (dari antrian batch / HP lain).
  useEffect(() => {
    if (!posting || !id) return
    if (posting.wizard_step === step) return
    setPosting((p) => (p ? { ...p, wizard_step: step } : p))
    updatePosting(posting.id, { wizard_step: step }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, posting?.id])

  useEffect(() => {
    if (!upscale) {
      setUpscaleUrl('')
      return
    }
    const url = URL.createObjectURL(upscale)
    setUpscaleUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [upscale])

  useEffect(() => () => slides.forEach((s) => URL.revokeObjectURL(s.url)), [slides])

  const sortedItems = useMemo(() => items.slice().sort((a, b) => a.urutan - b.urutan), [items])
  const label = posting?.label ?? ''
  // Produk yang sudah pernah dipakai di postingan lain dianggap SUDAH diinput ke
  // collshp (walau link affiliate-nya belum ditempel ke app), jadi tidak ikut disalin lagi.
  const earlierUse = useMemo(() => {
    const map: Record<string, string> = {}
    if (!posting) return map
    // Postingan satu batch dihitung bersama (collshp-nya di halaman antrian).
    const same = new Set([posting.id, ...batchPostings.map((b) => b.id)])
    for (const it of items) {
      const key = parseShopeeKey(it.source_link)
      const other = allItems.find(
        (o) =>
          !same.has(o.posting_id) &&
          (o.my_number === it.my_number || (key !== null && parseShopeeKey(o.source_link) === key)),
      )
      if (other) map[it.id] = postingLabels[other.posting_id] ?? 'postingan lain'
    }
    return map
  }, [items, allItems, posting, postingLabels, batchPostings])
  const reusedItems = sortedItems.filter((it) => earlierUse[it.id])
  const pendingItems = sortedItems.filter(
    (it) => !(it.affiliate_link ?? '').trim() && !earlierUse[it.id],
  )
  const namesBulk = pendingItems.map(collshpName).join('\n')
  const linksBulk = buildSourceBulk(pendingItems, { onlyPending: false })
  const hashtags = posting?.caption_hashtags ?? defaultHashtags
  const caption = buildCaption(items, hashtags, posting?.catatan ?? '')

  const batchUrl = posting?.batch_id ? `/batch/${posting.batch_id}` : ''
  const nextInBatch = useMemo(() => {
    if (!posting) return null
    const idx = batchPostings.findIndex((b) => b.id === posting.id)
    const after = [...batchPostings.slice(idx + 1), ...batchPostings.slice(0, Math.max(idx, 0))]
    return after.find((b) => b.id !== posting.id && b.status !== 'posted') ?? null
  }, [batchPostings, posting])

  async function pakaiFotoBatch(im: PostingImage) {
    if (!posting) return
    setCopyingImg(im.id)
    try {
      await copyImageToPosting(posting.user_id, posting.id, im)
      setGalleryKey((k) => k + 1)
      toast('Foto ditambahkan')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyalin foto', 'err')
    } finally {
      setCopyingImg(null)
    }
  }

  function goStep(n: number) {
    if (!posting) return
    setParams({ step: String(n) })
    window.scrollTo({ top: 0 })
  }

  async function savePosting(patch: Partial<Posting>) {
    if (!posting) return
    setPosting({ ...posting, ...patch })
    try {
      await updatePosting(posting.id, patch)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan', 'err')
    }
  }

  // ---------- Langkah 1: buat postingan + item ----------
  async function saveProducts() {
    if (!user) return
    const filled = rows
      .map((r) => ({ kategori: r.kategori.trim().toLowerCase(), link: r.link.trim() }))
      .filter((r) => r.link)
    if (filled.length === 0) {
      toast('Isi minimal 1 link produk', 'err')
      return
    }
    setSaving(true)
    try {
      let p = posting
      if (!p) {
        p = await createPosting(user.id, {
          tanggal: todayISO(),
          label: padFolderLabel(await reserveFolderNumber(user.id)),
          catatan: DEFAULT_TITLE,
          status: 'draft',
          account: newAccount,
        })
      }
      const pool = [...allItems]
      let urutan = items.reduce((m, it) => Math.max(m, it.urutan), 0) + 1
      const created: Item[] = []
      let reused = 0
      for (const r of filled) {
        const expanded = await expandSourceLink(r.link)
        const key = parseShopeeKey(expanded)
        const source = canonicalShopeeUrl(expanded) ?? expanded
        const ex = key ? findExistingByKey(pool, key, '') : null
        let myNumber: number
        let affiliate: string | null = null
        if (ex) {
          myNumber = ex.my_number
          affiliate = (ex.affiliate_link ?? '').trim() ? ex.affiliate_link : null
          reused++
        } else {
          myNumber = await reserveNumbers(user.id, 1)
        }
        const item = await createItem(user.id, {
          posting_id: p.id,
          urutan: urutan++,
          my_number: myNumber,
          kategori: r.kategori || (ex?.kategori ?? ''),
          source_link: source,
          affiliate_link: affiliate,
        })
        created.push(item)
        pool.push(item)
      }
      toast(`${created.length} produk disimpan${reused ? ` (${reused} produk lama dipakai ulang)` : ''}`)
      setRows([{ kategori: 'atasan', link: '' }])
      if (!posting) {
        navigate(`/tambah/${p.id}?step=1`, { replace: true })
      } else {
        setItems((prev) => [...prev, ...created])
        setAllItems(pool)
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan produk', 'err')
    } finally {
      setSaving(false)
    }
  }

  // ---------- Langkah 5: render sampul & katalog ----------
  async function renderSlides() {
    if (!upscale) {
      toast('Pilih dulu foto hasil upscale', 'err')
      return
    }
    setRendering(true)
    try {
      const lines = sortedItems.map(collshpName)
      const blobs = await renderCarouselInBrowser(upscale, posting?.hook ?? '', lines, accountOf(posting))
      slides.forEach((s) => URL.revokeObjectURL(s.url))
      setSlides(blobs.map((blob) => ({ blob, url: URL.createObjectURL(blob) })))
      if (posting && posting.status === 'draft') savePosting({ status: 'generated' })
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal membuat slide', 'err')
    } finally {
      setRendering(false)
    }
  }

  const slideFiles = useMemo(() => {
    const out: { name: string; blob: Blob }[] = []
    if (slides[0]) out.push({ name: `${label}-1-sampul.jpg`, blob: slides[0].blob })
    if (slides[1]) out.push({ name: `${label}-2-katalog.jpg`, blob: slides[1].blob })
    return out
  }, [slides, label])

  function upscaleFileName(): string {
    const ext = upscale?.type === 'image/png' ? 'png' : 'jpg'
    return `${label}.${ext}`
  }

  async function saveToDrive() {
    if (!bridge || !upscale || slides.length < 2 || !label) return
    setDriveSaving(true)
    try {
      const { folderUrl } = await uploadToDrive(bridge, label, slideFiles)
      await uploadToDrive(bridge, label, [{ name: `${label}.jpg`, blob: await toJpeg(upscale) }], 'generates')
      if (folderUrl) await savePosting({ drive_url: folderUrl })
      setDriveDone(true)
      toast('Tersimpan di Google Drive')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan ke Drive', 'err')
    } finally {
      setDriveSaving(false)
    }
  }

  async function saveToBuffer() {
    if (!user || !upscale || slides.length < 2 || !label) return
    setBufferSaving(true)
    try {
      await uploadBufferSlides(user.id, label, slideFiles)
      if (posting?.buffer_media !== 'carousel') await savePosting({ buffer_media: 'carousel' })
      setBufferDone(true)
      toast(`Sampul & katalog siap dikirim ke Buffer (@${account})`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal menyimpan untuk Buffer', 'err')
    } finally {
      setBufferSaving(false)
    }
  }

  async function shareSlides() {
    const files = slideFiles.map((f) => new File([f.blob], f.name, { type: 'image/jpeg' }))
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    if (nav.canShare && nav.canShare({ files })) {
      try {
        await navigator.share({ files })
      } catch {
        /* dibatalkan */
      }
    } else {
      slideFiles.forEach((f) => downloadBlob(f.blob, f.name))
    }
  }

  // ---------- Langkah 6: pasang link affiliate ----------
  async function applyAffiliate() {
    const links = parseBulkLinks(affPaste)
    if (links.length === 0) {
      toast('Tidak ada link terdeteksi', 'err')
      return
    }
    if (pendingItems.length === 0) {
      toast('Tidak ada produk baru yang menunggu link affiliate', 'err')
      return
    }
    setApplyingAff(true)
    try {
      const { byKey } = await resolveAffiliateLinks(links)
      const assign = new Map<string, string>()
      const used = new Set<string>()
      for (const it of pendingItems) {
        const key = parseShopeeKey(it.source_link)
        if (key && byKey.has(key)) {
          assign.set(it.id, byKey.get(key)!)
          used.add(byKey.get(key)!)
        }
      }
      // Cadangan: sisa link dipasang berurutan sesuai daftar nama.
      const leftLinks = links.filter((l) => !used.has(l))
      const leftItems = pendingItems.filter((it) => !assign.has(it.id))
      for (let i = 0; i < Math.min(leftLinks.length, leftItems.length); i++)
        assign.set(leftItems[i].id, leftLinks[i])
      await Promise.all([...assign].map(([itemId, link]) => updateItem(itemId, { affiliate_link: link })))
      setItems((prev) =>
        prev.map((it) => (assign.has(it.id) ? { ...it, affiliate_link: assign.get(it.id)! } : it)),
      )
      setAffPaste('')
      toast(`${assign.size} link affiliate terpasang`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal memasang link', 'err')
    } finally {
      setApplyingAff(false)
    }
  }

  // ---------- Render ----------
  if (loading) return <p className="py-12 text-center text-gray-400">Memuat…</p>
  if (id && !posting) return <p className="py-12 text-center text-gray-400">Postingan tidak ditemukan.</p>

  const canNext = step < STEPS.length && (step !== 1 || items.length > 0)

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button onClick={() => navigate(batchUrl || '/')} className="btn-ghost">
          ← {batchUrl ? 'Antrian batch' : 'Kembali'}
        </button>
        <div className="text-right">
          <h1 className="text-lg font-bold text-gray-900">
            {posting ? `Postingan ${label}` : 'Tambah postingan'}
          </h1>
          {posting && (
            <Link to={`/posting/${posting.id}`} className="text-xs text-sec-700 hover:underline">
              Buka halaman edit lengkap ↗
            </Link>
          )}
        </div>
      </div>

      {/* Progres */}
      <div className="card p-3">
        <p className="text-xs font-semibold text-gray-500">
          Langkah {step} dari {STEPS.length} · <span className="text-gray-900">{STEPS[step - 1]}</span>
        </p>
        <div className="mt-2 flex gap-1">
          {STEPS.map((s, i) => (
            <button
              key={s}
              onClick={() => goStep(i + 1)}
              disabled={!posting}
              title={s}
              className={
                'h-2 flex-1 rounded-full transition ' +
                (i + 1 < step ? 'bg-brand-400' : i + 1 === step ? 'bg-brand-600' : 'bg-gray-200')
              }
            />
          ))}
        </div>
      </div>

      {/* ---------- 1. Produk ---------- */}
      {step === 1 && (
        <section className="card space-y-3">
          <h2 className="text-lg font-bold text-gray-900">1. Link produk Shopee</h2>
          <p className="text-sm text-gray-600">
            Tempel link produk Shopee (link biasa / s.shopee boleh) dan pilih kategorinya. Nomor katalog
            dibuat otomatis; produk yang pernah dipakai otomatis memakai nomor lamanya.
          </p>
          <AccountSelect
            value={posting ? account : newAccount}
            onChange={(a) => (posting ? savePosting({ account: a }) : setNewAccount(a))}
          />

          {sortedItems.length > 0 && (
            <div className="rounded-lg bg-gray-50 p-3">
              <p className="label">Sudah tersimpan</p>
              <ul className="space-y-1 text-sm">
                {sortedItems.map((it) => (
                  <li key={it.id} className="flex justify-between gap-2">
                    <span className="font-semibold text-gray-900">{collshpName(it)}</span>
                    <span className="text-xs text-gray-400">
                      {earlierUse[it.id] ? `sudah ada (postingan ${earlierUse[it.id]})` : 'produk baru'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="flex gap-2">
                <select
                  className="input w-32 shrink-0"
                  value={r.kategori}
                  onChange={(e) =>
                    setRows((prev) => prev.map((x, j) => (j === i ? { ...x, kategori: e.target.value } : x)))
                  }
                >
                  {kategoriOptions.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                <input
                  className="input"
                  value={r.link}
                  placeholder="https://s.shopee.co.id/..."
                  onChange={(e) =>
                    setRows((prev) => prev.map((x, j) => (j === i ? { ...x, link: e.target.value } : x)))
                  }
                />
                {rows.length > 1 && (
                  <button
                    onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                    className="btn-ghost px-2 text-red-600"
                    title="Hapus baris"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              onClick={() => setRows((prev) => [...prev, { kategori: 'tas', link: '' }])}
              className="btn-secondary"
            >
              + Tambah baris
            </button>
            <button onClick={saveProducts} disabled={saving} className="btn-primary">
              {saving ? 'Menyimpan…' : posting ? 'Simpan produk tambahan' : 'Buat postingan'}
            </button>
          </div>
          <p className="text-xs text-gray-400">Urutan disarankan: hijab, atasan, celana/rok, tas.</p>
        </section>
      )}

      {/* ---------- 2. Foto produk ---------- */}
      {step === 2 && posting && (
        <section className="card space-y-3">
          <h2 className="text-lg font-bold text-gray-900">2. Foto produk</h2>
          <Steps>
            <li>Screenshot foto produk di Shopee (satu per produk).</li>
            <li>
              <strong>Crop</strong> supaya hanya foto produknya saja: tanpa tag/bar harga, tombol, status
              bar, atau tulisan Shopee. Hangtag di baju sebaiknya ikut dibuang.
            </li>
            <li>Upload di bawah (bisa juga Ctrl+V). Foto ini nanti dipakai sebagai referensi try-on.</li>
          </Steps>
          <ImageGallery key={galleryKey} postingId={posting.id} userId={posting.user_id} />
          {batchImages.length > 0 && (
            <div className="space-y-2 border-t border-gray-100 pt-3">
              <p className="label mb-0">Foto dari postingan lain di batch ini</p>
              <p className="text-xs text-gray-500">
                Produk yang sama sudah difoto? Ketuk “Pakai” supaya tidak perlu upload ulang.
              </p>
              <div className="flex flex-wrap gap-2">
                {batchImages.map((im) => (
                  <div key={im.id} className="w-20 space-y-1">
                    <img
                      src={imagePublicUrl(im.path)}
                      alt=""
                      className="h-20 w-20 rounded-lg object-cover ring-1 ring-gray-200"
                    />
                    <button
                      onClick={() => pakaiFotoBatch(im)}
                      disabled={copyingImg === im.id}
                      className="btn-secondary w-full px-1 py-1 text-[11px]"
                      title={`Dari postingan ${im.fromLabel}`}
                    >
                      {copyingImg === im.id ? '…' : `Pakai (${im.fromLabel})`}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ---------- 3. Try-on Canva ---------- */}
      {step === 3 && posting && (
        <section className="card space-y-4">
          <h2 className="text-lg font-bold text-gray-900">3. Try-on di Canva AI</h2>
          <Steps>
            <li>Pilih gambar dasar (base) Ziya di bawah, lalu unduh.</li>
            <li>Buka Canva AI, upload base + semua foto produk (base diupload paling awal).</li>
            <li>Copy prompt di bawah, tempel, lalu generate <strong>1 kali saja</strong>.</li>
            <li>Unduh hasil yang paling bagus, simpan untuk langkah upscale.</li>
          </Steps>

          <div>
            <p className="label">
              Gambar dasar @{account} {baseIdx !== null ? `(Base ${baseIdx + 1} dipilih)` : ''}
            </p>
            <label className="mb-1 flex items-center gap-2 text-xs text-gray-600">
              <input type="checkbox" checked={showAllBases} onChange={(e) => setShowAllBases(e.target.checked)} />
              Tampilkan base semua akun
            </label>
            <div className="grid max-h-80 grid-cols-4 gap-2 overflow-auto sm:grid-cols-6">
              {bases
                .map((name, i) => ({ name, i }))
                .filter(({ name }) => showAllBases || baseAccount(name, baseMap) === account)
                .map(({ name, i }) => (
                <button
                  key={name}
                  onClick={() => setBaseIdx(i)}
                  title={name}
                  className={
                    'relative overflow-hidden rounded-lg ' +
                    (baseIdx === i ? 'ring-4 ring-brand-500' : 'ring-1 ring-gray-200')
                  }
                >
                  <img
                    src={`/base/${encodeURIComponent(name)}`}
                    alt={name}
                    loading="lazy"
                    className="aspect-[3/4] w-full object-cover"
                  />
                  <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-bold text-white">
                    {i + 1}
                  </span>
                </button>
              ))}
            </div>
            {baseIdx !== null && (
              <a
                href={`/base/${encodeURIComponent(bases[baseIdx])}`}
                download={bases[baseIdx]}
                className="btn-secondary mt-2"
              >
                Unduh Base {baseIdx + 1}
              </a>
            )}
          </div>

          <div>
            <p className="label">Foto produk ({productImages.length})</p>
            {productImages.length === 0 ? (
              <p className="text-sm text-amber-600">
                Belum ada foto produk.{' '}
                <button className="underline" onClick={() => goStep(2)}>
                  Upload dulu di langkah 2
                </button>
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {productImages.map((im) => (
                  <a key={im.id} href={imagePublicUrl(im.path)} target="_blank" rel="noreferrer">
                    <img
                      src={imagePublicUrl(im.path)}
                      alt=""
                      className="h-20 w-20 rounded-lg object-cover ring-1 ring-gray-200"
                    />
                  </a>
                ))}
              </div>
            )}
            <p className="mt-1 text-xs text-gray-400">Klik foto untuk membuka ukuran penuh lalu simpan.</p>
          </div>

          <PromptBox title="Prompt try-on (Canva)" text={PROMPT_TRYON} />
          <ExtLink href="https://www.canva.com/ai">Buka Canva AI ↗</ExtLink>
        </section>
      )}

      {/* ---------- 4. Upscale ---------- */}
      {step === 4 && posting && (
        <section className="card space-y-4">
          <h2 className="text-lg font-bold text-gray-900">4. Upscale di ChatGPT</h2>
          <Steps>
            <li>Buka ChatGPT, upload foto hasil try-on Canva.</li>
            <li>Copy prompt di bawah, tempel, kirim.</li>
            <li>Unduh hasil upscale (ini foto final untuk sampul, katalog, dan video).</li>
          </Steps>
          <PromptBox title="Prompt upscale (ChatGPT)" text={PROMPT_UPSCALE} />
          <ExtLink href="https://chatgpt.com/">Buka ChatGPT ↗</ExtLink>
        </section>
      )}

      {/* ---------- 5. Sampul & katalog ---------- */}
      {step === 5 && posting && (
        <section className="card space-y-4">
          <h2 className="text-lg font-bold text-gray-900">5. Sampul &amp; katalog</h2>
          <div>
            <label className="label">Foto hasil upscale</label>
            <input
              type="file"
              accept="image/*"
              className="input"
              onChange={(e) => {
                setUpscale(e.target.files?.[0] ?? null)
                setSlides([])
                setDriveDone(false)
                setBufferDone(false)
              }}
            />
            <p className="mt-1 text-xs text-gray-400">
              Diproses di browser ini saja (tidak diupload ke mana pun).
            </p>
          </div>
          <div>
            <label className="label">Judul sampul (hook)</label>
            <input
              className="input"
              value={posting.hook ?? ''}
              onChange={(e) => setPosting({ ...posting, hook: e.target.value })}
              onBlur={(e) => savePosting({ hook: e.target.value.trim() || null })}
              placeholder="GRWM|Pizza Tee x Wide Pants"
            />
            <p className="mt-1 text-xs text-gray-400">
              Tanda | = ganti baris. Pendek saja (2 baris). Sampul tanpa watermark; tambahkan -{account}- di
              TikTok.
            </p>
          </div>
          <div>
            <p className="label">Isi katalog</p>
            <pre className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
              {sortedItems.map(collshpName).join('\n') || '(belum ada produk)'}
            </pre>
          </div>
          <button onClick={renderSlides} disabled={rendering || !upscale} className="btn-primary w-full">
            {rendering ? 'Membuat…' : 'Buat sampul & katalog'}
          </button>

          {(upscaleUrl || slides.length > 0) && (
            <div className="grid grid-cols-3 gap-2">
              {slides.map((s, i) => (
                <div key={s.url} className="space-y-1">
                  <img src={s.url} alt="" className="w-full rounded-lg ring-1 ring-gray-200" />
                  <button
                    onClick={() => downloadBlob(s.blob, slideFiles[i].name)}
                    className="btn-secondary w-full text-xs"
                  >
                    Unduh {i === 0 ? 'sampul' : 'katalog'}
                  </button>
                </div>
              ))}
              {upscale && upscaleUrl && (
                <div className="space-y-1">
                  <img src={upscaleUrl} alt="" className="w-full rounded-lg ring-1 ring-gray-200" />
                  <button
                    onClick={() => downloadBlob(upscale, upscaleFileName())}
                    className="btn-secondary w-full text-xs"
                  >
                    Unduh {upscaleFileName()}
                  </button>
                </div>
              )}
            </div>
          )}
          {slides.length > 0 && (
            <>
              <button onClick={shareSlides} className="btn-secondary w-full">
                Simpan / bagikan 2 slide sekaligus
              </button>
              {!usesDrive(account) && (
                <div className="space-y-2 rounded-lg bg-sec-50 p-3 text-sm text-gray-700">
                  <p className="font-semibold">Kirim ke Buffer @{account} (tanpa Drive)</p>
                  <p className="text-xs text-gray-600">
                    {label}-1-sampul.jpg dan {label}-2-katalog.jpg disimpan sementara, lalu dikirim ke channel
                    @{account} lewat antrian Buffer di langkah 8. File dihapus otomatis setelah terkirim.
                  </p>
                  <button
                    onClick={saveToBuffer}
                    disabled={bufferSaving || bufferDone}
                    className="btn-primary w-full"
                  >
                    {bufferSaving ? 'Mengupload…' : bufferDone ? '✓ Siap dikirim ke Buffer' : 'Simpan untuk Buffer'}
                  </button>
                </div>
              )}
              {usesDrive(account) && (
              <div className="space-y-2 rounded-lg bg-sec-50 p-3 text-sm text-gray-700">
                <p className="font-semibold">Simpan ke Google Drive</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  <li>
                    <strong>Generate/{label}</strong>: {label}-1-sampul.jpg, {label}-2-katalog.jpg
                  </li>
                  <li>
                    <strong>Generates</strong>: {label}.jpg (foto upscale)
                  </li>
                </ul>
                {bridge ? (
                  <button
                    onClick={saveToDrive}
                    disabled={driveSaving || driveDone}
                    className="btn-primary w-full"
                  >
                    {driveSaving ? 'Mengupload…' : driveDone ? '✓ Tersimpan di Drive' : 'Simpan ke Drive otomatis'}
                  </button>
                ) : (
                  <p className="text-xs text-gray-500">
                    Simpan otomatis belum aktif: isi URL &amp; token Apps Script di{' '}
                    <Link to="/settings" className="underline">
                      Pengaturan
                    </Link>
                    . Sementara ini, unduh lalu upload manual ke folder di atas.
                  </p>
                )}
              </div>
              )}
            </>
          )}
          <div>
            <label className="label">Link folder Drive postingan ini (opsional)</label>
            <input
              key={posting.drive_url ?? ''}
              type="url"
              className="input"
              placeholder="https://drive.google.com/drive/folders/..."
              defaultValue={/^https?:\/\//.test(posting.drive_url ?? '') ? posting.drive_url ?? '' : ''}
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v && v !== posting.drive_url) savePosting({ drive_url: v })
              }}
            />
          </div>
        </section>
      )}

      {/* ---------- 6. Collshp & caption ---------- */}
      {step === 6 && posting && (
        <section className="card space-y-4">
          <h2 className="text-lg font-bold text-gray-900">6. Collshp &amp; caption</h2>
          {reusedItems.length > 0 && (
            <div className="rounded-lg bg-sec-50 p-3 text-sm text-gray-700">
              <p className="font-semibold">Sudah pernah diinput ke collshp (tidak perlu diinput lagi):</p>
              <ul className="mt-1 space-y-0.5">
                {reusedItems.map((it) => (
                  <li key={it.id}>
                    {collshpName(it)} <span className="text-xs text-gray-500">· dari postingan {earlierUse[it.id]}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {batchUrl ? (
            <p className="rounded-lg bg-sec-50 p-3 text-sm text-gray-700">
              Postingan ini bagian dari batch: produk baru diinput ke collshp <strong>sekali untuk semua</strong>{' '}
              di{' '}
              <Link to={batchUrl} className="font-semibold underline">
                halaman antrian batch
              </Link>
              .
            </p>
          ) : pendingItems.length > 0 ? (
            <>
              <Steps>
                <li>Masukkan produk baru ke collshp: nama persis seperti di bawah, link sesuai urutan.</li>
                <li>Copy link affiliate yang didapat, tempel di kotak paling bawah.</li>
              </Steps>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="label mb-0">Nama produk ({pendingItems.length})</span>
                  <CopyButton text={namesBulk} label="Copy nama" />
                </div>
                <pre className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
                  {namesBulk}
                </pre>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="label mb-0">Link sumber</span>
                  <CopyButton text={linksBulk} label="Copy link" />
                </div>
                <pre className="overflow-auto whitespace-pre rounded-lg bg-gray-50 p-3 text-xs text-gray-700">
                  {linksBulk}
                </pre>
              </div>
              <div className="space-y-2">
                <label className="label">Tempel link affiliate (urutan bebas)</label>
                <textarea
                  className="input min-h-[80px] font-mono text-xs"
                  value={affPaste}
                  onChange={(e) => setAffPaste(e.target.value)}
                  placeholder={'https://s.shopee.co.id/aaa\nhttps://s.shopee.co.id/bbb'}
                />
                <button
                  onClick={applyAffiliate}
                  disabled={applyingAff || !affPaste.trim()}
                  className="btn-secondary w-full"
                >
                  {applyingAff ? 'Mencocokkan…' : 'Simpan link affiliate'}
                </button>
              </div>
            </>
          ) : (
            <p className="rounded-lg bg-green-50 p-3 text-sm text-green-700">
              ✓ Tidak ada produk baru yang perlu diinput ke collshp.
            </p>
          )}

          <div className="space-y-2 border-t border-gray-100 pt-3">
            <div className="flex items-center justify-between">
              <span className="label mb-0">Caption TikTok</span>
              <CopyButton text={caption} label="Copy caption" />
            </div>
            <pre className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-800">{caption}</pre>
            <label className="label">Hashtag</label>
            <textarea
              className="input min-h-[50px]"
              value={hashtags}
              onChange={(e) => setPosting({ ...posting, caption_hashtags: e.target.value })}
              onBlur={(e) => savePosting({ caption_hashtags: e.target.value })}
            />
          </div>
        </section>
      )}

      {/* ---------- 7. Video (opsional) ---------- */}
      {step === 7 && posting && (
        <section className="card space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-gray-900">7. Video (opsional)</h2>
            <button onClick={() => goStep(8)} className="btn-ghost text-sm">
              Lewati →
            </button>
          </div>
          <Steps>
            <li>Buka Gemini, pilih buat video, upload foto hasil upscale.</li>
            <li>Copy salah satu prompt (sudah termasuk Negative), tempel, generate.</li>
            <li>
              Gabung/edit video di HP, lalu upload di langkah 8 (otomatis masuk Drive <strong>Generate/{label}</strong>{' '}
              sebagai {label}-video.mp4).
            </li>
          </Steps>
          <label className="flex items-center gap-2 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
            <input type="checkbox" checked={hasBag} onChange={(e) => setHasBag(e.target.checked)} />
            Di foto ada tas (kalau tidak ada, biarkan kosong supaya Gemini tidak menambah tas)
          </label>
          <PromptBox title="Full body (kamera diam)" text={promptVideoFullBody(hasBag)} />
          <PromptBox title="Medium shot (kamera HP turun ke bawah lalu kembali)" text={promptVideoMedium(hasBag)} />
          <p className="text-xs text-gray-400">
            Kalau tangan terlihat rusak, coba generate ulang atau pakai versi medium. Kuota video Gemini reset
            pukul 13.00 WIB.
          </p>
          <ExtLink href="https://gemini.google.com/">Buka Gemini ↗</ExtLink>
        </section>
      )}

      {/* ---------- 8. Selesai ---------- */}
      {step === 8 && posting && (
        <VideoDriveCard title="8. Upload video final (opsional)" posting={posting} bridge={bridge} onSave={savePosting} />
      )}

      {step === 8 && posting && (
        <BufferPanel
          title="8a. Jadwalkan lewat Buffer (otomatis)"
          posting={posting}
          caption={caption}
          onSave={savePosting}
          onReload={setPosting}
        />
      )}

      {step === 8 && posting && (
        <section className="card space-y-4">
          <h2 className="text-lg font-bold text-gray-900">8b. Atau posting manual di TikTok</h2>
          <Steps>
            <li>Upload sampul + katalog (atau video) di aplikasi TikTok @{account}.</li>
            <li>Tambahkan teks -{account}- di sampul.</li>
            <li>Pilih lagu yang sedang trending dari aplikasi TikTok.</li>
            <li>Nyalakan label konten AI.</li>
            <li>Tempel caption dari langkah 6, lalu posting.</li>
          </Steps>
          {pendingItems.length > 0 && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-700">
              ⚠ {pendingItems.length} produk baru belum punya link affiliate. Pastikan sudah masuk collshp sebelum
              posting.{' '}
              <button className="underline" onClick={() => goStep(6)}>
                Ke langkah 6
              </button>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={async () => {
                await savePosting({ status: 'posted' })
                toast('Ditandai sudah posting')
                navigate(batchUrl || '/')
              }}
              className="btn-primary"
            >
              Tandai sudah posting
            </button>
            {nextInBatch && (
              <Link to={`/tambah/${nextInBatch.id}`} className="btn-secondary">
                Postingan berikutnya di batch ({nextInBatch.label}) →
              </Link>
            )}
            <Link to={`/posting/${posting.id}`} className="btn-secondary">
              Buka halaman edit
            </Link>
          </div>
        </section>
      )}

      {/* Navigasi */}
      {posting && (
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => goStep(step - 1)} disabled={step <= 1} className="btn-secondary">
            ← Sebelumnya
          </button>
          {step < STEPS.length && (
            <button onClick={() => goStep(step + 1)} disabled={!canNext} className="btn-primary">
              Lanjut: {STEPS[step]} →
            </button>
          )}
        </div>
      )}
    </div>
  )
}
