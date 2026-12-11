import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../shared/api/client'
import type { Position } from '../../shared/api/schemas'
import { fixtures } from '../../test/fake-api'
import { positionGone } from './gone'

const HASH = 'bb'.repeat(28)
const at = (i: number): Position => ({ ...fixtures.positions.positions[0]!, utxo: { txHash: i.toString(16).padStart(64, '0'), outputIndex: 0 } })

/** A relayer holding `all`, paged as spec/api.md says. */
const relayer = (all: Position[]) =>
  ({ positions: vi.fn(async (_hash: string, { limit = 50, offset = 0 } = {}) => ({ positions: all.slice(offset, offset + limit), total: all.length, limit, offset, truncated: false })) }) as unknown as Pick<Api, 'positions'>

describe('positionGone', () => {
  it('is false while the relayer still lists the output', async () => {
    expect(await positionGone(relayer([at(1), at(2)]), HASH, at(2).utxo)).toBe(false)
  })

  it('is true once it is not listed', async () => {
    expect(await positionGone(relayer([at(1), at(3)]), HASH, at(2).utxo)).toBe(true)
  })

  it('looks through every page, not only the first', async () => {
    const all = Array.from({ length: 120 }, (_, i) => at(i))
    const api = relayer(all)
    expect(await positionGone(api, HASH, at(110).utxo)).toBe(false)
    expect(api.positions).toHaveBeenCalledTimes(3)
    expect(api.positions).toHaveBeenLastCalledWith(HASH, { limit: 50, offset: 100 })
  })

  it('stops at the last page: no extra read when the total is an exact page', async () => {
    const api = relayer(Array.from({ length: 50 }, (_, i) => at(i)))
    expect(await positionGone(api, HASH, at(99).utxo)).toBe(true)
    expect(api.positions).toHaveBeenCalledTimes(1)
  })

  it('reads each page once, and no page past the end, when the output is not there', async () => {
    const api = relayer(Array.from({ length: 120 }, (_, i) => at(i)))
    expect(await positionGone(api, HASH, at(999).utxo)).toBe(true)
    expect(api.positions).toHaveBeenCalledTimes(3)
  })

  it('is true for a wallet with nothing left', async () => {
    expect(await positionGone(relayer([]), HASH, at(1).utxo)).toBe(true)
  })

  it('does not call it gone when the relayer cannot be asked', async () => {
    const api = { positions: vi.fn().mockRejectedValue(new Error('down')) } as unknown as Pick<Api, 'positions'>
    await expect(positionGone(api, HASH, at(1).utxo)).rejects.toThrow('down')
  })
})
