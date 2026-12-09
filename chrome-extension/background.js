// Service worker: unduh gambar ke Downloads/shopee-produk/ dengan nama
// {shop_id}_{item_id}_{id gambar}.{ext}. Ekstensi file ditentukan dari MIME
// yang dikirim server (jpg/png/webp), karena CDN Shopee bisa mengirim WEBP.

const FOLDER = 'shopee-produk'
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

/** Ambil gambar dulu (tahu MIME-nya), lalu unduh sebagai data URL dengan nama final.
 *  Tidak memakai onDeterminingFilename (bisa tertahan oleh ekstensi unduhan lain). */
async function downloadOne(it) {
  const r = await fetch(it.url)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const blob = await r.blob()
  const ext = EXT[blob.type] || 'jpg'
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  const dataUrl = `data:${blob.type || 'image/jpeg'};base64,${btoa(bin)}`
  await chrome.downloads.download({
    url: dataUrl,
    filename: `${FOLDER}/${it.name}.${ext}`,
    conflictAction: 'overwrite',
    saveAs: false,
  })
  return `${it.name}.${ext}`
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'queue') {
    // Antrian produk (dibuat scripts/ext-product-list.mjs). Tidak ada file = mode biasa tanpa antrian.
    fetch(chrome.runtime.getURL('products.json'))
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((j) => sendResponse({ items: j.items ?? [] }))
      .catch(() => sendResponse({ items: [] }))
    return true
  }
  if (msg?.type !== 'download') return
  ;(async () => {
    const results = []
    for (const it of msg.items) {
      try {
        results.push({ name: await downloadOne(it), ok: true })
      } catch (e) {
        results.push({ name: it.name, ok: false, error: String(e?.message ?? e) })
      }
    }
    sendResponse({ results })
  })()
  return true // jawaban async
})

// Klik ikon ekstensi di toolbar -> buka panel. Kalau tab dibuka sebelum ekstensi dipasang
// (content script belum ada), suntikkan dulu.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https:\/\/shopee\.co\.id\//.test(tab.url ?? '')) return
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'open' })
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
    await chrome.tabs.sendMessage(tab.id, { type: 'open' })
  }
})
