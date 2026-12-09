// Service worker: unduh gambar ke Downloads/shopee-produk/ dengan nama
// {shop_id}_{item_id}_{id gambar}.{ext}. Ekstensi file ditentukan dari MIME
// yang dikirim server (jpg/png/webp), karena CDN Shopee bisa mengirim WEBP.

const FOLDER = 'shopee-produk'
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'download') return
  ;(async () => {
    const results = []
    for (const it of msg.items) {
      try {
        const id = await chrome.downloads.download({ url: it.url, conflictAction: 'overwrite', saveAs: false })
        // Simpan nama dasar per id unduhan; nama final ditentukan di onDeterminingFilename.
        await chrome.storage.session.set({ ['dl:' + id]: it.name })
        results.push({ name: it.name, ok: true })
      } catch (e) {
        results.push({ name: it.name, ok: false, error: String(e) })
      }
    }
    sendResponse({ results })
  })()
  return true // jawaban async
})

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  // Hanya unduhan dari ekstensi ini; unduhan lain di Chrome dibiarkan apa adanya.
  if (item.byExtensionId !== chrome.runtime.id) return
  chrome.storage.session.get('dl:' + item.id).then((got) => {
    const base = got['dl:' + item.id]
    if (!base) {
      suggest()
      return
    }
    const ext = EXT[item.mime] || 'jpg'
    suggest({ filename: `${FOLDER}/${base}.${ext}`, conflictAction: 'overwrite' })
    chrome.storage.session.remove('dl:' + item.id)
  })
  return true // suggest dipanggil async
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
