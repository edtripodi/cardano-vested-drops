import { withdrawable, type Value, type VestingPosition } from 'cardano-vested-drops-off-chain'
import { ClaimError } from '../claim/errors'

export type WithdrawalCheck = {
  /** What the output holds on the chain. */
  held: Value
  /** The datum of that output, decoded from the chain. */
  terms: VestingPosition
  atMs: number
  /** Payment-key hash of the connected wallet. */
  beneficiary: string
  /** What the user was shown and agreed to take. */
  shown: { unit: string; quantity: string }[]
}

/**
 * The relayer said what could be taken; the chain decides. Nothing is built unless the position's own
 * datum names this wallet and releases exactly what was shown, no more and no less, and something.
 */
export function verifyWithdrawal({ held, terms, atMs, beneficiary, shown }: WithdrawalCheck): void {
  if (terms.beneficiary.kind !== 'key' || terms.beneficiary.hash !== beneficiary) throw new ClaimError('invalid-plan')
  const free = Object.entries(withdrawable(held, terms, atMs))
  const wanted = new Map(shown.map((a) => [a.unit, a.quantity]))
  const same = free.length > 0 && free.length === wanted.size && free.every(([unit, quantity]) => wanted.get(unit) === quantity.toString())
  if (!same) throw new ClaimError('invalid-plan')
}
