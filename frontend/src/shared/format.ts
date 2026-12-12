/** `head…tail` of a long value (hashes, addresses); short values come back unchanged. */
export function shorten(value: string, head: number, tail: number): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
}

const KNOWN_WALLETS: Record<string, string> = { lace: 'Lace', eternl: 'Eternl' }

/** Display name of a CIP-30 wallet key (`window.cardano.<key>`). */
export function walletLabel(name: string): string {
  return KNOWN_WALLETS[name] ?? name.charAt(0).toUpperCase() + name.slice(1)
}

export type AssetAmount = { policy: string; name: string; total: string }

/** `1200` → `1,200`. Quantities stay integers (no decimals are known for a native asset). */
export function formatQuantity(quantity: string): string {
  return BigInt(quantity).toLocaleString('en-US')
}

/** Lovelace as ADA, to the lovelace, without trailing zeros. */
export function formatAda(lovelace: string): string {
  const value = BigInt(lovelace)
  const whole = (value / 1_000_000n).toLocaleString('en-US')
  const fraction = (value % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  return `${fraction ? `${whole}.${fraction}` : whole} ADA`
}

/** The asset name as text when it is printable ASCII, else the hex (shortened when long). */
export function assetLabel(nameHex: string): string {
  if (nameHex === '') return '(unnamed)'
  const bytes = nameHex.match(/../g)!.map((h) => parseInt(h, 16))
  if (bytes.every((b) => b >= 0x20 && b <= 0x7e)) return String.fromCharCode(...bytes)
  return shorten(nameHex, 8, 4)
}

const POLICY_HEX = 56

/** An amount of `lovelace` or of `policy ‖ name` (hex), as the relayer sends it. */
export const formatUnit = (unit: string, quantity: string): string =>
  unit === 'lovelace' ? formatAda(quantity) : formatAsset({ policy: unit.slice(0, POLICY_HEX), name: unit.slice(POLICY_HEX), total: quantity })

export const formatAsset = (asset: AssetAmount): string => `${formatQuantity(asset.total)} ${assetLabel(asset.name)}`

export const formatAssets = (assets: readonly AssetAmount[]): string =>
  assets.length === 0 ? 'Nothing' : assets.map(formatAsset).join(', ')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')

export function formatDateUtc(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`
}

const UNITS: [string, number][] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
]
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** A duration in the biggest unit that divides it exactly. */
export function formatDuration(ms: number): string {
  for (const [unit, size] of UNITS) if (ms % size === 0) return plural(ms / size, unit)
  return `${ms / 1000} seconds`
}

/** How far a moment is from `nowMs`, rounded down to the biggest unit ("in 6 days", "2 days ago"). */
export function formatRelative(ms: number, nowMs: number): string {
  const diff = ms - nowMs
  const abs = Math.abs(diff)
  const unit = UNITS.find(([, size]) => abs >= size)
  if (!unit) return diff >= 0 ? 'in less than a minute' : 'less than a minute ago'
  const text = plural(Math.floor(abs / unit[1]), unit[0])
  return diff >= 0 ? `in ${text}` : `${text} ago`
}
