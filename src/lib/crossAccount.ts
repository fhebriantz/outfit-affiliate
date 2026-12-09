import { createItem, createPosting, listItems, reserveFolderNumber } from './db'
import { padFolderLabel, todayISO, varyCaptionFields } from './format'
import { copyImageToPosting, listImages } from './images'
import { ACCOUNTS, accountOf, type Account } from './accounts'
import type { Posting } from './types'

/**
 * Salin postingan ke akun lain: produk/outfit SAMA (nomor katalog & link sama, tidak
 * menghabiskan nomor baru), foto produk disalin, caption divariasikan sedikit.
 * Base/try-on dipilih sendiri di akun tujuan.
 */
export async function duplicateToAccount(
  userId: string,
  src: Posting,
  account: Account,
  defaultHashtags: string,
): Promise<Posting> {
  const [items, images] = await Promise.all([listItems(src.id), listImages(src.id)])
  const seed = ACCOUNTS.indexOf(account) + 1
  const v = varyCaptionFields(src.catatan, src.caption_hashtags ?? defaultHashtags, seed)
  const dup = await createPosting(userId, {
    tanggal: todayISO(),
    label: padFolderLabel(await reserveFolderNumber(userId)),
    ref_nama: src.ref_nama,
    catatan: v.title,
    caption_hashtags: v.hashtags,
    hook: src.hook ?? null,
    account,
    wizard_step: 3,
    status: 'draft',
  })
  for (const it of items.slice().sort((a, b) => a.urutan - b.urutan)) {
    await createItem(userId, {
      posting_id: dup.id,
      urutan: it.urutan,
      my_number: it.my_number,
      kategori: it.kategori,
      ref_code: it.ref_code,
      source_link: it.source_link,
      affiliate_link: it.affiliate_link,
    })
  }
  for (const img of images) await copyImageToPosting(userId, dup.id, img)
  return dup
}

export const otherAccounts = (p: Posting): Account[] => ACCOUNTS.filter((a) => a !== accountOf(p))
