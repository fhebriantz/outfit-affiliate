// Akun TikTok tujuan. Tiap postingan punya satu akun; Buffer hanya mengirim ke
// channel milik akun itu, dan panel base hanya menampilkan base milik akun itu.

export const ACCOUNTS = ['ziyafits', 'dyafits', 'oyafits'] as const
export type Account = (typeof ACCOUNTS)[number]
export const DEFAULT_ACCOUNT: Account = 'ziyafits'

export function accountOf(p?: { account?: string | null } | null): Account {
  const a = (p?.account ?? '').trim().toLowerCase()
  return (ACCOUNTS as readonly string[]).includes(a) ? (a as Account) : DEFAULT_ACCOUNT
}

/** Akun milik sebuah channel Buffer: pilihan di Pengaturan, atau nama channel kalau sama dengan nama akun. */
export function channelAccount(c: { account?: string | null; name?: string }): Account | null {
  const a = (c.account ?? '').trim().toLowerCase() || (c.name ?? '').trim().toLowerCase()
  return (ACCOUNTS as readonly string[]).includes(a) ? (a as Account) : null
}

/** Ziyafits tetap memakai Drive; akun lain langsung upload ke Buffer (tanpa Drive). */
export const usesDrive = (account: Account) => account === 'ziyafits'

/** public/base/accounts.json: { "dyafits": ["file.png", ...], "oyafits": [...] }. Base yang tidak terdaftar = ziyafits. */
export type BaseAccountMap = Record<string, string[]>

export async function loadBaseAccounts(): Promise<BaseAccountMap> {
  try {
    const r = await fetch('/base/accounts.json')
    if (!r.ok) return {}
    const j = await r.json()
    return j && typeof j === 'object' ? (j as BaseAccountMap) : {}
  } catch {
    return {}
  }
}

export function baseAccount(name: string, map: BaseAccountMap): Account {
  for (const a of ACCOUNTS) if ((map[a] ?? []).includes(name)) return a
  return DEFAULT_ACCOUNT
}
