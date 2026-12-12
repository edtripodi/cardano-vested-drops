import { describe, expect, it } from 'vitest'
import { ClaimError } from './errors'
import { claimWindow } from './window'

// preprod slot 1 000 000 000 starts at this time (1 s slots).
const msOfSlot = (slot: number) => slot * 1000

describe('claimWindow', () => {
  it('opens a little before the chain tip and stays open as long as the campaign allows, so there is time to sign', () => {
    expect(claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: 9_999_999_999, msOfSlot })).toEqual({ fromSlot: 970, untilSlot: 1570 })
  })

  it('leaves more than nine minutes to sign when the campaign allows ten', () => {
    const w = claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: 9_999_999_999, msOfSlot })
    expect(w.untilSlot - 1000).toBeGreaterThanOrEqual(9 * 60)
  })

  it('takes a shorter reach when the network needs it, as a devnet whose clock cannot see far ahead', () => {
    const w = claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: 9_999_999_999, msOfSlot, aheadSlots: 240 })
    expect(w).toEqual({ fromSlot: 970, untilSlot: 1240 })
  })

  it('never exceeds the width the campaign allows', () => {
    const w = claimWindow({ tipSlot: 1000, maxRangeWidthMs: 100_000, claimDeadlineMs: 9_999_999_999, msOfSlot })
    expect((w.untilSlot - w.fromSlot) * 1000).toBeLessThanOrEqual(100_000)
    expect(w.untilSlot).toBeGreaterThan(1000)
  })

  it('a campaign that allows no usable width cannot be claimed', () => {
    expect(() => claimWindow({ tipSlot: 1000, maxRangeWidthMs: 30_000, claimDeadlineMs: 9_999_999_999, msOfSlot })).toThrow(ClaimError)
  })

  it('closes before the claim deadline, shortening the window instead of refusing the claim', () => {
    const w = claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: 1_300_000, msOfSlot })
    expect(w).toEqual({ fromSlot: 970, untilSlot: 1299 })
    expect(msOfSlot(w.untilSlot)).toBeLessThan(1_300_000)
  })

  it('refuses a claim with less than a minute left to sign and send it', () => {
    const tooLate = (deadline: number) => () => claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: deadline, msOfSlot })
    expect(tooLate(1_059_000)).toThrowError(expect.objectContaining({ reason: 'too-late' }))
    expect(tooLate(1_000_000)).toThrowError(expect.objectContaining({ reason: 'too-late' }))
    expect(tooLate(1_061_000)).not.toThrow()
  })
})
