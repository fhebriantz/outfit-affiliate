// Kirim file ke Google Drive lewat jembatan Apps Script milik user
// (drive-bridge/Code.gs). URL & token disimpan di tabel settings (dilindungi
// RLS), jadi tidak ikut tertanam di kode yang publik.

export interface DriveBridge {
  url: string
  token: string
}

export interface DriveFile {
  name: string
  blob: Blob
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '')
    fr.onerror = () => reject(new Error('Gagal membaca file'))
    fr.readAsDataURL(blob)
  })
}

/** Ubah gambar apa pun (mis. PNG dari ChatGPT) jadi JPEG kualitas tinggi, ukuran asli. */
export async function toJpeg(file: Blob, quality = 0.95): Promise<Blob> {
  if (file.type === 'image/jpeg') return file
  const bmp = await createImageBitmap(file)
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('Canvas tidak didukung')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(bmp, 0, 0)
  bmp.close?.()
  const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', quality))
  if (!out) throw new Error('Gagal konversi JPEG')
  return out
}

/**
 * Upload file ke Drive. target "generate" (default) = folder Generate/<label>
 * (dibuat otomatis); "generates" = folder bersama Generates (tanpa subfolder).
 */
export async function uploadToDrive(
  bridge: DriveBridge,
  label: string,
  files: DriveFile[],
  target: 'generate' | 'generates' = 'generate',
): Promise<{ folderUrl: string }> {
  const payload = {
    token: bridge.token,
    label,
    ...(target === 'generates' ? { target: 'generates' } : {}),
    files: await Promise.all(
      files.map(async (f) => ({ name: f.name, mime: f.blob.type || 'image/jpeg', data: await blobToBase64(f.blob) })),
    ),
  }
  // text/plain supaya tidak ada preflight CORS (Apps Script tidak menjawab OPTIONS).
  const r = await fetch(bridge.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    redirect: 'follow',
  })
  const text = await r.text()
  let json: { ok?: boolean; error?: string; folderUrl?: string; files?: { error?: string }[] }
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('Jawaban Drive tidak dikenali (cek URL Apps Script di Pengaturan)')
  }
  if (!json.ok) throw new Error(`Drive menolak: ${json.error ?? 'tidak diketahui'}`)
  const failed = (json.files ?? []).filter((f) => f.error)
  if (failed.length) throw new Error(`${failed.length} file gagal disimpan ke Drive`)
  return { folderUrl: json.folderUrl ?? '' }
}

/**
 * Ambil foto hasil postingan (<label>.jpg) dari folder bersama Generates.
 * Butuh Code.gs versi terbaru (action "generates_get").
 */
export async function fetchGenerateImage(bridge: DriveBridge, label: string): Promise<Blob> {
  const r = await fetch(bridge.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: bridge.token, action: 'generates_get', label }),
    redirect: 'follow',
  })
  const text = await r.text()
  let json: { ok?: boolean; error?: string; mime?: string; data?: string }
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('Jawaban Drive tidak dikenali (cek URL Apps Script di Pengaturan)')
  }
  if (!json.ok || !json.data) {
    const err = json.error ?? 'tidak diketahui'
    // Apps Script lama tidak mengenal action ini -> jatuh ke jalur upload & menolak.
    if (/label tidak valid|files kosong/.test(err)) {
      throw new Error('Perbarui Code.gs di Apps Script (butuh fitur generates_get)')
    }
    throw new Error(err)
  }
  const bin = atob(json.data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: json.mime || 'image/jpeg' })
}
