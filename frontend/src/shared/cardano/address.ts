const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]

function polymod(values: number[]): number {
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i]!
  }
  return chk >>> 0
}

/** Bech32 (BIP-173, no length cap: Cardano addresses exceed 90 characters) to bytes; null if it is not valid. */
function bech32Decode(text: string): { hrp: string; bytes: Uint8Array } | null {
  if (text !== text.toLowerCase()) return null
  const at = text.lastIndexOf('1')
  if (at < 1 || text.length - at - 1 < 6) return null
  const hrp = text.slice(0, at)
  const data: number[] = []
  for (const c of text.slice(at + 1)) {
    const v = CHARSET.indexOf(c)
    if (v < 0) return null
    data.push(v)
  }
  const hrpValues = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)]
  if (polymod([...hrpValues, ...data]) !== 1) return null
  const out: number[] = []
  let acc = 0
  let bits = 0
  for (const v of data.slice(0, -6)) {
    acc = (acc << 5) | v
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out.push((acc >> bits) & 255)
    }
  }
  // Leftover bits must be zero padding of fewer than five bits.
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) return null
  return { hrp, bytes: Uint8Array.from(out) }
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/**
 * The payment credential (`key:<hash>` or `script:<hash>`, spec/api.md §2) of a preprod Shelley address, or null for
 * anything else: bad checksum, another network, Byron, reward or truncated addresses.
 */
export function paymentCredential(address: string): string | null {
  const decoded = bech32Decode(address)
  if (!decoded || decoded.hrp !== 'addr_test') return null
  const { bytes } = decoded
  const header = bytes[0]
  if (header === undefined || bytes.length < 29) return null
  const type = header >> 4
  if (type > 7 || (header & 15) !== 0) return null
  if (type <= 3 && bytes.length !== 57) return null
  if (type >= 6 && bytes.length !== 29) return null
  const hash = hex(bytes.slice(1, 29))
  return `${type & 1 ? 'script' : 'key'}:${hash}`
}
