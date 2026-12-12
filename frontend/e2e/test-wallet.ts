import type { MeshWallet } from '@meshsdk/core'
import type { Page } from 'playwright-core'

/** CBOR of a plain lovelace balance: the one shape a CIP-30 `getBalance` is asked for here. */
export function cborCoin(lovelace: bigint): string {
  if (lovelace < 24n) return lovelace.toString(16).padStart(2, '0')
  const width = lovelace < 0x100n ? 1 : lovelace < 0x10000n ? 2 : lovelace < 0x100000000n ? 4 : 8
  const major = { 1: '18', 2: '19', 4: '1a', 8: '1b' }[width]!
  return major + lovelace.toString(16).padStart(width * 2, '0')
}

/**
 * A CIP-30 wallet in the page, `window.cardano.lace`, whose every call is
 * answered in Node by a `MeshWallet`: the keys, the UTxOs, the signature and the
 * submission are real. It is the only thing the E2E fakes, and only the extension.
 */
export async function installTestWallet(page: Page, wallet: MeshWallet): Promise<void> {
  await page.exposeFunction('__testWallet', async (method: string, args: unknown[]): Promise<unknown> => {
    switch (method) {
      case 'getNetworkId':
        return wallet.getNetworkId()
      case 'getUtxos':
        return wallet.getUtxosHex()
      case 'getCollateral':
        return wallet.getCollateralHex()
      case 'getChangeAddress':
        return wallet.getChangeAddressHex()
      case 'getUsedAddresses':
        return wallet.getUsedAddressesHex()
      case 'getUnusedAddresses':
        return wallet.getUnusedAddressesHex()
      case 'getRewardAddresses':
        return wallet.getRewardAddressesHex()
      case 'getBalance': {
        const lovelace = (await wallet.getBalance()).find((a) => a.unit === 'lovelace')?.quantity ?? '0'
        return cborCoin(BigInt(lovelace))
      }
      case 'signTx': {
        const [tx, partial] = args as [string, boolean]
        return wallet.signTx(tx, partial, false) // CIP-30 answers with the witness set, not the whole transaction
      }
      case 'submitTx':
        // The app only sees a generic SUBMIT_FAILED: the ledger's own reason goes to the test log.
        return wallet.submitTx(args[0] as string).catch((error: unknown) => {
          console.error(`test wallet: submitTx refused: ${error instanceof Error ? `${error.message} ${JSON.stringify((error as { cause?: unknown }).cause)}` : String(error)}`.slice(0, 1500))
          throw error
        })
      default:
        throw new Error(`the test wallet does not do ${method}`)
    }
  })
  await page.addInitScript(() => {
    const call = (method: string) => (...args: unknown[]) =>
      (window as unknown as { __testWallet: (m: string, a: unknown[]) => Promise<unknown> }).__testWallet(method, args)
    const api = {
      getNetworkId: call('getNetworkId'),
      getUtxos: call('getUtxos'),
      getCollateral: call('getCollateral'),
      getChangeAddress: call('getChangeAddress'),
      getUsedAddresses: call('getUsedAddresses'),
      getUnusedAddresses: call('getUnusedAddresses'),
      getRewardAddresses: call('getRewardAddresses'),
      getBalance: call('getBalance'),
      signTx: call('signTx'),
      submitTx: call('submitTx'),
      getExtensions: async () => [],
    }
    ;(window as unknown as { cardano: unknown }).cardano = {
      lace: { name: 'Lace', icon: '', apiVersion: '0.1.0', isEnabled: async () => true, enable: async () => api },
    }
  })
}
