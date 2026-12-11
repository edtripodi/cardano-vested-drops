import { describe, expect, it } from 'vitest'
import { FIXED, LIMITS, defaultForm, estimateLovelace, newRun, nextStep, runSchema, validateForm } from './plan'

const HASH = 'ab'.repeat(28)
const TX = 'cd'.repeat(32)
const POLICY = 'ef'.repeat(28)

describe('validateForm', () => {
  it('takes the defaults', () => {
    expect(validateForm(defaultForm())).toEqual({ ok: true, params: { tokens: 1000, durationMinutes: 10, windowDays: 7 } })
  })

  it('takes the limits themselves and trims spaces', () => {
    const lows = validateForm({ tokens: ' 1 ', durationMinutes: '1', windowDays: '1' })
    expect(lows).toEqual({ ok: true, params: { tokens: 1, durationMinutes: 1, windowDays: 1 } })
    const highs = validateForm({ tokens: String(LIMITS.tokens.max), durationMinutes: String(LIMITS.durationMinutes.max), windowDays: String(LIMITS.windowDays.max) })
    expect(highs.ok).toBe(true)
  })

  it.each([
    ['empty', ''],
    ['zero', '0'],
    ['negative', '-5'],
    ['a decimal', '1.5'],
    ['an exponent', '1e3'],
    ['hex', '0x10'],
    ['text', 'ten'],
    ['too many digits', '1234567890'],
  ])('refuses %s in every field, naming each', (_what, text) => {
    const result = validateForm({ tokens: text, durationMinutes: text, windowDays: text })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(['durationMinutes', 'tokens', 'windowDays'])
  })

  it.each([
    ['tokens', LIMITS.tokens.max + 1],
    ['durationMinutes', LIMITS.durationMinutes.max + 1],
    ['windowDays', LIMITS.windowDays.max + 1],
  ] as const)('refuses %s above its limit and only that field', (field, value) => {
    const result = validateForm({ ...defaultForm(), [field]: String(value) })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(Object.keys(result.errors)).toEqual([field])
  })
})

describe('the numbers behind the form', () => {
  it('estimates the wallet needs: campaign floor, reserve, creation fee, a margin and the claim', () => {
    expect(estimateLovelace(2_000_000n)).toBe(FIXED.minCampaignLovelace + FIXED.reserveLovelace + 2_000_000n + FIXED.marginLovelace + FIXED.claimLovelace)
  })

  it('keeps the validator floors: reserve and range width, and a recovery period above zero', () => {
    expect(FIXED.reserveLovelace).toBeGreaterThanOrEqual(2_000_000n)
    expect(FIXED.maxRangeWidthMs).toBeLessThanOrEqual(3_600_000)
    expect(FIXED.graceMs).toBeGreaterThan(0)
    expect(FIXED.maxClaimsPerTx).toBeLessThanOrEqual(12)
  })
})

describe('a run', () => {
  const params = { tokens: 5, durationMinutes: 3, windowDays: 2 }

  it('starts at the first step and is a valid stored run', () => {
    const run = newRun(HASH, params, 1_700_000_000_000)
    expect(runSchema.safeParse(run).success).toBe(true)
    expect(nextStep(run)).toBe('mint')
    expect(run.assetName).toBe('5644')
  })

  it('names each run apart, so two never share a campaign', () => {
    const names = new Set(Array.from({ length: 50 }, () => newRun(HASH, params, 0).thread))
    expect(names.size).toBeGreaterThan(40)
  })

  it('goes mint, create, register and then is done', () => {
    const run = newRun(HASH, params, 0)
    const minted = { ...run, token: { policyId: POLICY, txHash: TX } }
    const created = { ...minted, campaign: { txHash: TX, policyId: POLICY, claimDeadlineMs: 1, file: {} } }
    expect(nextStep(minted)).toBe('create')
    expect(nextStep(created)).toBe('register')
    expect(nextStep({ ...created, registered: true })).toBeNull()
  })

  it.each([
    ['a beneficiary that is not 28 bytes', { beneficiary: 'ab' }],
    ['a thread name that could be anything', { thread: 'whatever' }],
    ['a token transaction that is not 32 bytes', { token: { policyId: POLICY, txHash: 'ab' } }],
  ])('does not take %s from the browser storage', (_what, over) => {
    expect(runSchema.safeParse({ ...newRun(HASH, params, 0), ...over }).success).toBe(false)
  })
})
