import type { VestingPosition } from 'cardano-vested-drops-off-chain'
import { describe, expect, it } from 'vitest'
import { ClaimError } from '../claim/errors'
import { verifyWithdrawal } from './verify'

const POLICY = '17'.repeat(28)
const NAME = '5644524f50'
const UNIT = POLICY + NAME
const ME = 'bb'.repeat(28)
const terms: VestingPosition = {
  beneficiary: { kind: 'key', hash: ME },
  locker: { kind: 'key', hash: 'aa'.repeat(28) },
  vesting: [{ policy: POLICY, name: NAME, total: 1000n }],
  startMs: 1000,
  endMs: 601000,
  recoveryMs: 901000,
}
const held = { lovelace: 4_000_000n, [UNIT]: 1000n }
const MID = 301000 // half the schedule: 500 unlocked
const shownHalf = [{ unit: UNIT, quantity: '500' }]

const refusal = (fn: () => void) => {
  try {
    fn()
  } catch (error) {
    return error
  }
  return undefined
}

describe('verifyWithdrawal: the chain, not the relayer, has the last word on what is signed', () => {
  it('accepts what the user was shown, as the chain computes it', () => {
    expect(() => verifyWithdrawal({ held, terms, atMs: MID, beneficiary: ME, shown: shownHalf })).not.toThrow()
  })

  it('accepts the same amounts in any order', () => {
    const shown = [
      { unit: UNIT, quantity: '1000' },
      { unit: 'lovelace', quantity: '4000000' },
    ]
    expect(() => verifyWithdrawal({ held, terms, atMs: 601000, beneficiary: ME, shown: [...shown].reverse() })).not.toThrow()
  })

  it.each([
    ['more than the chain says is free', [{ unit: UNIT, quantity: '501' }]],
    ['less than the chain says is free', [{ unit: UNIT, quantity: '499' }]],
    ['an asset the chain does not release', [...shownHalf, { unit: 'lovelace', quantity: '1000000' }]],
    ['nothing at all', []],
  ])('refuses %s as an invalid plan', (_label, shown) => {
    const error = refusal(() => verifyWithdrawal({ held, terms, atMs: MID, beneficiary: ME, shown }))
    expect(error).toBeInstanceOf(ClaimError)
    expect((error as ClaimError).reason).toBe('invalid-plan')
  })

  it('refuses to build a withdrawal when the chain has nothing free yet, even if the relayer showed nothing', () => {
    const error = refusal(() => verifyWithdrawal({ held, terms, atMs: 0, beneficiary: ME, shown: [] }))
    expect(error).toBeInstanceOf(ClaimError)
    expect((error as ClaimError).reason).toBe('invalid-plan')
  })

  it('refuses when the position on the chain has no more to release, whatever the relayer said', () => {
    const error = refusal(() => verifyWithdrawal({ held: { lovelace: 4_000_000n, [UNIT]: 500n }, terms, atMs: MID, beneficiary: ME, shown: shownHalf }))
    expect((error as ClaimError).reason).toBe('invalid-plan')
  })

  it('refuses a position whose beneficiary on the chain is not this wallet, or is a script', () => {
    const other = refusal(() => verifyWithdrawal({ held, terms: { ...terms, beneficiary: { kind: 'key', hash: 'cc'.repeat(28) } }, atMs: MID, beneficiary: ME, shown: shownHalf }))
    const script = refusal(() => verifyWithdrawal({ held, terms: { ...terms, beneficiary: { kind: 'script', hash: ME } }, atMs: MID, beneficiary: ME, shown: shownHalf }))
    expect((other as ClaimError).reason).toBe('invalid-plan')
    expect((script as ClaimError).reason).toBe('invalid-plan')
  })
})
