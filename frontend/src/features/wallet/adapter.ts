/** What the app needs from a CIP-30 wallet. The real one is `meshAdapter`; tests inject their own. */
export type WalletAdapter = {
  /** CIP-30 wallet keys found in `window.cardano` right now. */
  detect: () => string[]
  /** Enables the wallet (the user approves in the extension) and reads its network and address. Rejects if refused. */
  connect: (name: string) => Promise<{ address: string; networkId: number }>
  /** Forgets the session; the app calls it when the user disconnects. */
  disconnect?: () => void
}
