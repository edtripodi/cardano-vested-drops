import { ClaimError } from './errors'

export type ConfirmOptions = {
  /** True once the chain shows the transaction (any of its outputs). */
  seen: () => Promise<boolean>
  txHash: string
  pollMs: number
  timeoutMs: number
  sleep?: (ms: number) => Promise<void>
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Waits until the chain shows the transaction. The app never says "confirmed" before this. A
 * transaction that is still not seen at the timeout may yet land: the error carries its hash.
 */
export async function awaitOnChain({ seen, txHash, pollMs, timeoutMs, sleep = realSleep }: ConfirmOptions): Promise<string> {
  for (let waited = 0; waited <= timeoutMs; waited += pollMs) {
    if (await seen().catch(() => false)) return txHash
    await sleep(pollMs)
  }
  throw new ClaimError('not-confirmed', txHash)
}
