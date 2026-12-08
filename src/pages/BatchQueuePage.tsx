import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useToast } from '../context/ToastContext'
import { listAllItems, listPostings, updateItem } from '../lib/db'
import type { Item, Posting } from '../lib/types'
import { collshpName, formatTanggalIndo, parseBulkLinks } from '../lib/format'
import { canonicalShopeeUrl, parseShopeeKey, resolveAffiliateLinks } from '../lib/shopee'
import { usedOutside, WIZARD_STEPS } from '../lib/batch'
import CopyButton from '../components/CopyButton'

export default function BatchQueuePage() {
  const { batchId } = useParams<{ batchId: string }>()
  const { toast } = useToast()
  const navigate = useNavigate()
  const [postings, setPostings] = useState<Posting[]>([])
  const [allPostings, setAllPostings] = useState<Posting[]>([])
  const [allItems, setAllItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [affPaste, setAffPaste] = useState('')
  const [applying, setApplying] = useState(false)

  async function load() {
    try {
      const [ps, items] = await Promise.all([listPostings(), listAllItems()])
      setAllPostings(ps)
      setPostings(
        ps
          .filter((p) => p.batch_id === batchId && !p.archived_at)
          .sort((a, b) => (a.label ?? '').localeCompare(b.label ?? '', undefined, { numeric: true })),
      )
      setAllItems(items)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal memuat batch', 'err')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId])

  const batchIds = useMemo(() => new Set(postings.map((p) => p.id)), [postings])
  const labels = useMemo(
    () => Object.fromEntries(allPostings.map((p) => [p.id, p.label || formatTanggalIndo(p.tanggal)])),
    [allPostings],
  )
  const itemsOf = (pid: string) =>
    allItems.filter((i) => i.posting_id === pid).sort((a, b) => a.urutan - b.urutan)

  const batchItems = useMemo(
    () =>
      postings.flatMap((p) =>
        allItems.filter((i) => i.posting_id === p.id).sort((a, b) => a.urutan - b.urutan),
      ),
    [postings, allItems],
  )
  const outside = useMemo(
    () => usedOutside(batchItems, allItems, batchIds, labels),
    [batchItems, allItems, batchIds, labels],
  )

  // Produk BARU batch ini (unik per nomor) yang belum punya link affiliate.
  const newProducts = useMemo(() => {
    const seen = new Set<number>()
    const out: Item[] = []
    for (const it of batchItems) {
      if ((it.affiliate_link ?? '').trim() || outside[it.id] || seen.has(it.my_number)) continue
      seen.add(it.my_number)
      out.push(it)
    }
    return out
  }, [batchItems, outside])
  const oldProducts = useMemo(() => {
    const seen = new Set<number>()
    return batchItems.filter((it) => {
      if (!outside[it.id] || seen.has(it.my_number)) return false
      seen.add(it.my_number)
      return true
    })
  }, [batchItems, outside])

  const namesBulk = newProducts.map(collshpName).join('\n')
  const linksBulk = newProducts
    .map((it) => canonicalShopeeUrl(it.source_link) ?? (it.source_link ?? '').trim())
    .join('\n')

  async function applyAffiliate() {
    const links = parseBulkLinks(affPaste)
    if (links.length === 0 || newProducts.length === 0) return
    setApplying(true)
    try {
      const { byKey } = await resolveAffiliateLinks(links)
      const assign = new Map<number, string>() // my_number -> link
      const used = new Set<string>()
      for (const it of newProducts) {
        const key = parseShopeeKey(it.source_link)
        if (key && byKey.has(key)) {
          assign.set(it.my_number, byKey.get(key)!)
          used.add(byKey.get(key)!)
        }
      }
      const leftLinks = links.filter((l) => !used.has(l))
      const leftProducts = newProducts.filter((it) => !assign.has(it.my_number))
      for (let i = 0; i < Math.min(leftLinks.length, leftProducts.length); i++)
        assign.set(leftProducts[i].my_number, leftLinks[i])
      // Pasang ke SEMUA item batch dengan nomor yang sama.
      const targets = batchItems.filter((it) => assign.has(it.my_number))
      await Promise.all(targets.map((it) => updateItem(it.id, { affiliate_link: assign.get(it.my_number)! })))
      setAllItems((prev) =>
        prev.map((it) =>
          targets.some((t) => t.id === it.id) ? { ...it, affiliate_link: assign.get(it.my_number)! } : it,
        ),
      )
      setAffPaste('')
      toast(`${assign.size} link affiliate terpasang`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal memasang link', 'err')
    } finally {
      setApplying(false)
    }
  }

  if (loading) return <p className="py-12 text-center text-gray-400">Memuat…</p>
  if (postings.length === 0) return <p className="py-12 text-center text-gray-400">Batch tidak ditemukan.</p>

  const done = postings.filter((p) => p.status === 'posted').length
  const first = postings[0]?.label
  const last = postings[postings.length - 1]?.label

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button onClick={() => navigate('/')} className="btn-ghost">
          ← Kembali
        </button>
        <div className="text-right">
          <h1 className="text-lg font-bold text-gray-900">
            Batch {first}
            {last && last !== first ? `–${last}` : ''}
          </h1>
          <p className="text-xs text-gray-500">
            {done}/{postings.length} sudah posting
          </p>
        </div>
      </div>

      {/* Antrian */}
      <section className="card space-y-2">
        <h2 className="text-lg font-bold text-gray-900">Antrian postingan</h2>
        <ul className="divide-y divide-gray-100">
          {postings.map((p) => {
            const step = Math.min(Math.max(p.wizard_step ?? 2, 1), WIZARD_STEPS.length)
            const posted = p.status === 'posted'
            return (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">
                    {p.label}{' '}
                    <span className={'text-xs font-medium ' + (posted ? 'text-green-600' : 'text-brand-600')}>
                      {posted ? '✓ sudah posting' : `· langkah ${step} ${WIZARD_STEPS[step - 1]}`}
                    </span>
                  </p>
                  <p className="truncate text-xs text-gray-500">{itemsOf(p.id).map(collshpName).join(' · ')}</p>
                </div>
                <Link
                  to={`/tambah/${p.id}?step=${step}`}
                  className={posted ? 'btn-secondary shrink-0 text-xs' : 'btn-primary shrink-0 text-xs'}
                >
                  {posted ? 'Buka' : 'Lanjut →'}
                </Link>
              </li>
            )
          })}
        </ul>
      </section>

      {/* Collshp gabungan */}
      <section className="card space-y-3">
        <h2 className="text-lg font-bold text-gray-900">Collshp sekali untuk semua</h2>
        {oldProducts.length > 0 && (
          <div className="rounded-lg bg-sec-50 p-3 text-sm text-gray-700">
            <p className="font-semibold">Sudah pernah diinput ke collshp:</p>
            <p className="text-xs text-gray-600">
              {oldProducts.map((it) => `${collshpName(it)} (postingan ${outside[it.id]})`).join(' · ')}
            </p>
          </div>
        )}
        {newProducts.length === 0 ? (
          <p className="rounded-lg bg-green-50 p-3 text-sm text-green-700">
            ✓ Tidak ada produk baru yang perlu diinput ke collshp.
          </p>
        ) : (
          <>
            <p className="text-sm text-gray-600">
              Masukkan {newProducts.length} produk baru ini ke collshp (nama persis, link sesuai urutan), lalu tempel
              link affiliate-nya di bawah. Link otomatis terpasang ke semua postingan di batch.
            </p>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="label mb-0">Nama produk</span>
                <CopyButton text={namesBulk} label="Copy nama" />
              </div>
              <pre className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{namesBulk}</pre>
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
            <textarea
              className="input min-h-[80px] font-mono text-xs"
              value={affPaste}
              onChange={(e) => setAffPaste(e.target.value)}
              placeholder={'Tempel link affiliate di sini (urutan bebas)'}
            />
            <button
              onClick={applyAffiliate}
              disabled={applying || !affPaste.trim()}
              className="btn-secondary w-full"
            >
              {applying ? 'Mencocokkan…' : 'Simpan link affiliate'}
            </button>
          </>
        )}
      </section>
    </div>
  )
}
