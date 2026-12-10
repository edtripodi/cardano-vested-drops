import type { WalletAdapter } from './adapter'
import { setCurrentWallet } from './mesh-session'

const PREFERRED = ['lace', 'eternl']

const isWallet = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && typeof (value as { enable?: unknown }).enable === 'function'

/** The real adapter: CIP-30 wallets from `window.cardano`, driven through Mesh's `BrowserWallet` (loaded on demand). */
export const meshAdapter: WalletAdapter = {
  detect: () => {
    const injected = (window as { cardano?: Record<string, unknown> }).cardano
    if (!injected) return []
    const names = Object.keys(injected).filter((key) => isWallet(injected[key]))
    return [...PREFERRED.filter((n) => names.includes(n)), ...names.filter((n) => !PREFERRED.includes(n)).sort()]
  },
  isAuthorized: async (name) => {
    const injected = (window as { cardano?: Record<string, { isEnabled?: () => Promise<boolean> }> }).cardano?.[name]
    return (await injected?.isEnabled?.()) === true
  },
  connect: async (name) => {
    const { BrowserWallet } = await import('@meshsdk/core')
    const wallet = await BrowserWallet.enable(name)
    const [address, networkId] = await Promise.all([wallet.getChangeAddress(), wallet.getNetworkId()])
    setCurrentWallet(wallet)
    return { address, networkId }
  },
  disconnect: () => setCurrentWallet(null),
}
