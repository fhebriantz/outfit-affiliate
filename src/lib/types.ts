export type PostingStatus = 'draft' | 'generated' | 'posted'
export type BufferStatus = 'siap' | 'mengirim' | 'antri' | 'terkirim' | 'gagal'

export interface BufferSentPost {
  channel_id: string
  service: string
  post_id: string
  due_at: string | null
  notification: boolean
  /** Hasil sinkron terakhir dari Buffer: scheduled | sending | sent | error | removed | ... */
  state?: string
  sent_at?: string | null
  synced_at?: string
}

export interface BufferChannelCfg {
  id: string
  service: string
  name?: string
  enabled: boolean
  /** true = mode notifikasi (Buffer mengingatkan, posting manual dari HP). */
  notification: boolean
  /** Akun tujuan channel ini (ziyafits | dyafits | oyafits); kosong = ikut nama channel. */
  account?: string | null
}

export interface Posting {
  id: string
  user_id: string
  tanggal: string // YYYY-MM-DD
  label: string | null
  ref_nama: string | null
  ref_url: string | null
  ref_tanggal: string | null
  caption_hashtags: string | null
  catatan: string | null
  drive_url: string | null
  /** Judul sampul carousel; '|' = ganti baris. */
  hook?: string | null
  /** Postingan yang dibuat bersama lewat halaman Tambah batch. */
  batch_id?: string | null
  /** Langkah terakhir yang dibuka di Mode langkah (1-8). */
  wizard_step?: number | null
  /** Antrian Buffer: null | siap | antri | terkirim | gagal. */
  buffer_status?: BufferStatus | null
  buffer_media?: 'carousel' | 'video' | null
  buffer_caption?: string | null
  buffer_ready_at?: string | null
  buffer_sent_at?: string | null
  buffer_posts?: BufferSentPost[] | null
  buffer_error?: string | null
  /** Akun TikTok tujuan: ziyafits | dyafits | oyafits. null = ziyafits. */
  account?: string | null
  /** Jumlah video final di Drive Generate/<label> (<label>-video.mp4, -1, ...). null/0 = belum ada. */
  video_count?: number | null
  status: PostingStatus
  archived_at: string | null
  created_at: string
}

export interface PostingImage {
  id: string
  posting_id: string
  user_id: string
  path: string
  caption: string | null
  created_at: string
  /** my_number produk di foto ini (foto produk yang dikelola sinkron Drive). */
  item_number?: number | null
  /** File sumber di Drive "Foto Produk/<kode item>"; null = foto manual/lama. */
  drive_file_id?: string | null
}

export interface Item {
  id: string
  posting_id: string
  user_id: string
  urutan: number
  my_number: number
  kategori: string | null
  ref_code: string | null
  source_link: string | null
  affiliate_link: string | null
  created_at: string
}

export interface Settings {
  user_id: string
  default_hashtags: string
  kategori_presets: string[]
  last_number: number
  last_folder: number
  /** URL Web App Apps Script (jembatan Drive) & token-nya. */
  drive_bridge_url?: string | null
  drive_bridge_token?: string | null
  /** Antrian Buffer. */
  buffer_api_key?: string | null
  buffer_org_id?: string | null
  buffer_channels?: BufferChannelCfg[] | null
  buffer_max_ahead?: number | null
}

export const DEFAULT_HASHTAGS = '#recomendationoutfithijab #hijaboutfit #hijabootd'
export const DEFAULT_KATEGORI = ['blouse', 'rok', 'sepatu', 'outer', 'celana', 'dress', 'kerudung', 'tas']
export const DEFAULT_TITLE = '( SPILL OUTFIT DI CAPTION 👇 )'
