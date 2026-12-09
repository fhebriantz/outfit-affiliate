import { ACCOUNTS, type Account } from '../lib/accounts'

/** Pilih akun TikTok tujuan postingan. */
export default function AccountSelect({
  value,
  onChange,
  disabled,
  label = 'Akun tujuan',
}: {
  value: Account
  onChange: (a: Account) => void
  disabled?: boolean
  label?: string
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <select
        className="input w-auto"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as Account)}
      >
        {ACCOUNTS.map((a) => (
          <option key={a} value={a}>
            @{a}
          </option>
        ))}
      </select>
    </div>
  )
}
