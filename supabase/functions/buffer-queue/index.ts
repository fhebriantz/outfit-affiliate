import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { decodeBase64 } from 'jsr:@std/encoding@1/base64'

// Antrian posting ke Buffer (TikTok / Instagram / Facebook) tanpa sesi Claude.
//
// Alur:
//   Status: siap -> mengirim -> antri -> terkirim (jam slot lewat) | gagal.
//   1. Di app, postingan yang sudah lengkap ditandai "Siap posting"
//      (postings.buffer_status = 'siap', caption disimpan di buffer_caption).
//   2. Fungsi ini (dipanggil pg_cron tiap jam, atau tombol di app) mengambil file
//      hasil dari Drive Generate/<label> lewat jembatan Apps Script, mengunggahnya
//      ke Buffer, lalu membuat 1 post per channel dengan mode addToQueue, jadi
//      Buffer menaruhnya di slot jadwal channel berikutnya.
//   3. Channel bermode notifikasi (mis. TikTok): di jam slot, app Buffer di HP
//      mengingatkan; user menambah lagu + label AI lalu posting sendiri.
//
// Body (POST JSON):
//   { token, action: "fill" }                    -> cron: isi antrian semua user (token = IMPORT_TOKEN / app_secrets)
//   { action: "fill" }            + JWT user     -> isi antrian milik user ini
//   { action: "send", posting_id } + JWT user    -> kirim 1 postingan sekarang ke antrian Buffer
//   { action: "channels" }        + JWT user     -> daftar channel Buffer (untuk halaman Pengaturan)
//   { action: "sync", posting_id } + JWT user    -> samakan jadwal/status 1 postingan dengan Buffer
//
// Sinkron: tiap fill (cron/tombol), postingan "antri" dicek ke Buffer. Jadwal yang digeser
// di Buffer ikut tersimpan; postingan jadi "terkirim" kalau semua post-nya sudah terkirim
// atau hilang dari Buffer (post mode notifikasi hilang setelah selesai).
//
// Deploy: Edge Function "buffer-queue", verify_jwt = false (JWT dicek di sini).
// API key Buffer disimpan per user di settings.buffer_api_key (dilindungi RLS,
// tidak ikut backup Drive).

const CRON_TOKEN = Deno.env.get('IMPORT_TOKEN') ?? ''
const GQL = 'https://api.buffer.com'
const UPLOADS = 'https://uploads.buffer.com/uploads'

type Json = Record<string, unknown>
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  })
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface ChannelCfg {
  id: string
  service: string // tiktok | instagram | facebook | ...
  name?: string
  enabled: boolean
  notification: boolean // true = mode notifikasi (posting manual dari HP)
  account?: string | null // ziyafits | dyafits | oyafits; kosong = ikut nama channel
}

interface SettingsRow {
  user_id: string
  buffer_api_key: string | null
  buffer_org_id: string | null
  buffer_channels: ChannelCfg[] | null
  buffer_max_ahead: number | null
  drive_bridge_url: string | null
  drive_bridge_token: string | null
}

interface PostingRow {
  id: string
  user_id: string
  label: string | null
  hook: string | null
  account: string | null
  buffer_status: string | null
  buffer_media: string | null
  buffer_caption: string | null
  buffer_posts: SentPost[] | null
}

interface SentPost {
  channel_id: string
  service: string
  post_id: string
  due_at: string | null
  notification: boolean
  /** Hasil sinkron terakhir dari Buffer: scheduled | sending | sent | error | draft | needs_approval | removed. */
  state?: string
  sent_at?: string | null
  synced_at?: string
}

// ---------- Akun & penyimpanan sementara ----------
const ACCOUNTS = ['ziyafits', 'dyafits', 'oyafits']
const DEFAULT_ACCOUNT = 'ziyafits'
const MEDIA_BUCKET = 'buffer-media'
const POSTING_COLS = 'id,user_id,label,hook,account,buffer_status,buffer_media,buffer_caption,buffer_posts'

const postingAccount = (p: PostingRow) => {
  const a = (p.account ?? '').trim().toLowerCase()
  return ACCOUNTS.includes(a) ? a : DEFAULT_ACCOUNT
}
const channelAccount = (c: ChannelCfg) => {
  const a = (c.account ?? '').trim().toLowerCase() || (c.name ?? '').trim().toLowerCase()
  return ACCOUNTS.includes(a) ? a : null
}

