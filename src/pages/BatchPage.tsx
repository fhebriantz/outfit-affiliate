import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import {
  createItem,
  createPosting,
  getSettings,
  listAllItems,
  reserveFolderNumber,
  reserveNumbers,
} from '../lib/db'
import { DEFAULT_KATEGORI, DEFAULT_TITLE, type Item } from '../lib/types'
import { formatItemCode, padFolderLabel, todayISO } from '../lib/format'
import { canonicalShopeeUrl, expandSourceLink, findExistingByKey, parseShopeeKey } from '../lib/shopee'
import { kategoriRank, newBatchId } from '../lib/batch'

const KATEGORI_UTAMA = ['hijab', 'atasan', 'celana', 'rok', 'dress', 'outer', 'tas', 'sepatu']
const DRAFT_KEY = 'batch-draft-v1'

interface Row {
  kategori: string
  link: string
}

interface Product {
  id: string // kunci lokal
  kategori: string
  source: string // link bersih (atau link asli kalau gagal dibaca)
  key: string | null
  existing: { my_number: number; affiliate_link: string | null } | null
}

interface Card {
  id: string
  productIds: string[]
}

interface Draft {
  step: 1 | 2 | 3
  rows: Row[]
  products: Product[]
  cards: Card[]
}

const EMPTY: Draft = {
  step: 1,
  rows: [
    { kategori: 'atasan', link: '' },
    { kategori: 'atasan', link: '' },
    { kategori: 'celana', link: '' },
  ],
  products: [],
  cards: [],
}

function loadDraft(): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) return { ...EMPTY, ...(JSON.parse(raw) as Draft) }
  } catch {
    /* abaikan */
  }
  return EMPTY
}

