import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ClaimEngine, ClaimRequest } from './engine'
import { ClaimError } from './errors'
import { useClaim } from './useClaim'

const request: ClaimRequest = { policyId: 'aa'.repeat(28), beneficiary: 'key:' + 'bb'.repeat(28), bundle: [] }

/** An engine that reports `confirming` and then the hash, as the contract of `ClaimEngine` says. */
const confirmedAs = (hash: string): ClaimEngine['run'] => async (_r, onStage) => {
  onStage('confirming')
  return hash
}

const setup = (run: ClaimEngine['run']) => {
  const engine: ClaimEngine = { run: vi.fn(run), withdraw: vi.fn() }
  return { engine, ...renderHook(() => useClaim(engine, request)) }
}

describe('useClaim', () => {
  it('goes through the stages the engine reports and ends confirmed', async () => {
    const seen: string[] = []
    const { result } = setup(async (_r, onStage) => {
      for (const s of ['planning', 'building', 'awaiting-signature', 'submitting', 'confirming'] as const) onStage(s)
      return 'tx1'
    })
    expect(result.current.state.status).toBe('idle')
    await act(async () => {
      await result.current.start()
    })
    seen.push(result.current.state.status)
    expect(result.current.state).toEqual({ status: 'confirmed', txHash: 'tx1' })
  })

  it('passes the request to the engine', async () => {
    const { result, engine } = setup(confirmedAs('tx1'))
    await act(() => result.current.start())
    expect(engine.run).toHaveBeenCalledWith(request, expect.any(Function))
  })

  it('shows each stage while it runs', async () => {
    let release!: () => void
    const { result } = setup(
      (_r, onStage) =>
        new Promise((resolve) => {
          onStage('building')
          release = () => {
            onStage('confirming')
            resolve('tx1')
          }
        }),
    )
    let done!: Promise<void>
    act(() => {
      done = result.current.start()
    })
    await waitFor(() => expect(result.current.state).toEqual({ status: 'building', attempt: 1 }))
    await act(async () => {
      release()
      await done
    })
    expect(result.current.state.status).toBe('confirmed')
  })

  it('a stale plan is retried once, with a fresh plan, and can succeed', async () => {
    const run = vi.fn<ClaimEngine['run']>().mockRejectedValueOnce(new ClaimError('stale-plan')).mockImplementationOnce(confirmedAs('tx2'))
    const { result } = setup(run)
    await act(() => result.current.start())
    expect(run).toHaveBeenCalledTimes(2)
    expect(result.current.state).toEqual({ status: 'confirmed', txHash: 'tx2' })
  })

  it('a second stale plan is a failure, not a loop', async () => {
    const run = vi.fn<ClaimEngine['run']>().mockRejectedValue(new ClaimError('stale-plan'))
    const { result } = setup(run)
    await act(() => result.current.start())
    expect(run).toHaveBeenCalledTimes(2)
    expect(result.current.state).toEqual({ status: 'failed', reason: 'stale-plan' })
  })

  it.each(['rejected-by-user', 'insufficient-funds', 'wrong-network', 'invalid-plan', 'too-late', 'already-claimed', 'unavailable'] as const)(
    '%s is shown, not retried',
    async (reason) => {
      const run = vi.fn<ClaimEngine['run']>().mockRejectedValue(new ClaimError(reason))
      const { result } = setup(run)
      await act(() => result.current.start())
      expect(run).toHaveBeenCalledTimes(1)
      expect(result.current.state).toEqual({ status: 'failed', reason })
    },
  )

  it('a transaction sent but not yet seen keeps its hash', async () => {
    const { result } = setup(async () => {
      throw new ClaimError('not-confirmed', 'abc')
    })
    await act(() => result.current.start())
    expect(result.current.state).toEqual({ status: 'failed', reason: 'not-confirmed', txHash: 'abc' })
  })

  it('anything else the engine throws is "unknown" and leaks nothing', async () => {
    const { result } = setup(async () => {
      throw new Error('secret provider detail')
    })
    await act(() => result.current.start())
    expect(result.current.state).toEqual({ status: 'failed', reason: 'unknown' })
  })

  it('ignores a second start while one is running', async () => {
    let release!: () => void
    const { result, engine } = setup(() => new Promise((resolve) => (release = () => resolve('tx1'))))
    let first!: Promise<void>
    act(() => {
      first = result.current.start()
    })
    await act(() => result.current.start())
    expect(engine.run).toHaveBeenCalledTimes(1)
    await act(async () => {
      release()
      await first
    })
  })

  it('can try again after a failure', async () => {
    const run = vi.fn<ClaimEngine['run']>().mockRejectedValueOnce(new ClaimError('rejected-by-user')).mockImplementationOnce(confirmedAs('tx3'))
    const { result } = setup(run)
    await act(() => result.current.start())
    expect(result.current.state.status).toBe('failed')
    await act(() => result.current.start())
    expect(result.current.state).toEqual({ status: 'confirmed', txHash: 'tx3' })
  })
})