/** File yang diupload di app (bucket buffer-media, folder <user_id>/<label>). */
async function storedFiles(sb: SupabaseClient, userId: string, label: string): Promise<string[]> {
  const { data, error } = await sb.storage.from(MEDIA_BUCKET).list(`${userId}/${label}`, { limit: 100 })
  if (error) return []
  return (data ?? []).map((f) => f.name).filter((n) => n && !n.startsWith('.'))
}

// ---------- Buffer API ----------
async function gql(key: string, query: string, variables: Json = {}) {
  const r = await fetch(GQL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, variables }),
  })
  const text = await r.text()
  let body: { data?: Json; errors?: { message: string }[] }
  try {
    body = JSON.parse(text)
  } catch {
    throw new Error(`Buffer HTTP ${r.status}: ${text.slice(0, 200)}`)
  }
  if (body.errors?.length) throw new Error(`Buffer: ${body.errors.map((e) => e.message).join('; ')}`)
  if (!r.ok) throw new Error(`Buffer HTTP ${r.status}`)
  return body.data ?? {}
}

async function orgId(key: string): Promise<string> {
  const d = await gql(key, 'query { account { organizations { id name } } }')
  const orgs = ((d.account as Json)?.organizations ?? []) as { id: string }[]
  if (!orgs.length) throw new Error('Akun Buffer tidak punya organisasi')
  return orgs[0].id
}

async function listChannels(key: string, org: string) {
  const d = await gql(
    key,
    'query($input: ChannelsInput!) { channels(input: $input) { id name service type isDisconnected } }',
    { input: { organizationId: org } },
  )
  return (d.channels ?? []) as { id: string; name: string; service: string; type: string; isDisconnected: boolean }[]
}

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)))

interface Asset {
  id: string
  status?: string
  source?: string
}

async function uploadAsset(key: string, org: string, name: string, bytes: Uint8Array): Promise<Asset> {
  const r = await fetch(UPLOADS, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Tus-Resumable': '1.0.0',
      'Content-Type': 'application/offset+octet-stream',
      'Upload-Length': String(bytes.byteLength),
      'Upload-Metadata': `filename ${b64(name)},organizationId ${b64(org)}`,
    },
    body: bytes,
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`Upload ${name} ke Buffer gagal (HTTP ${r.status}): ${text.slice(0, 200)}`)
  const asset = JSON.parse(text) as Asset
  if (!asset.id) throw new Error(`Upload ${name}: jawaban Buffer tanpa id`)
  // Video biasanya diproses dulu: tunggu sampai siap (maks ~70 dtk).
  let wait = 5000
  let waited = 0
  while (asset.status === 'processing' && waited < 70000) {
    await new Promise((res) => setTimeout(res, wait))
    waited += wait
    wait = Math.min(wait * 2, 20000)
    const d = await gql(
      key,
      'query($input: AssetsInput!) { assets(input: $input) { edges { node { id status } } } }',
      { input: { organizationId: org, ids: [asset.id] } },
    )
    const node = (((d.assets as Json)?.edges ?? []) as { node: Asset }[])[0]?.node
    if (node?.status) asset.status = node.status
  }
  if (asset.status === 'failed') throw new Error(`Buffer gagal memproses ${name}`)
  if (asset.status === 'processing') throw new Error(`${name} masih diproses Buffer, coba lagi nanti`)
  return asset
}

const CREATE_POST = `mutation($input: CreatePostInput!) {
  createPost(input: $input) {
    __typename
    ... on PostActionSuccess { post { id dueAt } }
    ... on MutationError { message }
  }
}`

function metadataFor(service: string, video: boolean, hook: string): Json | undefined {
  if (service === 'tiktok') return { tiktok: { isAiGenerated: true, ...(hook ? { title: hook.slice(0, 90) } : {}) } }
  if (service === 'instagram') return { instagram: { type: video ? 'reel' : 'post', shouldShareToFeed: true, isAiGenerated: true } }
  if (service === 'facebook') return { facebook: { type: video ? 'reel' : 'post' } }
  return undefined
}

