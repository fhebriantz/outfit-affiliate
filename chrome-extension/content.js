// Content script halaman Shopee: tombol "Foto produk" -> panel pilih gambar -> unduh.
// Mode antrian (products.json): panel menampilkan kode item & progres, tombol "Unduh & lanjut"
// membuka produk berikutnya di tab yang sama. Pemilihan foto tetap manual (tidak ada centang otomatis).
;(() => {
  if (window.__fotoProdukShopee) return // sudah dipasang (mis. disuntik ulang dari ikon toolbar)
  window.__fotoProdukShopee = true
  const CDN = /https?:\/\/[^"'()\s,]*?(?:susercontent\.com|cf\.shopee\.co\.id)\/file\/([A-Za-z0-9_-]+)/g
  let panel = null
  let button = null
  let lastUrl = ''
  let queue = null // [{ code, kategori, key, link }] dari products.json (null = belum dimuat / tidak ada)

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
  const keyStr = (k) => (k ? `${k.shop}/${k.item}` : '')

  async function loadQueue() {
    if (queue) return queue
    const res = await chrome.runtime.sendMessage({ type: 'queue' }).catch(() => null)
    queue = res?.items ?? []
    return queue
  }
  async function doneSet() {
    const { done = [] } = await chrome.storage.local.get('done')
    return new Set(done)
  }
  async function markDone(key) {
    const s = await doneSet()
    s.add(key)
    await chrome.storage.local.set({ done: [...s] })
  }
  /** Produk antrian berikutnya yang belum selesai/dilewati, selain produk yang sedang dibuka. */
  async function nextItem(currentKey) {
    const q = await loadQueue()
    const done = await doneSet()
    const { skipped = [] } = await chrome.storage.local.get('skipped')
    const skip = new Set(skipped)
    return q.find((p) => p.key !== currentKey && !done.has(p.key) && !skip.has(p.key)) ?? null
  }
  async function goNext(currentKey) {
    const n = await nextItem(currentKey)
    if (n) location.href = n.link
    else alert('Antrian selesai: semua produk di daftar sudah diunduh/dilewati.')
  }

  /** Semua gambar CDN di halaman, urut kemunculan (galeri produk ada di atas). */
  function collectImages() {
    const html = document.documentElement.innerHTML
    const ids = []
    const seen = new Set()
    for (const m of html.matchAll(CDN)) {
      const id = m[1].split('@')[0].replace(/_tn$/i, '')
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
  const btnStyle = (bg, fg = '#fff') =>
    `flex:1;border:0;border-radius:8px;padding:10px;background:${bg};color:${fg};font-weight:600;cursor:pointer`

  function closePanel() {
    panel?.remove()
    panel = null
  }

  async function openPanel() {
    const key = productKey(location.href)
    if (!key) return
    closePanel()
    const k = keyStr(key)
    const q = await loadQueue()
    const entry = q.find((p) => p.key === k)
    const done = await doneSet()
    const ids = collectImages()
    const picked = new Set()

    panel = el(
      'div',
      'position:fixed;inset:5% 5% auto auto;width:min(560px,90vw);max-height:85vh;overflow:auto;z-index:2147483647;' +
        'background:#fff;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.35);padding:14px;font:14px system-ui,sans-serif;color:#222',
    )
    const head = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px')
    const title = el('div', '')
    if (entry) {
      title.append(el('b', 'font-size:18px;color:#ee4d2d', entry.code), el('span', 'margin-left:8px;color:#666', entry.kategori ?? ''))
    } else {
      title.append(el('b', '', `Produk ${k}`), el('span', 'margin-left:8px;color:#b45309;font-size:12px', q.length ? '(tidak ada di antrian)' : ''))
    }
    head.append(title)
    const x = el('button', 'border:0;background:#eee;border-radius:6px;padding:4px 10px;cursor:pointer', 'Tutup')
    x.onclick = closePanel
    head.append(x)
    panel.append(head)
    if (q.length) {
      const n = q.filter((p) => done.has(p.key)).length
      panel.append(
        el('p', 'margin:0 0 6px;font-size:12px;color:#666', `Antrian: ${n}/${q.length} selesai${entry && done.has(k) ? ' · produk ini sudah pernah diunduh' : ''}`),
      )
    }
    panel.append(
      el(
        'p',
        'margin:0 0 10px;color:#666;font-size:12px',
        'Centang foto produk polos (urutan atas = galeri produk). Kalau ada foto galeri yang belum muncul, klik thumbnail galeri lalu tekan "Muat ulang gambar".',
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
        refresh()
      }
      cell.append(img, cb)
      grid.append(cell)
    }
    if (!ids.length) grid.append(el('p', 'grid-column:1/-1;color:#999', 'Belum ada gambar terdeteksi. Tunggu halaman selesai dimuat lalu "Muat ulang gambar".'))
    panel.append(grid)

    // Tombol + status menempel di bawah panel (tidak perlu scroll).
    const foot = el(
      'div',
      'position:sticky;bottom:-14px;margin:12px -14px -14px;padding:12px 14px 14px;background:#fff;border-top:1px solid #eee;box-shadow:0 -6px 12px rgba(0,0,0,.06)',
    )
    const row1 = el('div', 'display:flex;gap:8px')
    const row2 = el('div', 'display:flex;gap:8px;margin-top:8px')
    const go = el('button', btnStyle('#ee4d2d'), '')
    const dlOnly = el('button', btnStyle('#fde4dd', '#c2410c'), '')
    const skipBtn = el('button', btnStyle('#eee', '#333'), 'Lewati ›')
    const reload = el('button', btnStyle('#eee', '#333'), 'Muat ulang gambar')
    const status = el('p', 'margin:8px 0 0;font-size:13px;color:#333;font-weight:500')
    const inQueue = q.length > 0
    function refresh() {
      go.textContent = inQueue ? `Unduh (${picked.size}) & lanjut ›` : `Unduh (${picked.size})`
      dlOnly.textContent = `Unduh saja (${picked.size})`
      go.disabled = dlOnly.disabled = picked.size === 0
      go.style.opacity = dlOnly.style.opacity = picked.size ? '1' : '.5'
    }
    refresh()

    async function download(thenNext) {
      go.disabled = dlOnly.disabled = true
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
        if (rs.length - bad.length > 0) {
          await markDone(k)
          if (thenNext && !bad.length) {
            status.textContent += ' · membuka produk berikutnya…'
            setTimeout(() => goNext(k), 800)
            return
          }
        }
      } catch (e) {
        status.textContent = `Gagal: ${e?.message ?? e}. Coba reload ekstensi di chrome://extensions lalu refresh halaman.`
      }
      refresh()
    }
    go.onclick = () => download(inQueue)
    dlOnly.onclick = () => download(false)
    skipBtn.onclick = async () => {
      const { skipped = [] } = await chrome.storage.local.get('skipped')
      await chrome.storage.local.set({ skipped: [...new Set([...skipped, k])] })
      goNext(k)
    }
    reload.onclick = () => openPanel()

    row1.append(go)
    if (inQueue) row1.append(dlOnly)
    row2.append(reload)
    if (inQueue) row2.append(skipBtn)
    foot.append(row1, row2, status)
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

  /** Produk dari antrian dibuka -> panel terbuka sendiri setelah halaman sempat memuat galeri. */
  async function autoOpen() {
    const k = keyStr(productKey(location.href))
    if (!k) return
    const q = await loadQueue()
    if (!q.some((p) => p.key === k)) return
    setTimeout(() => {
      if (keyStr(productKey(location.href)) === k && !panel) openPanel()
    }, 2500)
  }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg?.type !== 'open') return
    if (productKey(location.href)) openPanel()
    else goNext('') // di luar halaman produk: mulai/lanjutkan antrian
    reply({ ok: true })
  })

  // Shopee = SPA: pantau perubahan URL.
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href
      closePanel()
      ensureButton()
      autoOpen()
    }
  }, 800)
})()
