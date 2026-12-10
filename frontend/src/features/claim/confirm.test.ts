import { describe, expect, it, vi } from 'vitest'
import { awaitOnChain } from './confirm'
import { ClaimError } from './errors'

const sleep = vi.fn(async () => {})

describe('awaitOnChain', () => {
  it('returns the hash as soon as the chain shows the transaction', async () => {
    const seen = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true)
    await expect(awaitOnChain({ seen, txHash: 'ab', pollMs: 5000, timeoutMs: 60_000, sleep })).resolves.toBe('ab')
    expect(seen).toHaveBeenCalledTimes(3)
  })

  it('treats a failing lookup as "not yet" and keeps trying', async () => {
    const seen = vi.fn().mockRejectedValueOnce(new Error('404')).mockResolvedValue(true)
    await expect(awaitOnChain({ seen, txHash: 'ab', pollMs: 1, timeoutMs: 10, sleep })).resolves.toBe('ab')
  })

  it('gives up at the timeout with the hash, because the transaction may still land', async () => {
    const seen = vi.fn().mockResolvedValue(false)
    const error = await awaitOnChain({ seen, txHash: 'ab', pollMs: 5000, timeoutMs: 20_000, sleep }).catch((e) => e)
    expect(error).toBeInstanceOf(ClaimError)
    expect(error).toMatchObject({ reason: 'not-confirmed', txHash: 'ab' })
    expect(seen).toHaveBeenCalledTimes(5)
  })
})
