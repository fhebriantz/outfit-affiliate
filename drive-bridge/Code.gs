/**
 * Penghubung Drive @ziyafits (Google Apps Script Web App).
 * Menyimpan HASIL (try-on & slide carousel) ke Drive: Generate/<nomor postingan>/.
 * Dijalankan sebagai akunmu, jadi file tersimpan di Drive-mu sendiri.
 *
 * Request (POST JSON):
 *   { token, label: "130", files: [ { name, url } | { name, data(base64), mime } ] }
 *   Tambah target: "generates" untuk menyimpan langsung (tanpa subfolder) ke folder
 *   bersama "Generates" (hasil try-on mentah, nama file = nomor postingan).
 *   { token, action:"manage", rename:[{id,name}], copy_to_generates:[{id,name}], trash:[id] } untuk merapikan file hasil.
 *   { token, action:"backup_put", name, content } -> TIMPA 1 file backup database (JSON) di folder BACKUP_FOLDER_NAME.
 *   { token, action:"backup_get", name } -> baca isi file backup itu lagi (untuk restore).
 *   { token, action:"generates_get", label } -> ambil foto hasil <label>.jpg/.png dari folder Generates
 *   (base64), dipakai halaman Variasi untuk konten recap tanpa generate baru.
 *   { token, action:"post_files", label } -> daftar file di Generate/<label> ({id,name,mime,size}), untuk antrian Buffer.
 *   { token, action:"file_get", id } -> isi 1 file (base64), hanya file di folder Generate/Generates/Foto Produk.
 *   { token, action:"product_index" } -> semua folder produk di "Foto Produk" + isinya, dalam 1 panggilan.
 *   { token, action:"product_ensure", folders:[{name, text}] } -> buat folder produk yang belum ada (+ link-shopee.txt).
 *   { token, action:"product_migrate" } -> pindahkan folder kode item (mis. "B 130") dari Generate ke "Foto Produk".
 *   { token, action:"video_start", label, size, mime, ext } -> siapkan upload video ke Generate/<label>, nama otomatis
 *   <label>-video.mp4 (kalau sudah ada: <label>-video-1.mp4, -2, dst). Jawab { upload_url, name, folderUrl }.
 *   { token, action:"video_chunk", upload_url, start, total, data(base64) } -> kirim 1 potongan video (maks ~10 MB)
 *   ke Drive. Jawab { done:false, next } atau { done:true, id, name, url, count, folderUrl }.
 *   { token, action:"video_list", label } -> daftar video di Generate/<label> (video utama dulu) + folderUrl.
 *   File yang sama ditimpa (setContent), jadi id/link tetap dan Drive menyimpan riwayat versinya.
 * Response: { ok, folderId, folderUrl, files: [{ name, id, url }] }
 */
