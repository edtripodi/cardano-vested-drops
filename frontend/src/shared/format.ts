/** `head…tail` of a long value (hashes, addresses); short values come back unchanged. */
export function shorten(value: string, head: number, tail: number): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
}

const KNOWN_WALLETS: Record<string, string> = { lace: 'Lace', eternl: 'Eternl' }

/** Display name of a CIP-30 wallet key (`window.cardano.<key>`). */
export function walletLabel(name: string): string {
  return KNOWN_WALLETS[name] ?? name.charAt(0).toUpperCase() + name.slice(1)
}
