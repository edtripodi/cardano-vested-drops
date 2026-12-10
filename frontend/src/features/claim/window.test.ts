import { describe, expect, it } from 'vitest'
import { ClaimError } from './errors'
import { claimWindow } from './window'

// preprod slot 1 000 000 000 starts at this time (1 s slots).
const msOfSlot = (slot: number) => slot * 1000

describe('claimWindow', () => {
  it('opens a little before the chain tip and closes two minutes after it', () => {
    expect(claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: 9_999_999_999, msOfSlot })).toEqual({ fromSlot: 970, untilSlot: 1120 })
  })

  it('never exceeds the width the campaign allows', () => {
    const w = claimWindow({ tipSlot: 1000, maxRangeWidthMs: 100_000, claimDeadlineMs: 9_999_999_999, msOfSlot })
    expect((w.untilSlot - w.fromSlot) * 1000).toBeLessThanOrEqual(100_000)
    expect(w.untilSlot).toBeGreaterThan(1000)
  })

  it('a campaign that allows no usable width cannot be claimed', () => {
    expect(() => claimWindow({ tipSlot: 1000, maxRangeWidthMs: 30_000, claimDeadlineMs: 9_999_999_999, msOfSlot })).toThrow(ClaimError)
  })

  it('refuses a window that would end at or after the claim deadline', () => {
    expect(() => claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: 1_120_000, msOfSlot })).toThrowError(
      expect.objectContaining({ reason: 'too-late' }),
    )
    expect(() => claimWindow({ tipSlot: 1000, maxRangeWidthMs: 600_000, claimDeadlineMs: 1_121_000, msOfSlot })).not.toThrow()
  })
})