async function createPost(
  key: string,
  ch: ChannelCfg,
  text: string,
  assets: Asset[],
  video: boolean,
  hook: string,
): Promise<SentPost> {
  const notification = ch.notification && ['tiktok', 'instagram', 'youtube'].includes(ch.service)
  const input = (byUrl: boolean): Json => ({
    channelId: ch.id,
    text,
    mode: 'addToQueue',
    schedulingType: notification ? 'notification' : 'automatic',
    source: 'outfit-affiliate',
    assets: assets.map((a) => {
      const ref = byUrl && a.source ? { url: a.source } : { id: a.id }
      return video ? { video: ref } : { image: ref }
    }),
    metadata: metadataFor(ch.service, video, hook),
  })
  let d: Json
  try {
    d = await gql(key, CREATE_POST, { input: input(false) })
  } catch (e) {
    // Cadangan bila skema aset meminta URL, bukan id.
    if (!/id|url|asset/i.test(String(e))) throw e
    d = await gql(key, CREATE_POST, { input: input(true) })
  }
  const res = d.createPost as { __typename: string; post?: { id: string; dueAt: string | null }; message?: string }
  if (!res?.post) throw new Error(`${ch.service} ${ch.name ?? ''}: ${res?.message ?? 'gagal membuat post'}`)
  return { channel_id: ch.id, service: ch.service, post_id: res.post.id, due_at: res.post.dueAt, notification }
}

// ---------- Sinkron jadwal/status dari Buffer ----------

const GET_POST = 'query($input: PostInput!) { post(input: $input) { status dueAt sentAt } }'

/** Ambil kondisi terbaru 1 post. Post yang dihapus/hilang di Buffer -> state "removed". */
async function syncSentPost(key: string, sp: SentPost): Promise<SentPost> {
  const now = new Date().toISOString()
  try {
    const d = await gql(key, GET_POST, { input: { id: sp.post_id } })
    const post = d.post as { status: string; dueAt: string | null; sentAt: string | null } | null
    if (!post) return { ...sp, state: 'removed', synced_at: now }
    return { ...sp, due_at: post.dueAt ?? sp.due_at, state: post.status, sent_at: post.sentAt, synced_at: now }
  } catch (e) {
    // Post TikTok/IG mode notifikasi hilang dari Buffer setelah selesai; dihapus manual juga begini.
    if (/not found/i.test(String(e))) return { ...sp, state: 'removed', synced_at: now }
    throw e
  }
}

const postDone = (sp: SentPost) => sp.state === 'sent' || sp.state === 'removed'

/**
 * Samakan jadwal & status postingan "antri"/"terkirim" dengan Buffer.
 * Postingan jadi "terkirim" kalau semua post-nya sudah terkirim atau hilang dari Buffer.
 */
async function syncPosting(sb: SupabaseClient, key: string, p: PostingRow) {
  const posts = p.buffer_posts ?? []
  if (!posts.length) return { posting: p.label, status: p.buffer_status, posts }
  const synced: SentPost[] = []
  for (const sp of posts) synced.push(await syncSentPost(key, sp))
  const status = synced.every(postDone) ? 'terkirim' : 'antri'
  const errors = synced.filter((x) => x.state === 'error').map((x) => `${x.service}: post error di Buffer`)
  await sb
    .from('postings')
    .update({ buffer_status: status, buffer_posts: synced, buffer_error: errors.length ? errors.join(' | ') : null })
    .eq('id', p.id)
    .in('buffer_status', ['antri', 'terkirim'])
  return { posting: p.label, status, posts: synced }
}

// ---------- Drive (Apps Script) ----------
async function bridge(s: SettingsRow, payload: Json) {
  if (!s.drive_bridge_url || !s.drive_bridge_token) throw new Error('Jembatan Drive belum diisi di Pengaturan')
  const r = await fetch(s.drive_bridge_url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: s.drive_bridge_token, ...payload }),
    redirect: 'follow',
  })
  const text = await r.text()
  let out: Json
  try {
    out = JSON.parse(text)
  } catch {
    throw new Error('Jawaban Drive tidak dikenali (Code.gs sudah di-deploy ulang?)')
  }
  if (!out.ok) throw new Error(`Drive: ${out.error ?? 'gagal'}`)
  return out
}