const TOKEN = 'GANTI_DENGAN_TOKEN_RAHASIA'; // isi sendiri saat deploy, jangan di-commit
const GENERATE_FOLDER_ID = '1Bu2mST_e5F4T5msOREfJ8i16p8c5xMWR';
const GENERATES_SHARED_ID = '1MFGpgUgTtOhbhcqs76xc0MlShbltXVKW';
const BACKUP_FOLDER_NAME = 'ziyafits-backup-db'; // dibuat otomatis di My Drive
const BACKUP_NAMES = ['ziyafits-db.json', 'ziyafits-db-sebelum-restore.json'];
const PRODUCT_FOLDER_NAME = 'Foto Produk'; // dibuat otomatis di My Drive; isinya folder per kode item
const PRODUCT_CODE_RE = /^[A-Z] \d{3}$/;   // nama folder produk, mis. "B 130"

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    if (body.token !== TOKEN) return out({ ok: false, error: 'unauthorized' });
    if (body.action === 'manage') return out(manage(body));
    if (body.action === 'backup_put') return out(backupPut(body));
    if (body.action === 'backup_get') return out(backupGet(body));
    if (body.action === 'generates_get') return out(generatesGet(body));
    if (body.action === 'post_files') return out(postFiles(body));
    if (body.action === 'file_get') return out(fileGet(body));
    if (body.action === 'product_index') return out(productIndex());
    if (body.action === 'product_ensure') return out(productEnsure(body));
    if (body.action === 'product_migrate') return out(productMigrate());
    if (body.action === 'video_start') return out(videoStart(body));
    if (body.action === 'video_chunk') return out(videoChunk(body));
    if (body.action === 'video_list') return out(videoList(body));
    const label = String(body.label || '').trim();
    if (!/^[A-Za-z0-9 _-]{1,40}$/.test(label)) return out({ ok: false, error: 'label tidak valid' });
    const files = Array.isArray(body.files) ? body.files.slice(0, 10) : [];
    if (!files.length) return out({ ok: false, error: 'files kosong' });

    let folder;
    if (body.target === 'generates') {
      folder = DriveApp.getFolderById(GENERATES_SHARED_ID);
    } else {
      const parent = DriveApp.getFolderById(GENERATE_FOLDER_ID);
      const it = parent.getFoldersByName(label);
      folder = it.hasNext() ? it.next() : parent.createFolder(label);
    }

    const saved = files.map(function (f) {
      const name = String(f.name || 'hasil.jpg').replace(/[\\/]/g, '-').slice(0, 100);
      let blob;
      if (f.url) {
        const r = UrlFetchApp.fetch(String(f.url), { muteHttpExceptions: true, followRedirects: true });
        if (r.getResponseCode() !== 200) return { name: name, error: 'HTTP ' + r.getResponseCode() };
        blob = r.getBlob().setName(name);
      } else {
        blob = Utilities.newBlob(Utilities.base64Decode(String(f.data || '')), String(f.mime || 'image/jpeg'), name);
      }
      const file = folder.createFile(blob);
      return { name: name, id: file.getId(), url: file.getUrl() };
    });
    return out({ ok: true, folderId: folder.getId(), folderUrl: folder.getUrl(), files: saved });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

// File hanya boleh diubah/dibaca kalau ada di folder Generates, Generate/<label>, atau Foto Produk/<kode>.
function allowed(file) {
  const productRootId = productRoot().getId();
  const ps = file.getParents();
  while (ps.hasNext()) {
    const p = ps.next();
    if (p.getId() === GENERATES_SHARED_ID) return true;
    const gp = p.getParents();
    while (gp.hasNext()) {
      const id = gp.next().getId();
      if (id === GENERATE_FOLDER_ID || id === productRootId) return true;
    }
  }
  return false;
}

// Ganti nama / buang file hasil (hanya file di dalam folder Generate atau Generates).
// { token, action:"manage", rename:[{id,name}], copy_to_generates:[{id,name}], trash:[id] }
function manage(body) {
  const res = { ok: true, renamed: [], trashed: [], errors: [] };
  (body.rename || []).slice(0, 20).forEach(function (r) {
    try {
      const f = DriveApp.getFileById(String(r.id));
      if (!allowed(f)) throw new Error('di luar folder hasil');
      f.setName(String(r.name).replace(/[\\/]/g, '-').slice(0, 100));
      res.renamed.push(r.id);
    } catch (err) { res.errors.push({ id: r.id, error: String(err) }); }
  });
  (body.copy_to_generates || []).slice(0, 20).forEach(function (c) {
    try {
      const f = DriveApp.getFileById(String(c.id));
      if (!allowed(f)) throw new Error('di luar folder hasil');
      const copy = f.makeCopy(String(c.name).replace(/[\\/]/g, '-').slice(0, 100), DriveApp.getFolderById(GENERATES_SHARED_ID));
      res.copied = (res.copied || []).concat([{ id: c.id, newId: copy.getId() }]);
    } catch (err) { res.errors.push({ id: c.id, error: String(err) }); }
  });
  (body.trash || []).slice(0, 20).forEach(function (id) {
    try {
      const f = DriveApp.getFileById(String(id));
      if (!allowed(f)) throw new Error('di luar folder hasil');
      f.setTrashed(true);
      res.trashed.push(id);
    } catch (err) { res.errors.push({ id: id, error: String(err) }); }
  });
  return res;
}

