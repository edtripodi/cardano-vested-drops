/** Avatar colour per known wallet; anything else is neutral. */
const BRAND: Record<string, string> = { lace: '#7c3aed', eternl: '#0f766e' }

export const walletColor = (name: string): string | undefined => BRAND[name]