let seq = 0
const localId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`

export default function BatchPage() {
  const { user } = useAuth()
  const { toast } = useToast()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<Draft>(loadDraft)
  const [presets, setPresets] = useState<string[]>(DEFAULT_KATEGORI)
  const [allItems, setAllItems] = useState<Item[]>([])
  const [busy, setBusy] = useState(false)
  const [activeCard, setActiveCard] = useState<string | null>(null)

  useEffect(() => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  }, [draft])

  useEffect(() => {
    if (!user) return
    Promise.all([getSettings(user.id), listAllItems()])
      .then(([s, all]) => {
        setPresets(s.kategori_presets)
        setAllItems(all)
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Gagal memuat data', 'err'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])

  const kategoriOptions = useMemo(() => {
    const out: string[] = []
    for (const k of [...KATEGORI_UTAMA, ...presets]) {
      const v = k.trim().toLowerCase()
      if (v && !out.includes(v)) out.push(v)
    }
    return out
  }, [presets])

  const productById = useMemo(
    () => Object.fromEntries(draft.products.map((p) => [p.id, p])),
    [draft.products],
  )

  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }))

  function productLabel(p: Product): string {
    const code = p.existing ? formatItemCode(p.existing.my_number) : 'BARU'
    return `${code} ${p.kategori.toUpperCase()}`
  }

  // ---------- Langkah 1: baca semua link ----------
  async function checkLinks() {
    const rows = draft.rows
      .map((r) => ({ kategori: r.kategori.trim().toLowerCase(), link: r.link.trim() }))
      .filter((r) => r.link)
    if (rows.length === 0) {
      toast('Isi minimal 1 link produk', 'err')
      return
    }
    setBusy(true)
    try {
      const expanded = await Promise.all(rows.map((r) => expandSourceLink(r.link)))
      const products: Product[] = []
      let dup = 0
      rows.forEach((r, i) => {
        const key = parseShopeeKey(expanded[i])
        if (key && products.some((p) => p.key === key)) {
          dup++
          return
        }
        const ex = key ? findExistingByKey(allItems, key, '') : null
        products.push({
          id: localId(),
          kategori: r.kategori || ex?.kategori || 'item',
          source: canonicalShopeeUrl(expanded[i]) ?? expanded[i],
          key,
          existing: ex ? { my_number: ex.my_number, affiliate_link: ex.affiliate_link } : null,
        })
      })
      const unread = products.filter((p) => !p.key).length
      patch({ products, cards: draft.cards.length ? draft.cards : [{ id: localId(), productIds: [] }], step: 2 })
      const notes = [`${products.length} produk`]
      if (dup) notes.push(`${dup} link dobel digabung`)
      if (unread) notes.push(`${unread} link tidak terbaca sebagai produk Shopee`)
      toast(notes.join(' · '), unread ? 'err' : 'ok')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal membaca link', 'err')
    } finally {
      setBusy(false)
    }
  }

  // ---------- Langkah 2: padu padan ----------
  function addCard() {
    const id = localId()
    patch({ cards: [...draft.cards, { id, productIds: [] }] })
    setActiveCard(id)
  }

  function toggle(cardId: string, productId: string) {
    patch({
      cards: draft.cards.map((c) =>
        c.id !== cardId
          ? c
          : {
              ...c,
              productIds: c.productIds.includes(productId)
                ? c.productIds.filter((x) => x !== productId)
                : [...c.productIds, productId],
            },
      ),
    })
  }

  const filledCards = draft.cards.filter((c) => c.productIds.length > 0)
  const unusedProducts = draft.products.filter((p) => !draft.cards.some((c) => c.productIds.includes(p.id)))

  // ---------- Langkah 3: buat semua postingan ----------
  async function createAll() {
    if (!user || filledCards.length === 0) return
    setBusy(true)
    try {
      const batchId = newBatchId()
      // Nomor untuk produk baru dipesan sekali per produk, urut kemunculan.
      const numbers: Record<string, number> = {}
      for (const c of filledCards)
        for (const pid of c.productIds) {
          const p = productById[pid]
          if (!p || numbers[pid] !== undefined) continue
          numbers[pid] = p.existing ? p.existing.my_number : await reserveNumbers(user.id, 1)
        }
      let firstId = ''
      for (const c of filledCards) {
        const posting = await createPosting(user.id, {
          tanggal: todayISO(),
          label: padFolderLabel(await reserveFolderNumber(user.id)),
          catatan: DEFAULT_TITLE,
          status: 'draft',
          batch_id: batchId,
          wizard_step: 2,
        })
        if (!firstId) firstId = posting.id
        const prods = c.productIds
          .map((pid) => productById[pid])
          .filter(Boolean)
          .sort((a, b) => kategoriRank(a.kategori) - kategoriRank(b.kategori))
        let urutan = 1
        for (const p of prods) {
          await createItem(user.id, {
            posting_id: posting.id,
            urutan: urutan++,
            my_number: numbers[p.id],
            kategori: p.kategori,
            source_link: p.source,
            affiliate_link: p.existing?.affiliate_link?.trim() ? p.existing.affiliate_link : null,
          })
        }
      }
      localStorage.removeItem(DRAFT_KEY)
      toast(`${filledCards.length} postingan dibuat`)
      navigate(`/batch/${batchId}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal membuat postingan', 'err')
      setBusy(false)
    }
  }

  function reset() {
    if (!confirm('Kosongkan batch ini dan mulai dari awal?')) return
    setDraft(EMPTY)
  }

  const STEP_NAMES = ['Tempel link', 'Padu padan', 'Buat postingan']

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button onClick={() => navigate('/')} className="btn-ghost">
          ← Kembali
        </button>
        <h1 className="text-lg font-bold text-gray-900">Tambah batch</h1>
      </div>

      <div className="card flex items-center gap-2 p-3 text-xs font-semibold">
        {STEP_NAMES.map((s, i) => (
          <button
            key={s}
            onClick={() => (i + 1 === 1 || draft.products.length > 0) && patch({ step: (i + 1) as 1 | 2 | 3 })}
            className={
              'flex-1 rounded-full px-2 py-1.5 ' +
              (draft.step === i + 1 ? 'bg-brand-600 text-white' : 'bg-gray-100 text-gray-500')
            }
          >
            {i + 1}. {s}
          </button>
        ))}
      </div>

      {/* ---------- 1. Tempel link ---------- */}
      {draft.step === 1 && (
        <section className="card space-y-3">
          <h2 className="text-lg font-bold text-gray-900">1. Tempel semua link produk</h2>
          <p className="text-sm text-gray-600">
            Satu baris satu produk. Link yang sama otomatis digabung, dan produk yang sudah pernah dipakai
            memakai nomor lamanya.
          </p>
          <div className="space-y-2">
            {draft.rows.map((r, i) => (
              <div key={i} className="flex gap-2">
                <select
                  className="input w-32 shrink-0"
                  value={r.kategori}
                  onChange={(e) =>
                    patch({ rows: draft.rows.map((x, j) => (j === i ? { ...x, kategori: e.target.value } : x)) })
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
                    patch({ rows: draft.rows.map((x, j) => (j === i ? { ...x, link: e.target.value } : x)) })
                  }
                />
                {draft.rows.length > 1 && (
                  <button
                    onClick={() => patch({ rows: draft.rows.filter((_, j) => j !== i) })}
                    className="btn-ghost px-2 text-red-600"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              onClick={() => patch({ rows: [...draft.rows, { kategori: 'atasan', link: '' }] })}
              className="btn-secondary"
            >
              + Tambah baris
            </button>
            <button onClick={checkLinks} disabled={busy} className="btn-primary">
              {busy ? 'Membaca link…' : 'Lanjut: padu padan →'}
            </button>
          </div>
        </section>
      )}

      {/* ---------- 2. Padu padan ---------- */}
      {draft.step === 2 && (
        <section className="card space-y-3">
          <h2 className="text-lg font-bold text-gray-900">2. Padu padan outfit</h2>
          <p className="text-sm text-gray-600">
            Pilih kartu postingan, lalu ketuk produk untuk memasukkan atau mengeluarkannya. Satu produk boleh
            dipakai di beberapa postingan.
          </p>

          <div className="space-y-3">
            {draft.cards.map((c, idx) => {
              const active = (activeCard ?? draft.cards[0]?.id) === c.id
              return (
                <div
                  key={c.id}
                  onClick={() => setActiveCard(c.id)}
                  className={
                    'rounded-xl p-3 ' + (active ? 'bg-brand-50 ring-2 ring-brand-400' : 'bg-gray-50 ring-1 ring-gray-200')
                  }
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-gray-900">Postingan {idx + 1}</span>
                    {draft.cards.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          patch({ cards: draft.cards.filter((x) => x.id !== c.id) })
                        }}
                        className="text-xs text-red-600"
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {draft.products.map((p) => {
                      const on = c.productIds.includes(p.id)
                      return (
                        <button
                          key={p.id}
                          onClick={(e) => {
                            e.stopPropagation()
                            setActiveCard(c.id)
                            toggle(c.id, p.id)
                          }}
                          title={p.source}
                          className={
                            'rounded-full px-2.5 py-1 text-xs font-semibold transition ' +
                            (on
                              ? 'bg-brand-600 text-white'
                              : 'bg-white text-gray-500 ring-1 ring-inset ring-gray-200')
                          }
                        >
                          {on ? '✓ ' : ''}
                          {productLabel(p)}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>

          <button onClick={addCard} className="btn-secondary w-full">
            + Postingan
          </button>
          {unusedProducts.length > 0 && (
            <p className="text-xs text-amber-600">
              Belum dipakai: {unusedProducts.map(productLabel).join(', ')}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <button onClick={() => patch({ step: 1 })} className="btn-secondary">
              ← Link
            </button>
            <button
              onClick={() => patch({ step: 3 })}
              disabled={filledCards.length === 0}
              className="btn-primary"
            >
              Lanjut: cek &amp; buat →
            </button>
          </div>
        </section>
      )}

      {/* ---------- 3. Buat ---------- */}
      {draft.step === 3 && (
        <section className="card space-y-3">
          <h2 className="text-lg font-bold text-gray-900">3. Buat {filledCards.length} postingan</h2>
          <ul className="space-y-2">
            {filledCards.map((c, i) => (
              <li key={c.id} className="rounded-lg bg-gray-50 p-3 text-sm">
                <p className="font-semibold text-gray-900">Postingan {i + 1}</p>
                <p className="text-gray-600">
                  {c.productIds
                    .map((pid) => productById[pid])
                    .filter(Boolean)
                    .sort((a, b) => kategoriRank(a.kategori) - kategoriRank(b.kategori))
                    .map(productLabel)
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">
            Nomor label postingan dan nomor katalog produk BARU dibuat saat tombol di bawah diklik. Setelah
            itu kamu dibawa ke antrian batch.
          </p>
          <div className="flex items-center justify-between gap-2">
            <button onClick={() => patch({ step: 2 })} className="btn-secondary">
              ← Padu padan
            </button>
            <button onClick={createAll} disabled={busy || filledCards.length === 0} className="btn-primary">
              {busy ? 'Membuat…' : `Buat ${filledCards.length} postingan`}
            </button>
          </div>
        </section>
      )}

      <button onClick={reset} className="btn-ghost w-full text-xs text-gray-400">
        Kosongkan batch &amp; mulai ulang
      </button>
    </div>
  )
}
