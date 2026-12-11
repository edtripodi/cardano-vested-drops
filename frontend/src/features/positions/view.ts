import { withdrawable, type Value } from 'cardano-vested-drops-off-chain'
import type { Position } from '../../shared/api/schemas'

/** A withdrawal is valid from this long before the clock, so a node that is a little behind still accepts it (Q3 of docs/13). */
export const WITHDRAW_LEAD_MS = 60_000

const POLICY_HEX = 56

export type PositionView = {
  /** The time the amounts are worked out at, which is also the `validFrom` of a withdrawal. */
  atMs: number
  phase: 'vesting' | 'unlocked' | 'recoverable'
  assets: { unit: string; total: string; unlocked: string; locked: string }[]
  withdrawable: { unit: string; quantity: string }[]
  canWithdraw: boolean
}

/** What the clock makes of a position the relayer listed: the server sends the chain's word, the browser works out the rest. */
export function positionView(position: Position, nowMs: number): PositionView {
  const atMs = nowMs - WITHDRAW_LEAD_MS
  const held: Value = Object.fromEntries(position.value.map((a) => [a.unit, BigInt(a.quantity)]))
  const free = withdrawable(
    held,
    {
      beneficiary: position.beneficiary,
      locker: position.locker,
      vesting: position.vesting.map((a) => ({ policy: a.unit.slice(0, POLICY_HEX), name: a.unit.slice(POLICY_HEX), total: BigInt(a.total) })),
      startMs: position.startMs,
      endMs: position.endMs,
      recoveryMs: position.recoveryMs,
    },
    atMs,
  )
  const freeList = Object.entries(free).map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }))
  const span = BigInt(position.endMs - position.startMs)
  const assets = position.vesting.map(({ unit, total }) => {
    const sum = BigInt(total)
    const elapsed = BigInt(Math.min(Math.max(atMs, position.startMs), position.endMs) - position.startMs)
    const unlocked = (sum * elapsed) / span
    return { unit, total, unlocked: unlocked.toString(), locked: (sum - unlocked).toString() }
  })
  return {
    atMs,
    phase: nowMs >= position.recoveryMs ? 'recoverable' : atMs >= position.endMs ? 'unlocked' : 'vesting',
    assets,
    withdrawable: freeList,
    canWithdraw: position.beneficiary.kind === 'key' && freeList.length > 0,
  }
}
