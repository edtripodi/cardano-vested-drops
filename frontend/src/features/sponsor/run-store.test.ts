import { beforeEach, describe, expect, it } from 'vitest'
import { newRun } from './plan'
import { loadRuns, saveRun } from './run-store'

const HASH = 'ab'.repeat(28)
const params = { tokens: 5, durationMinutes: 3, windowDays: 2 }

beforeEach(() => localStorage.clear())

describe('run store', () => {
  it('has nothing at first, and survives garbage', () => {
    expect(loadRuns()).toEqual([])
    localStorage.setItem('vd.sponsor.runs.v1', '{not json')
    expect(loadRuns()).toEqual([])
    localStorage.setItem('vd.sponsor.runs.v1', '{"a":1}')
    expect(loadRuns()).toEqual([])
  })

  it('keeps a run and gives it back, newest first', () => {
    const a = newRun(HASH, params, 1)
    const b = newRun(HASH, params, 2)
    saveRun(a)
    saveRun(b)
    expect(loadRuns().map((r) => r.id)).toEqual([b.id, a.id])
  })

  it('replaces the run with the same id instead of repeating it', () => {
    const a = newRun(HASH, params, 1)
    saveRun(a)
    saveRun({ ...a, registered: true })
    const runs = loadRuns()
    expect(runs).toHaveLength(1)
    expect(runs[0]!.registered).toBe(true)
  })

  it('keeps only the last twenty', () => {
    for (let i = 0; i < 25; i++) saveRun(newRun(HASH, params, i))
    expect(loadRuns()).toHaveLength(20)
  })

  it('drops a damaged entry and keeps the rest', () => {
    const good = newRun(HASH, params, 1)
    localStorage.setItem('vd.sponsor.runs.v1', JSON.stringify([{ id: 'x' }, good]))
    expect(loadRuns().map((r) => r.id)).toEqual([good.id])
  })

  it('stores public data only: no key, no seed, no address', () => {
    saveRun(newRun(HASH, params, 1))
    expect(Object.keys(JSON.parse(localStorage.getItem('vd.sponsor.runs.v1')!)[0]).sort()).toEqual([
      'assetName',
      'beneficiary',
      'createdMs',
      'id',
      'params',
      'thread',
    ])
  })

  it('does not throw when the storage refuses', () => {
    const full = { getItem: () => null, setItem: () => { throw new Error('quota') } } as unknown as Storage
    expect(() => saveRun(newRun(HASH, params, 1), full)).not.toThrow()
  })
})
