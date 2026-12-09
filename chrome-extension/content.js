// Content script halaman Shopee: tombol "Foto produk" -> panel pilih gambar -> unduh.
// Tidak ada otomatisasi: hanya membaca gambar yang sudah tampil di halaman saat kamu klik.
;(() => {
  if (window.__fotoProdukShopee) return // sudah dipasang (mis. disuntik ulang dari ikon toolbar)
  window.__fotoProdukShopee = true
  const CDN = /https?:\/\/[^"'()\s,]*?(?:susercontent\.com|cf\.shopee\.co\.id)\/file\/([A-Za-z0-9_-]+)/g
  let panel = null
  let button = null
  let lastUrl = ''

  /** Kunci produk "{shop}/{item}" dari URL (logika sama dengan parseShopeeKey di app). */
  function productKey(url) {
    const path = url.split('#')[0].split('?')[0]
    const dot = path.match(/-i\.(\d+)\.(\d+)/i)
    if (dot) return { shop: dot[1], item: dot[2] }
    const segs = path.split('/').filter(Boolean)
    for (let i = segs.length - 1; i >= 1; i--) {
      if (/^\d{4,}$/.test(segs[i]) && /^\d{4,}$/.test(segs[i - 1])) return { shop: segs[i - 1], item: segs[i] }
    }
    return null
  }

  /** id gambar bersih: buang akhiran _tn dan bagian @resize dst. */
  function cleanId(id) {
    return id.replace(/_tn$/i, '')
  }

  /** Semua gambar CDN di halaman, urut kemunculan (galeri produk ada di atas). */
  function collectImages() {
    const html = document.documentElement.innerHTML
    const ids = []
    const seen = new Set()
    for (const m of html.matchAll(CDN)) {
      const id = cleanId(m[1].split('@')[0])
      if (id.length < 10 || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    return ids.slice(0, 60)
  }

  const full = (id) => `https://down-id.img.susercontent.com/file/${id}`
  const thumb = (id) => `https://down-id.img.susercontent.com/file/${id}_tn`

  function el(tag, style, text) {
    const e = document.createElement(tag)
    if (style) e.style.cssText = style
    if (text != null) e.textContent = text
    return e
  }

  function closePanel() {
    panel?.remove()
    panel = null
  }

  function openPanel() {
    const key = productKey(location.href)
    if (!key) return
    closePanel()
    const ids = collectImages()
    const picked = new Set()

    panel = el(
      'div',
      'position:fixed;inset:5% 5% auto auto;width:min(560px,90vw);max-height:85vh;overflow:auto;z-index:2147483647;' +
        'background:#fff;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.35);padding:14px;font:14px system-ui,sans-serif;color:#222',
    )
    const head = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px')
    head.append(el('b', '', `Foto produk ${key.shop}/${key.item}`))
    const x = el('button', 'border:0;background:#eee;border-radius:6px;padding:4px 10px;cursor:pointer', 'Tutup')
    x.onclick = closePanel
    head.append(x)
    panel.append(head)
    panel.append(
      el(
        'p',
        'margin:0 0 10px;color:#666;font-size:12px',
        'Centang foto produk polos (urutan atas = galeri produk). Scroll/klik thumbnail galeri dulu kalau ada foto yang belum muncul, lalu buka panel lagi.',
      ),
    )

    const grid = el('div', 'display:grid;grid-template-columns:repeat(4,1fr);gap:8px')
    for (const id of ids) {
      const cell = el('label', 'position:relative;cursor:pointer;border:2px solid #ddd;border-radius:8px;overflow:hidden;aspect-ratio:1')
      const img = el('img', 'width:100%;height:100%;object-fit:cover;display:block')
      img.src = thumb(id)
      img.loading = 'lazy'
      const cb = el('input', 'position:absolute;top:6px;left:6px;width:18px;height:18px')
      cb.type = 'checkbox'
      cb.onchange = () => {
        if (cb.checked) picked.add(id)
        else picked.delete(id)
        cell.style.borderColor = cb.checked ? '#ee4d2d' : '#ddd'
        go.textContent = `Unduh (${picked.size})`
        go.disabled = picked.size === 0
      }
      cell.append(img, cb)
      grid.append(cell)
    }
    if (!ids.length) grid.append(el('p', 'grid-column:1/-1;color:#999', 'Belum ada gambar terdeteksi. Tunggu halaman selesai dimuat.'))
    panel.append(grid)

    const status = el('p', 'margin:8px 0 0;font-size:13px;color:#333;font-weight:500')
    const go = el(
      'button',
      'width:100%;border:0;border-radius:8px;padding:10px;background:#ee4d2d;color:#fff;font-weight:600;cursor:pointer',
      'Unduh (0)',
    )
    go.disabled = true
    go.onclick = async () => {
      go.disabled = true
      status.textContent = 'Mengunduh…'
      const items = [...picked].map((id) => ({ url: full(id), name: `${key.shop}_${key.item}_${id}` }))
      try {
        const res = await Promise.race([
          chrome.runtime.sendMessage({ type: 'download', items }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('waktu habis (60 dtk)')), 60000)),
        ])
        const rs = res?.results ?? []
        const bad = rs.filter((r) => !r.ok)
        status.textContent =
          `${rs.length - bad.length}/${items.length} foto diunduh ke Downloads/shopee-produk/` +
          (bad.length ? ` · gagal: ${bad.map((r) => r.error).join('; ')}` : '')
      } catch (e) {
        status.textContent = `Gagal: ${e?.message ?? e}. Coba reload ekstensi di chrome://extensions lalu refresh halaman.`
      }
      go.disabled = false
    }
    // Tombol Unduh + status menempel di bawah panel (tidak perlu scroll).
    const foot = el('div', 'position:sticky;bottom:-14px;margin:12px -14px -14px;padding:12px 14px 14px;background:#fff;border-top:1px solid #eee;box-shadow:0 -6px 12px rgba(0,0,0,.06)')
    foot.append(go, status)
    panel.append(foot)
    document.body.append(panel)
  }

  function ensureButton() {
    const key = productKey(location.href)
    if (!key) {
      button?.remove()
      button = null
      closePanel()
      return
    }
    if (button) return
    button = el(
      'button',
      'position:fixed;left:20px;bottom:20px;z-index:2147483647;border:0;border-radius:999px;padding:12px 16px;' +
        'background:#ee4d2d;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer',
      '📷 Foto produk',
    )
    button.onclick = openPanel
    document.body.append(button)
  }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg?.type !== 'open') return
    if (productKey(location.href)) openPanel()
    else alert('Buka halaman produk Shopee dulu (alamat berisi -i.<toko>.<item> atau /product/<toko>/<item>).')
    reply({ ok: true })
  })

  // Shopee = SPA: pantau perubahan URL.
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href
      closePanel()
      ensureButton()
    }
  }, 800)
})()
