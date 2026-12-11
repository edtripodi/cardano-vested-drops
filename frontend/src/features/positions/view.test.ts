import { vestedQuantity } from '@contracts-library/meshjs'
import { describe, expect, it } from 'vitest'
import positionsJson from '../../../../spec/api-fixtures/positions.json'
import { positionsSchema, type Position } from '../../shared/api/schemas'
import { WITHDRAW_LEAD_MS, positionView } from './view'

const base = positionsSchema.parse(positionsJson).positions[0]!
const TOKEN = base.vesting[0]!.unit
const LEAD = WITHDRAW_LEAD_MS

const view = (nowMs: number, patch: Partial<Position> = {}) => positionView({ ...base, ...patch }, nowMs)

describe('positionView', () => {
  it('shows nothing withdrawable before the schedule starts, and the reference time it used', () => {
    const v = view(base.startMs + LEAD)
    expect(v.atMs).toBe(base.startMs)
    expect(v.phase).toBe('vesting')
    expect(v.withdrawable).toEqual([])
    expect(v.assets).toEqual([{ unit: TOKEN, total: '1000', unlocked: '0', locked: '1000' }])
  })

  it('lets the beneficiary take the unlocked half and keeps the ada as the reserve', () => {
    const v = view(base.startMs + (base.endMs - base.startMs) / 2 + LEAD)
    expect(v.phase).toBe('vesting')
    expect(v.assets[0]).toMatchObject({ unlocked: '500', locked: '500' })
    expect(v.withdrawable).toEqual([{ unit: TOKEN, quantity: '500' }])
    expect(v.canWithdraw).toBe(true)
  })

  it('gives the ada back with the last withdrawal, once nothing is locked', () => {
    const v = view(base.endMs + LEAD)
    expect(v.phase).toBe('unlocked')
    expect(v.withdrawable).toEqual(
      expect.arrayContaining([
        { unit: 'lovelace', quantity: '4000000' },
        { unit: TOKEN, quantity: '1000' },
      ]),
    )
  })

  it('stays withdrawable after the recovery date, flagged as recoverable by the locker', () => {
    const v = view(base.recoveryMs + LEAD)
    expect(v.phase).toBe('recoverable')
    expect(v.canWithdraw).toBe(true)
  })

  it('counts what an earlier withdrawal already took: nothing more to take if the output holds only the locked part', () => {
    const v = view(base.startMs + (base.endMs - base.startMs) / 2 + LEAD, {
      value: [
        { unit: 'lovelace', quantity: '4000000' },
        { unit: TOKEN, quantity: '500' },
      ],
    })
    expect(v.withdrawable).toEqual([])
    expect(v.canWithdraw).toBe(false)
  })

  it('offers no withdraw to a script beneficiary, even when something is free', () => {
    const v = view(base.endMs + LEAD, { beneficiary: { kind: 'script', hash: base.beneficiary.hash } })
    expect(v.withdrawable.length).toBeGreaterThan(0)
    expect(v.canWithdraw).toBe(false)
  })

  it('rounds what has unlocked the way the validator does', () => {
    for (const [total, at] of [[7n, 100_000], [1001n, 333_333], [999_999_999_999n, 600_999]] as const) {
      const v = positionView(
        { ...base, vesting: [{ unit: TOKEN, total: total.toString() }], value: [{ unit: TOKEN, quantity: total.toString() }] },
        at + LEAD,
      )
      expect(v.assets[0]!.unlocked).toBe(vestedQuantity(total, base.startMs, base.endMs, at).toString())
    }
  })
})