interface DriveFile {
  id: string
  name: string
  mime: string
}

/**
 * Pilih file postingan: carousel = <label>-<n>-<nama>.jpg urut n;
 * video = <label>-video.mp4 (tanpa nomor), kalau tidak ada pakai <label>-video-N.mp4 dengan N terkecil.
 */
function pickFiles(label: string, files: DriveFile[], video: boolean): DriveFile[] {
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (video) {
    const re = new RegExp(`^${esc}-video(?:-(\\d+))?\\.(mp4|mov|m4v)$`, 'i')
    const rank = (name: string) => {
      const m = name.match(re)
      return m ? (m[1] ? Number(m[1]) : 0) : Infinity
    }
    const v = files.filter((f) => re.test(f.name)).sort((a, b) => rank(a.name) - rank(b.name))
    const any = v.length ? v : files.filter((f) => /\.(mp4|mov|m4v)$/i.test(f.name) && !/-v\d+-/i.test(f.name))
    return any.slice(0, 1)
  }
  const re = new RegExp(`^${esc}-(\\d+)-[a-z]+\\.(jpe?g|png)$`, 'i')
  return files
    .filter((f) => re.test(f.name))
    .sort((a, b) => Number(a.name.match(re)![1]) - Number(b.name.match(re)![1]))
    .slice(0, 10)
}

