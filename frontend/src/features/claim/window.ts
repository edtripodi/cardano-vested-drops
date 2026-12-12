import { ClaimError } from './errors'

/** Slots the window opens before the chain tip: absorbs a tip a few seconds old. */
const LEAD_SLOTS = 30
/**
 * Slots it stays open after the tip; its upper bound is when the vesting starts. A person signs in a wallet
 * popup between building and submitting: a real claim with Lace expired after two minutes. The campaign's
 * `max_range_width` is what bounds it (a campaign of ten minutes leaves about nine and a half to sign).
 */
const AHEAD_SLOTS = 570

export type WindowInput = {
  /** The chain tip as the relayer reports it (not the browser clock, which may be off). */
  tipSlot: number
  maxRangeWidthMs: number
  claimDeadlineMs: number
  /** How far ahead of the tip it may reach. A network whose ledger cannot convert a slot that far into time needs less. */
  aheadSlots?: number
  /** Start time, in POSIX ms, of a slot on the network. */
  msOfSlot: (slot: number) => number
}

/**
 * The validity range of the claim: as short as the campaign needs, never wider than it allows
 * (`max_range_width`) and closing before `claim_deadline`.
 */
export function claimWindow({ tipSlot, maxRangeWidthMs, claimDeadlineMs, msOfSlot, aheadSlots = AHEAD_SLOTS }: WindowInput) {
  const ahead = Math.min(aheadSlots, Math.floor(maxRangeWidthMs / 1000) - LEAD_SLOTS)
  if (ahead < 1) throw new ClaimError('invalid-plan')
  const window = { fromSlot: tipSlot - LEAD_SLOTS, untilSlot: tipSlot + ahead }
  if (msOfSlot(window.untilSlot) >= claimDeadlineMs) throw new ClaimError('too-late')
  return window
}
