import type { BrowserWallet } from '@meshsdk/core'

// The wallet the user connected, kept for the claim, which signs and submits with it.
// `meshAdapter` sets it on connect; the app clears it on disconnect.
let current: BrowserWallet | null = null

export const currentWallet = (): BrowserWallet | null => current
export const setCurrentWallet = (wallet: BrowserWallet | null): void => {
  current = wallet
}