// ---------- Kirim 1 postingan ----------
async function sendPosting(sb: SupabaseClient, s: SettingsRow, p: PostingRow) {
  const key = s.buffer_api_key
  if (!key) throw new Error('API key Buffer belum diisi di Pengaturan')
  const account = postingAccount(p)
  // Hanya channel milik akun tujuan postingan ini.
  const channels = (s.buffer_channels ?? []).filter((c) => c.enabled && channelAccount(c) === account)
  if (!channels.length) throw new Error(`Belum ada channel Buffer aktif untuk akun @${account} (cek Pengaturan)`)
  const label = (p.label ?? '').trim()
  if (!label) throw new Error('Postingan belum punya nomor/label')
  const text = (p.buffer_caption ?? '').trim()
  if (!text) throw new Error('Caption kosong')
  const video = p.buffer_media === 'video'
  const already = new Set((p.buffer_posts ?? []).map((x) => x.channel_id))
  if (channels.every((c) => already.has(c.id))) {
    await sb.from('postings').update({ buffer_status: 'antri' }).eq('id', p.id)
    return { posting: label, status: 'antri', sent: [], errors: [] }
  }

  // 1) File yang diupload langsung di app (penyimpanan sementara); 2) Drive hanya untuk ziyafits.
  const stored = await storedFiles(sb, s.user_id, label)
  let picked = pickFiles(label, stored.map((n) => ({ id: n, name: n, mime: '' })), video)
  const fromStorage = picked.length > 0
  if (!fromStorage) {
    if (account !== DEFAULT_ACCOUNT)
      throw new Error(
        video
          ? `Video @${account} (${label}-video.mp4) belum diupload di app`
          : `Sampul & katalog @${account} (${label}-1-sampul.jpg dst) belum diupload di app`,
      )
    const list = await bridge(s, { action: 'post_files', label })
    picked = pickFiles(label, (list.files ?? []) as DriveFile[], video)
  }
  if (!picked.length)
    throw new Error(
      video
        ? `Video ${label}-video.mp4 tidak ada di Drive Generate/${label}`
        : `Slide (${label}-1-sampul.jpg dst) tidak ada di Drive Generate/${label}`,
    )

  let org = s.buffer_org_id
  if (!org) {
    org = await orgId(key)
    await sb.from('settings').update({ buffer_org_id: org }).eq('user_id', s.user_id)
  }

  const assets: Asset[] = []
  for (const f of picked) {
    if (fromStorage) {
      const { data: blob, error: de } = await sb.storage.from(MEDIA_BUCKET).download(`${s.user_id}/${label}/${f.name}`)
      if (de || !blob) throw new Error(`Gagal mengambil ${f.name} dari penyimpanan: ${de?.message ?? 'kosong'}`)
      assets.push(await uploadAsset(key, org, f.name, new Uint8Array(await blob.arrayBuffer())))
    } else {
      const got = await bridge(s, { action: 'file_get', id: f.id })
      assets.push(await uploadAsset(key, org, f.name, decodeBase64(String(got.data ?? ''))))
    }
  }

  const hook = (p.hook ?? '').replace(/\|/g, ' ').trim()
  const sent: SentPost[] = []
  const errors: string[] = []
  // Jangan kirim ulang ke channel yang sudah berhasil (mis. percobaan sebelumnya gagal sebagian).
  for (const ch of channels) {
    if (already.has(ch.id)) continue
    try {
      sent.push(await createPost(key, ch, text, assets, video, hook))
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  const allPosts = [...(p.buffer_posts ?? []), ...sent]
  const status = allPosts.length ? 'antri' : 'gagal'
  // Sudah masuk ke semua channel tujuan: hapus file sementara. Kalau ada yang gagal, simpan untuk coba lagi.
  if (fromStorage && sent.length > 0 && errors.length === 0) {
    await sb.storage.from(MEDIA_BUCKET).remove(stored.map((n) => `${s.user_id}/${label}/${n}`))
  }
  await sb
    .from('postings')
    .update({
      buffer_status: status,
      buffer_posts: allPosts,
      buffer_error: errors.length ? errors.join(' | ').slice(0, 1000) : null,
      buffer_sent_at: new Date().toISOString(),
    })
    .eq('id', p.id)
  return { posting: label, status, sent, errors }
}

// ---------- Isi antrian ----------
const lastDue = (p: PostingRow) =>
  Math.max(0, ...(p.buffer_posts ?? []).map((x) => (x.due_at ? Date.parse(x.due_at) : 0)))

async function fillFor(sb: SupabaseClient, s: SettingsRow) {
  if (!s.buffer_api_key || !(s.buffer_channels ?? []).some((c) => c.enabled)) return { user: s.user_id, skipped: 'belum diatur' }
  const now = Date.now()
  const { data: queued } = await sb
    .from('postings')
    .select(POSTING_COLS)
    .eq('user_id', s.user_id)
    .in('buffer_status', ['antri', 'mengirim'])
  // Samakan jadwal & status dengan Buffer. Kalau Buffer tidak bisa dihubungi,
  // pakai aturan lama: jam slot sudah lewat = terkirim.
  let doneCount = 0
  for (const p of ((queued ?? []) as PostingRow[]).filter((x) => x.buffer_status === 'antri')) {
    try {
      const r = await syncPosting(sb, s.buffer_api_key as string, p)
      if (r.status === 'terkirim') doneCount++
    } catch {
      if (lastDue(p) > 0 && lastDue(p) < now) {
        await sb.from('postings').update({ buffer_status: 'terkirim' }).eq('id', p.id).eq('buffer_status', 'antri')
        doneCount++
      }
    }
  }
  const pending = (queued ?? []).length - doneCount
  const maxAhead = Math.max(1, Math.min(9, s.buffer_max_ahead ?? 3))
  const room = maxAhead - pending
  const results: unknown[] = []
  if (room <= 0) return { user: s.user_id, pending, results }
  const { data: ready } = await sb
    .from('postings')
    .select(POSTING_COLS)
    .eq('user_id', s.user_id)
    .eq('buffer_status', 'siap')
    .is('archived_at', null)
    .order('buffer_ready_at', { ascending: true })
    .limit(room)
  for (const p of (ready ?? []) as PostingRow[]) {
    // Kunci dulu supaya cron & tombol app tidak mengirim postingan yang sama dua kali.
    const { data: claimed } = await sb
      .from('postings')
      .update({ buffer_status: 'mengirim' })
      .eq('id', p.id)
      .eq('buffer_status', 'siap')
      .select('id')
    if (!claimed?.length) continue
    try {
      results.push(await sendPosting(sb, s, p))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await sb.from('postings').update({ buffer_status: 'gagal', buffer_error: msg.slice(0, 1000) }).eq('id', p.id)
      results.push({ posting: p.label, status: 'gagal', error: msg })
    }
  }
  return { user: s.user_id, pending, results }
}

const SETTINGS_COLS = 'user_id,buffer_api_key,buffer_org_id,buffer_channels,buffer_max_ahead,drive_bridge_url,drive_bridge_token'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const body = (await req.json().catch(() => ({}))) as Json
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const action = String(body.action ?? 'fill')

  // Cron: isi antrian semua user. Token = secret IMPORT_TOKEN atau
  // app_secrets.buffer_cron_token (tabel tanpa akses anon/authenticated).
  let isCron = false
  if (typeof body.token === 'string' && body.token) {
    if (CRON_TOKEN && body.token === CRON_TOKEN) isCron = true
    else {
      const { data: sec } = await sb.from('app_secrets').select('value').eq('name', 'buffer_cron_token').maybeSingle()
      isCron = !!sec?.value && sec.value === body.token
    }
    if (!isCron) return json({ error: 'unauthorized' }, 401)
  }
  if (isCron) {
    if (action !== 'fill') return json({ error: 'cron hanya untuk fill' }, 400)
    const { data, error } = await sb.from('settings').select(SETTINGS_COLS).not('buffer_api_key', 'is', null)
    if (error) return json({ error: error.message }, 500)
    const out = []
    for (const s of (data ?? []) as SettingsRow[]) out.push(await fillFor(sb, s).catch((e) => ({ user: s.user_id, error: String(e) })))
    return json({ ok: true, out })
  }

  // Dari app: user harus login.
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: u } = await sb.auth.getUser(jwt)
  if (!u?.user) return json({ error: 'Tidak diizinkan' }, 401)
  const { data: s, error: se } = await sb.from('settings').select(SETTINGS_COLS).eq('user_id', u.user.id).single()
  if (se || !s) return json({ error: 'Pengaturan tidak ditemukan' }, 404)
  const settings = s as SettingsRow

  try {
    if (action === 'channels') {
      const key = typeof body.api_key === 'string' && body.api_key.trim() ? body.api_key.trim() : settings.buffer_api_key
      if (!key) return json({ error: 'Isi API key Buffer dulu' }, 400)
      const org = await orgId(key)
      return json({ ok: true, organization_id: org, channels: await listChannels(key, org) })
    }
    if (action === 'send') {
      const { data: p, error: pe } = await sb
        .from('postings')
        .select(POSTING_COLS)
        .eq('id', String(body.posting_id ?? ''))
        .eq('user_id', u.user.id)
        .single()
      if (pe || !p) return json({ error: 'Postingan tidak ditemukan' }, 404)
      const { data: claimed } = await sb
        .from('postings')
        .update({ buffer_status: 'mengirim' })
        .eq('id', p.id)
        .in('buffer_status', ['siap', 'gagal', 'antri'])
        .select('id')
      if (!claimed?.length) return json({ error: 'Postingan sedang dikirim atau belum ditandai siap' }, 409)
      try {
        return json({ ok: true, ...(await sendPosting(sb, settings, p as PostingRow)) })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        // Kembalikan ke status semula kalau sebagian sudah terkirim; selain itu gagal.
        await sb
          .from('postings')
          .update({ buffer_status: (p.buffer_posts ?? []).length ? 'antri' : 'gagal', buffer_error: msg.slice(0, 1000) })
          .eq('id', p.id)
        throw e
      }
    }
    if (action === 'sync') {
      if (!settings.buffer_api_key) return json({ error: 'API key Buffer belum diisi di Pengaturan' }, 400)
      const { data: p, error: pe } = await sb
        .from('postings')
        .select(POSTING_COLS)
        .eq('id', String(body.posting_id ?? ''))
        .eq('user_id', u.user.id)
        .single()
      if (pe || !p) return json({ error: 'Postingan tidak ditemukan' }, 404)
      if (p.buffer_status !== 'antri' && p.buffer_status !== 'terkirim')
        return json({ error: 'Postingan belum masuk antrian Buffer' }, 409)
      return json({ ok: true, ...(await syncPosting(sb, settings.buffer_api_key, p as PostingRow)) })
    }
    if (action === 'fill') return json({ ok: true, ...(await fillFor(sb, settings)) })
    return json({ error: 'action tidak dikenal' }, 400)
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
