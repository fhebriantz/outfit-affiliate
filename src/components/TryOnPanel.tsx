import { useEffect, useRef, useState } from 'react'
import { useToast } from '../context/ToastContext'
import { supabase } from '../lib/supabase'
import { compressImage, uploadScreenshot } from '../lib/images'

interface Props {
  postingId: string
  userId: string
  /** Dipanggil setelah hasil try-on tersimpan ke postingan (untuk refresh galeri). */
  onSaved?: () => void
}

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
export default function TryOnPanel({ postingId, userId, onSaved }: Props) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [bases, setBases] = useState<string[]>([])
  const [base, setBase] = useState<string | null>(null)
  const [products, setProducts] = useState<{ file: File; url: string }[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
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

  function addFiles(files: File[]) {
    const imgs = files.filter((f) => f.type.startsWith('image/'))
    setProducts((prev) =>
      [...prev, ...imgs.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_PRODUCTS),
    )
    if (inputRef.current) inputRef.current.value = ''
  }

  // Tempel foto produk (Ctrl+V) saat panel terbuka.
  useEffect(() => {
    if (!open) return
    function onPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items
      if (!items) return
      const files: File[] = []
      for (let i = 0; i < items.length; i++) {
        const f = items[i].type.startsWith('image/') ? items[i].getAsFile() : null
        if (f) files.push(f)
      }
      if (files.length) {
        e.preventDefault()
        e.stopImmediatePropagation()
        addFiles(files)
      }
    }
    window.addEventListener('paste', onPaste, true)
    return () => window.removeEventListener('paste', onPaste, true)
  }, [open])

  async function generate() {
    if (!base) return toast('Pilih gambar dasar Ziya dulu', 'err')
    if (!products.length) return toast('Tambahkan foto produk dulu', 'err')
    setBusy(true)
    setResult(null)
    try {
      const baseBlob = await fetch(`/base/${encodeURIComponent(base)}`).then((r) => r.blob())
      const payload = {
        base: await toPayload(baseBlob),
        products: await Promise.all(products.map((p) => toPayload(p.file))),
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
      await uploadScreenshot(userId, postingId, blob, { compress: false })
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
            1) Pilih gambar dasar Ziya. 2) Upload / tempel (Ctrl+V) foto produk (maks {MAX_PRODUCTS}).
            3) Klik Generate. Hasil otomatis masuk ke "Gambar screenshot" postingan ini.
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
            <p className="mb-1 text-sm font-semibold text-gray-700">Foto produk</p>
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
              {products.length < MAX_PRODUCTS && (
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
        </>
      )}
    </section>
  )
}
