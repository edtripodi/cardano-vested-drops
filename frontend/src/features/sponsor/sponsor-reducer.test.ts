import { describe, expect, it } from 'vitest'
import { initialSponsor, sponsorReducer, type SponsorState } from './sponsor-reducer'

const running: SponsorState = { status: 'running', step: 'mint', phase: 'building' }

describe('sponsorReducer', () => {
  it('starts on the step it is given, and not twice', () => {
    expect(sponsorReducer(initialSponsor, { type: 'start', step: 'create' })).toEqual({ status: 'running', step: 'create', phase: 'building' })
    expect(sponsorReducer(running, { type: 'start', step: 'create' })).toBe(running)
  })

  it('follows the phases and the steps of a running run', () => {
    expect(sponsorReducer(running, { type: 'phase', step: 'mint', phase: 'confirming' })).toEqual({ status: 'running', step: 'mint', phase: 'confirming' })
    expect(sponsorReducer(running, { type: 'phase', step: 'create', phase: 'building' })).toEqual({ status: 'running', step: 'create', phase: 'building' })
  })

  it('ignores a phase when nothing is running', () => {
    expect(sponsorReducer(initialSponsor, { type: 'phase', step: 'mint', phase: 'confirming' })).toBe(initialSponsor)
  })

  it('fails on the step that was running, and can start again from there', () => {
    const failed = sponsorReducer(running, { type: 'failed', reason: 'rejected-by-user' })
    expect(failed).toEqual({ status: 'failed', step: 'mint', reason: 'rejected-by-user' })
    expect(sponsorReducer(failed, { type: 'start', step: 'mint' }).status).toBe('running')
  })

  it('keeps the hash and the code of a failure, when there are any', () => {
    expect(sponsorReducer(running, { type: 'failed', reason: 'not-confirmed', txHash: 'aa', code: 'SOME_CODE' })).toEqual({
      status: 'failed',
      step: 'mint',
      reason: 'not-confirmed',
      txHash: 'aa',
      code: 'SOME_CODE',
    })
  })

  it('is done only from running, and a done run cannot start again', () => {
    expect(sponsorReducer(initialSponsor, { type: 'done' })).toBe(initialSponsor)
    const done = sponsorReducer(running, { type: 'done' })
    expect(done).toEqual({ status: 'done' })
    expect(sponsorReducer(done, { type: 'start', step: 'mint' })).toBe(done)
  })

  it('resets unless it is running', () => {
    expect(sponsorReducer(running, { type: 'reset' })).toBe(running)
    expect(sponsorReducer({ status: 'done' }, { type: 'reset' })).toBe(initialSponsor)
  })
})
