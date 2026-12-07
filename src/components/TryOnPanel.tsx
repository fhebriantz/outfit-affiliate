import { useEffect, useRef, useState } from 'react'
import { useToast } from '../context/ToastContext'
import { supabase } from '../lib/supabase'
import { compressImage, imagePublicUrl, listImages, uploadScreenshot } from '../lib/images'
import type { PostingImage } from '../lib/types'

interface Props {
  postingId: string
  userId: string
  /** Kategori item postingan (urut), mis. ['Atasan','Celana','Tas'] -> bantu prompt otomatis. */
  categories?: string[]
  /** Berubah saat galeri berubah -> muat ulang daftar gambar postingan. */
  reloadKey?: number
  /** Dipanggil setelah hasil try-on tersimpan ke postingan (untuk refresh galeri). */
  onSaved?: () => void
}

const TRYON_PREFIX = 'tryon-'
const isTryon = (img: PostingImage) => (img.path.split('/').pop() ?? '').startsWith(TRYON_PREFIX)

const MAX_PRODUCTS = 6
const SEND_DIM = 1024 // perkecil sebelum dikirim (batas body Vercel 4.5 MB)

async function toPayload(blob: Blob): Promise<{ data: string; mime: string }> {
  const small = await compressImage(blob, SEND_DIM)
  const buf = new Uint8Array(await small.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return { data: btoa(bin), mime: small.type || 'image/jpeg' }
}

function b64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

/**
 * Try-on AI: pilih gambar dasar Ziya + foto produk -> Gemini membuat Ziya
 * memakai produk itu -> hasil otomatis tersimpan ke gambar postingan.
 */
export default function TryOnPanel({ postingId, userId, categories = [], reloadKey = 0, onSaved }: Props) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [bases, setBases] = useState<string[]>([])
  const [base, setBase] = useState<string | null>(null)
  const [products, setProducts] = useState<{ file: File; url: string }[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [lastPrompt, setLastPrompt] = useState('')
  const [gallery, setGallery] = useState<PostingImage[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open || bases.length) return
    fetch('/base/manifest.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        const arr = Array.isArray(list) ? (list as string[]) : []
        setBases(arr)
        if (arr.length && !base) setBase(arr[0])
      })
      .catch(() => setBases([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Foto produk diambil dari "Gambar screenshot" postingan (default: semua yang bukan hasil try-on).
  useEffect(() => {
    if (!open) return
    listImages(postingId)
      .then((imgs) => {
        setGallery(imgs)
        setPicked((prev) => {
          const ids = new Set(imgs.map((i) => i.id))
          const kept = prev.filter((id) => ids.has(id))
          return kept.length ? kept : imgs.filter((i) => !isTryon(i)).slice(0, MAX_PRODUCTS).map((i) => i.id)
        })
      })
      .catch(() => setGallery([]))
  }, [open, postingId, reloadKey])

  function togglePick(id: string) {
    setPicked((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length + products.length >= MAX_PRODUCTS ? prev : [...prev, id],
    )
  }

  function addFiles(files: File[]) {
    const imgs = files.filter((f) => f.type.startsWith('image/'))
    setProducts((prev) =>
      [...prev, ...imgs.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(
        0,
        Math.max(0, MAX_PRODUCTS - picked.length),
      ),
    )
    if (inputRef.current) inputRef.current.value = ''
  }

  async function generate() {
    if (!base) return toast('Pilih gambar dasar Ziya dulu', 'err')
    const pickedImgs = picked.map((id) => gallery.find((g) => g.id === id)).filter(Boolean) as PostingImage[]
    if (!pickedImgs.length && !products.length) return toast('Pilih / tambahkan foto produk dulu', 'err')
    setBusy(true)
    setResult(null)
    try {
      const baseBlob = await fetch(`/base/${encodeURIComponent(base)}`).then((r) => r.blob())
      const payload = {
        base: await toPayload(baseBlob),
        products: await Promise.all([
          ...pickedImgs.map((g) => fetch(imagePublicUrl(g.path)).then((r) => r.blob()).then(toPayload)),
          ...products.map((p) => toPayload(p.file)),
        ]),
        categories,
        note,
      }
      const { data: s } = await supabase.auth.getSession()
      const token = s.session?.access_token
      if (!token) throw new Error('Sesi login habis, silakan login ulang')
      const r = await fetch('/api/tryon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      })
      const json = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(json.error || `Gagal (HTTP ${r.status})`)
      const blob = b64ToBlob(json.image, json.mime)
      setResult(URL.createObjectURL(blob))
      setLastPrompt(json.prompt || '')
      await uploadScreenshot(userId, postingId, blob, { compress: false, prefix: TRYON_PREFIX })
      toast('Try-on selesai & tersimpan ke gambar postingan')
      onSaved?.()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Try-on gagal', 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card space-y-3">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 text-left text-lg font-bold text-gray-900"
      >
        <span className="text-gray-400">{open ? '▾' : '▸'}</span>
        ✨ Try-on AI (Gemini)
      </button>

      {open && (
        <>
          <p className="text-xs text-gray-500">
            1) Pilih gambar dasar Ziya. 2) Centang foto produk dari "Gambar screenshot" (atau tambah foto
            baru, total maks {MAX_PRODUCTS}). 3) Klik Generate. Prompt dibuat otomatis dari foto produk
            {categories.length ? ` (${categories.join(', ')})` : ''}, hasil masuk ke "Gambar screenshot".
          </p>

          <div>
            <p className="mb-1 text-sm font-semibold text-gray-700">Gambar dasar</p>
            {bases.length === 0 ? (
              <p className="text-sm text-gray-400">Belum ada gambar di public/base.</p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {bases.map((name) => (
                  <button
                    key={name}
                    onClick={() => setBase(name)}
                    title={name}
                    className={`w-20 shrink-0 overflow-hidden rounded-lg ring-2 ${
                      base === name ? 'ring-indigo-500' : 'ring-transparent'
                    }`}
                  >
                    <img
                      src={`/base/${encodeURIComponent(name)}`}
                      alt={name}
                      loading="lazy"
                      className="aspect-[3/4] w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-1 text-sm font-semibold text-gray-700">
              Foto produk dari Gambar screenshot ({picked.length} dipilih)
            </p>
            {gallery.length === 0 ? (
              <p className="mb-2 text-sm text-gray-400">Belum ada gambar di postingan ini.</p>
            ) : (
              <div className="mb-2 flex flex-wrap gap-2">
                {gallery.map((g) => {
                  const on = picked.includes(g.id)
                  return (
                    <button
                      key={g.id}
                      onClick={() => togglePick(g.id)}
                      className={`relative w-20 overflow-hidden rounded-lg ring-2 ${on ? 'ring-indigo-500' : 'ring-transparent opacity-60'}`}
                      title={isTryon(g) ? 'Hasil try-on' : 'Foto produk'}
                    >
                      <img src={imagePublicUrl(g.path)} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                      {on && (
                        <span className="absolute left-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-indigo-500 text-[10px] text-white">
                          {picked.indexOf(g.id) + 1}
                        </span>
                      )}
                      {isTryon(g) && (
                        <span className="absolute inset-x-0 bottom-0 bg-black/50 text-center text-[9px] text-white">try-on</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
            <p className="mb-1 text-xs text-gray-500">Tambah foto lain (opsional):</p>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => addFiles(Array.from(e.target.files ?? []))}
            />
            <div className="flex flex-wrap gap-2">
              {products.map((p, i) => (
                <div key={p.url} className="relative w-20">
                  <img src={p.url} alt="" className="aspect-square w-full rounded-lg object-cover" />
                  <button
                    onClick={() => setProducts((prev) => prev.filter((_, j) => j !== i))}
                    className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/60 text-[10px] text-white"
                    title="Hapus"
                  >
                    ✕
                  </button>
                </div>
              ))}
              {products.length + picked.length < MAX_PRODUCTS && (
                <button
                  onClick={() => inputRef.current?.click()}
                  className="grid aspect-square w-20 place-items-center rounded-lg border-2 border-dashed border-gray-300 text-2xl text-gray-400"
                  title="Tambah foto produk"
                >
                  +
                </button>
              )}
            </div>
          </div>

          <input
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Catatan opsional, mis. 'hijab tetap yang lama, celana panjang sampai mata kaki'"
          />

          <button onClick={generate} disabled={busy} className="btn-primary">
            {busy ? 'Membuat try-on… (±20-60 detik)' : '✨ Generate try-on'}
          </button>

          {result && (
            <img src={result} alt="Hasil try-on" className="max-h-96 rounded-lg object-contain ring-1 ring-gray-200" />
          )}
          {lastPrompt && (
            <details className="text-xs text-gray-500">
              <summary className="cursor-pointer">Lihat prompt otomatis</summary>
              <pre className="mt-1 whitespace-pre-wrap rounded bg-gray-50 p-2">{lastPrompt}</pre>
            </details>
          )}
        </>
      )}
    </section>
  )
}
