import { describe, expect, it } from 'vitest'
import { claimReducer, initialClaim, isBusy, type ClaimState } from './claim-reducer'

const run = (events: Parameters<typeof claimReducer>[1][], from: ClaimState = initialClaim) => events.reduce(claimReducer, from)

describe('claimReducer (docs/06 Q17)', () => {
  it('walks the stages in order to confirmed, and only then', () => {
    let s = run([{ type: 'start' }])
    expect(s).toEqual({ status: 'planning', attempt: 1 })
    for (const stage of ['building', 'awaiting-signature', 'submitting', 'confirming'] as const) {
      s = claimReducer(s, { type: 'stage', stage })
      expect(s).toEqual({ status: stage, attempt: 1 })
      expect(isBusy(s)).toBe(true)
    }
    s = claimReducer(s, { type: 'confirmed', txHash: 'ab' })
    expect(s).toEqual({ status: 'confirmed', txHash: 'ab' })
    expect(isBusy(s)).toBe(false)
  })

  it('cannot confirm without going through confirming', () => {
    expect(run([{ type: 'start' }, { type: 'confirmed', txHash: 'ab' }]).status).toBe('planning')
    expect(claimReducer(initialClaim, { type: 'confirmed', txHash: 'ab' })).toBe(initialClaim)
  })

  it('does not go back to an earlier stage or skip to another run', () => {
    const s = run([{ type: 'start' }, { type: 'stage', stage: 'submitting' }])
    expect(claimReducer(s, { type: 'stage', stage: 'building' })).toBe(s)
    expect(claimReducer(s, { type: 'start' })).toBe(s)
  })

  it('a stale plan goes back to planning once, then it is the second attempt', () => {
    const s = run([{ type: 'start' }, { type: 'stage', stage: 'submitting' }, { type: 'retry' }])
    expect(s).toEqual({ status: 'planning', attempt: 2 })
    expect(claimReducer(s, { type: 'retry' })).toBe(s)
  })

  it('failed keeps the reason (and the hash when the transaction was sent) and can start again', () => {
    let s = run([{ type: 'start' }, { type: 'failed', reason: 'rejected-by-user' }])
    expect(s).toEqual({ status: 'failed', reason: 'rejected-by-user' })
    s = claimReducer(s, { type: 'start' })
    expect(s).toEqual({ status: 'planning', attempt: 1 })
    s = run([{ type: 'stage', stage: 'confirming' }, { type: 'failed', reason: 'not-confirmed', txHash: 'ab' }], s)
    expect(s).toEqual({ status: 'failed', reason: 'not-confirmed', txHash: 'ab' })
  })

  it('confirmed is final until reset', () => {
    const s: ClaimState = { status: 'confirmed', txHash: 'ab' }
    expect(claimReducer(s, { type: 'start' })).toBe(s)
    expect(claimReducer(s, { type: 'reset' })).toBe(initialClaim)
  })

  it('reset is refused while busy', () => {
    const s = run([{ type: 'start' }])
    expect(claimReducer(s, { type: 'reset' })).toBe(s)
  })
})