// ---------- Backup database (1 file JSON yang selalu ditimpa) ----------
function backupFolder() {
  const it = DriveApp.getRootFolder().getFoldersByName(BACKUP_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(BACKUP_FOLDER_NAME);
}
function backupName(body) {
  const name = String(body.name || BACKUP_NAMES[0]);
  if (BACKUP_NAMES.indexOf(name) < 0) throw new Error('nama file backup tidak diizinkan');
  return name;
}
function backupFile(name) {
  const it = backupFolder().getFilesByName(name);
  return it.hasNext() ? it.next() : null;
}
function backupPut(body) {
  const name = backupName(body);
  const content = String(body.content || '');
  JSON.parse(content); // tolak isi yang bukan JSON valid
  let file = backupFile(name);
  if (file) file.setContent(content);
  else file = backupFolder().createFile(name, content, 'application/json');
  return { ok: true, id: file.getId(), url: file.getUrl(), updated: file.getLastUpdated().toISOString(), size: content.length };
}
function backupGet(body) {
  const name = backupName(body);
  const file = backupFile(name);
  if (!file) return { ok: false, error: 'file backup belum ada di Drive' };
  return { ok: true, id: file.getId(), url: file.getUrl(), updated: file.getLastUpdated().toISOString(), content: file.getBlob().getDataAsString('UTF-8') };
}

// ---------- Ambil foto hasil dari folder Generates (hanya baca) ----------
// { token, action:"generates_get", label } -> { ok, name, mime, data(base64) }
// Kalau ada beberapa file "<label>.*", diambil yang paling baru diubah.
function generatesGet(body) {
  const label = String(body.label || '').trim();
  if (!/^[A-Za-z0-9 _-]{1,40}$/.test(label)) return { ok: false, error: 'label tidak valid' };
  const folder = DriveApp.getFolderById(GENERATES_SHARED_ID);
  let best = null;
  ['.jpg', '.jpeg', '.png'].forEach(function (ext) {
    const it = folder.getFilesByName(label + ext);
    while (it.hasNext()) {
      const f = it.next();
      if (f.isTrashed()) continue;
      if (!best || f.getLastUpdated() > best.getLastUpdated()) best = f;
    }
  });
  if (!best) return { ok: false, error: 'foto ' + label + ' tidak ada di Generates' };
  const blob = best.getBlob();
  return { ok: true, name: best.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

// ---------- Antrian Buffer (hanya baca) ----------
// { token, action:"post_files", label } -> { ok, files:[{id,name,mime,size}] } dari Generate/<label>
function postFiles(body) {
  const label = String(body.label || '').trim();
  if (!/^[A-Za-z0-9 _-]{1,40}$/.test(label)) return { ok: false, error: 'label tidak valid' };
  const it = DriveApp.getFolderById(GENERATE_FOLDER_ID).getFoldersByName(label);
  if (!it.hasNext()) return { ok: false, error: 'folder Generate/' + label + ' tidak ada' };
  const files = [];
  const fi = it.next().getFiles();
  while (fi.hasNext()) {
    const f = fi.next();
    if (f.isTrashed()) continue;
    files.push({ id: f.getId(), name: f.getName(), mime: f.getMimeType(), size: f.getSize() });
  }
  return { ok: true, files: files };
}

// { token, action:"file_get", id } -> { ok, name, mime, data(base64) }
function fileGet(body) {
  const f = DriveApp.getFileById(String(body.id || ''));
  if (!allowed(f)) return { ok: false, error: 'di luar folder hasil' };
  if (f.getSize() > 45 * 1024 * 1024) return { ok: false, error: 'file terlalu besar (maks 45 MB)' };
  const blob = f.getBlob();
  return { ok: true, name: f.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

// ---------- Foto produk (folder per kode item) ----------
function productRoot() {
  const it = DriveApp.getRootFolder().getFoldersByName(PRODUCT_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(PRODUCT_FOLDER_NAME);
}

// { token, action:"product_index" } -> { ok, folders:[{ name, id, files:[{id,name,mime,size,updated}] }] }
function productIndex() {
  const folders = [];
  const it = productRoot().getFolders();
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed()) continue;
    const files = [];
    const fi = f.getFiles();
    while (fi.hasNext()) {
      const x = fi.next();
      if (x.isTrashed()) continue;
      files.push({ id: x.getId(), name: x.getName(), mime: x.getMimeType(), size: x.getSize(), updated: x.getLastUpdated().toISOString() });
    }
    folders.push({ name: f.getName(), id: f.getId(), files: files });
  }
  return { ok: true, rootId: productRoot().getId(), folders: folders };
}

// { token, action:"product_ensure", folders:[{name, text}] } -> buat folder yang belum ada + link-shopee.txt
function productEnsure(body) {
  const root = productRoot();
  const created = [];
  const errors = [];
  (body.folders || []).slice(0, 100).forEach(function (x) {
    const name = String(x.name || '').trim();
    if (!PRODUCT_CODE_RE.test(name)) { errors.push({ name: name, error: 'nama tidak valid' }); return; }
    if (root.getFoldersByName(name).hasNext()) return;
    const f = root.createFolder(name);
    if (x.text) f.createFile('link-shopee.txt', String(x.text).slice(0, 2000), 'text/plain');
    created.push(name);
  });
  return { ok: true, created: created, errors: errors };
}

// { token, action:"product_migrate" } -> pindahkan Generate/<kode item> ke Foto Produk (gabung kalau sudah ada)
function productMigrate() {
  const root = productRoot();
  const moved = [];
  const merged = [];
  const it = DriveApp.getFolderById(GENERATE_FOLDER_ID).getFolders();
  while (it.hasNext()) {
    const f = it.next();
    const name = f.getName();
    if (f.isTrashed() || !PRODUCT_CODE_RE.test(name)) continue;
    const ex = root.getFoldersByName(name);
    if (!ex.hasNext()) { f.moveTo(root); moved.push(name); continue; }
    const dest = ex.next();
    const fi = f.getFiles();
    while (fi.hasNext()) {
      const x = fi.next();
      if (x.getName() === 'link-shopee.txt' && dest.getFilesByName('link-shopee.txt').hasNext()) x.setTrashed(true);
      else x.moveTo(dest);
    }
    f.setTrashed(true);
    merged.push(name);
  }
  return { ok: true, moved: moved, merged: merged };
}

// ---------- Video final (upload bertahap lewat Drive API resumable) ----------
// Video bisa puluhan MB, jadi dikirim per potongan; Apps Script meneruskan tiap potongan ke sesi
// upload Drive (https://developers.google.com/drive/api/guides/manage-uploads#resumable).
const VIDEO_MAX_BYTES = 500 * 1024 * 1024;
const UPLOAD_URL_RE = /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/;

function validLabel(body) {
  const label = String(body.label || '').trim();
  if (!/^[A-Za-z0-9 _-]{1,40}$/.test(label)) throw new Error('label tidak valid');
  return label;
}
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Video di folder: <label>-video.<ext> (urutan 0) lalu <label>-video-1, -2, ... (urut nomor).
function videosIn(folder, label) {
  const re = new RegExp('^' + escRe(label) + '-video(?:-(\\d+))?\\.(mp4|mov|m4v)$', 'i');
  const list = [];
  const fi = folder.getFiles();
  while (fi.hasNext()) {
    const f = fi.next();
    if (f.isTrashed()) continue;
    const m = f.getName().match(re);
    if (m) list.push({ id: f.getId(), name: f.getName(), size: f.getSize(), url: f.getUrl(), n: m[1] ? Number(m[1]) : 0 });
  }
  return list.sort(function (a, b) { return a.n - b.n; });
}

function generateFolder(label, create) {
  const parent = DriveApp.getFolderById(GENERATE_FOLDER_ID);
  const it = parent.getFoldersByName(label);
  if (it.hasNext()) return it.next();
  return create ? parent.createFolder(label) : null;
}

function videoStart(body) {
  const label = validLabel(body);
  const size = Number(body.size);
  if (!(size > 0) || size > VIDEO_MAX_BYTES) return { ok: false, error: 'ukuran video tidak valid (maks 500 MB)' };
  const ext = /^(mp4|mov|m4v)$/i.test(String(body.ext || '')) ? String(body.ext).toLowerCase() : 'mp4';
  const mime = /^video\/[a-z0-9.+-]+$/i.test(String(body.mime || '')) ? String(body.mime) : 'video/mp4';
  const folder = generateFolder(label, true);
  const vids = videosIn(folder, label);
  const next = vids.length ? Math.max.apply(null, vids.map(function (v) { return v.n; })) + 1 : 0;
  const name = label + '-video' + (next ? '-' + next : '') + '.' + ext;
  const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'X-Upload-Content-Type': mime,
      'X-Upload-Content-Length': String(size),
    },
    payload: JSON.stringify({ name: name, parents: [folder.getId()], mimeType: mime }),
    muteHttpExceptions: true,
  });
  if (r.getResponseCode() !== 200) return { ok: false, error: 'Drive menolak upload: HTTP ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 200) };
  const h = r.getHeaders();
  let loc = '';
  Object.keys(h).forEach(function (k) { if (k.toLowerCase() === 'location') loc = String(h[k]); });
  if (!loc) return { ok: false, error: 'Drive tidak memberi alamat upload' };
  return { ok: true, name: name, upload_url: loc, folderId: folder.getId(), folderUrl: folder.getUrl() };
}

function videoChunk(body) {
  const url = String(body.upload_url || '');
  if (!UPLOAD_URL_RE.test(url)) return { ok: false, error: 'upload_url tidak valid' };
  const start = Number(body.start);
  const total = Number(body.total);
  const bytes = Utilities.base64Decode(String(body.data || ''));
  if (!(start >= 0) || !(total > 0) || !bytes.length || start + bytes.length > total) return { ok: false, error: 'potongan video tidak valid' };
  const end = start + bytes.length - 1;
  const r = UrlFetchApp.fetch(url, {
    method: 'put',
    contentType: 'application/octet-stream',
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + total },
    payload: bytes,
    muteHttpExceptions: true,
  });
  const code = r.getResponseCode();
  if (code === 308) {
    // Drive memberi tahu sampai byte mana yang sudah diterima (header Range: bytes=0-N).
    let range = '';
    const h = r.getHeaders();
    Object.keys(h).forEach(function (k) { if (k.toLowerCase() === 'range') range = String(h[k]); });
    const m = range.match(/-(\d+)$/);
    return { ok: true, done: false, next: m ? Number(m[1]) + 1 : 0 };
  }
  if (code !== 200 && code !== 201) return { ok: false, error: 'Drive menolak potongan: HTTP ' + code + ' ' + r.getContentText().slice(0, 200) };
  const info = JSON.parse(r.getContentText());
  const file = DriveApp.getFileById(info.id);
  const folder = file.getParents().next();
  const label = folder.getName();
  return {
    ok: true, done: true, id: info.id, name: file.getName(), url: file.getUrl(),
    count: videosIn(folder, label).length, folderUrl: folder.getUrl(),
  };
}

function videoList(body) {
  const label = validLabel(body);
  const folder = generateFolder(label, false);
  if (!folder) return { ok: true, folderUrl: '', files: [] };
  return { ok: true, folderUrl: folder.getUrl(), files: videosIn(folder, label) };
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
