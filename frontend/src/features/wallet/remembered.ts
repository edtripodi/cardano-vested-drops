const KEY = 'vested-drops:wallet'

/** The name of the wallet the user last connected (only the name: no address, nothing to steal). */
export function rememberedWallet(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function rememberWallet(name: string): void {
  try {
    localStorage.setItem(KEY, name)
  } catch {
    // Storage blocked: the session just will not survive a reload.
  }
}

export function forgetWallet(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Nothing was stored.
  }
}
