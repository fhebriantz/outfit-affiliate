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
 *   { token, action:"file_get", id } -> isi 1 file (base64), hanya file di folder Generate/Generates.
 *   File yang sama ditimpa (setContent), jadi id/link tetap dan Drive menyimpan riwayat versinya.
 * Response: { ok, folderId, folderUrl, files: [{ name, id, url }] }
 */
const TOKEN = 'GANTI_DENGAN_TOKEN_RAHASIA'; // isi sendiri saat deploy, jangan di-commit
const GENERATE_FOLDER_ID = '1Bu2mST_e5F4T5msOREfJ8i16p8c5xMWR';
const GENERATES_SHARED_ID = '1MFGpgUgTtOhbhcqs76xc0MlShbltXVKW';
const BACKUP_FOLDER_NAME = 'ziyafits-backup-db'; // dibuat otomatis di My Drive
const BACKUP_NAMES = ['ziyafits-db.json', 'ziyafits-db-sebelum-restore.json'];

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

// File hanya boleh diubah/dibaca kalau ada di folder Generates atau Generate/<label>.
function allowed(file) {
  const ps = file.getParents();
  while (ps.hasNext()) {
    const p = ps.next();
    if (p.getId() === GENERATES_SHARED_ID) return true;
    const gp = p.getParents();
    while (gp.hasNext()) if (gp.next().getId() === GENERATE_FOLDER_ID) return true;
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

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
