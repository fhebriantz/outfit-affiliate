import { useState } from 'react'
import { useToast } from '../context/ToastContext'
import { syncProductPhotos, type ProductPhotoSync } from '../lib/productPhotos'

/** Kartu Pengaturan: sinkron foto produk dari folder Drive Generate/<kode item>. */
export default function ProductPhotosCard() {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<ProductPhotoSync | null>(null)

  async function run() {
    setBusy(true)
    try {
      const r = await syncProductPhotos()
      setLast(r)
      if (r.skipped) toast(r.skipped, 'err')
      else if (r.errors.length) toast(`${r.errors.length} produk gagal, lihat rincian`, 'err')
      else toast(r.replaced.length ? `${r.replaced.length} produk diperbarui` : 'Tidak ada foto baru di Drive')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Gagal sinkron foto produk', 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-bold text-gray-900">Foto produk dari Google Drive</h2>
        <p className="mt-1 text-sm text-gray-500">
          Taruh foto polos produk di folder Drive <code>Foto Produk/&lt;kode item&gt;</code> (mis.{' '}
          <code>Foto Produk/B 130</code>). Foto itu otomatis masuk ke semua postingan yang memakai produk tersebut
          dan menggantikan foto lama produk itu, dicek tiap jam. Folder produk baru dibuat otomatis; folder yang masih
          kosong tidak diubah. Foto yang kamu unggah manual di app tidak disentuh.
        </p>
      </div>
      <button onClick={run} disabled={busy} className="btn-primary">
        {busy ? 'Menyinkron…' : 'Sinkron foto produk sekarang'}
      </button>
      {last && !last.skipped && (
        <div className="space-y-1 text-xs text-gray-600">
          <p>
            {last.products} produk dicek · {last.replaced.length} diperbarui · {last.unchanged} sudah sama ·{' '}
            {last.empty} folder belum ada foto
            {last.created?.length ? ` · ${last.created.length} folder baru dibuat` : ''}
          </p>
          {last.replaced.length > 0 && <p>Diperbarui: {last.replaced.join(', ')}</p>}
          {last.pending.length > 0 && (
            <p className="text-amber-700">Belum sempat dicek ({last.pending.length}), tekan lagi untuk melanjutkan.</p>
          )}
          {last.errors.map((e) => (
            <p key={e} className="text-red-700">
              {e}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
