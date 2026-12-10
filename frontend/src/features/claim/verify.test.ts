import { resolveScriptRef } from '@meshsdk/core'
// @vitest-environment node
import { CampaignContract } from 'cardano-vested-drops-off-chain'
import { describe, expect, it } from 'vitest'
import { POLICY, fixtures } from '../../test/fake-api'
import type { ClaimPlan } from '../../shared/api/schemas'
import { ClaimError } from './errors'
import { verifyPlan } from './verify'

// The fixture is a batch; the browser claims one leaf at a time.
const plan: ClaimPlan = { ...fixtures.claimPlan, items: [fixtures.claimPlan.items[0]!] }
const expected = { policyId: POLICY, beneficiary: plan.items[0]!.beneficiary, bundle: plan.items[0]!.bundle }

// The contract is only asked for its (pure) scripts here; no wallet is involved.
const scriptsOf = (p: ClaimPlan) => {
  const contract = new CampaignContract({
    provider: {} as never,
    network: 'preprod',
    networkId: 0,
    wallet: {} as never,
    deps: {
      vestingScriptHash: p.deps.vestingScriptHash,
      settingsPolicy: p.deps.settingsPolicy,
      settingsTokenName: p.deps.settingsTokenName,
      maxCreationFee: BigInt(p.deps.maxCreationFee),
      maxClaimFee: BigInt(p.deps.maxClaimFee),
    },
  })
  return (ref: ClaimPlan['ref']) => contract.getScripts(ref)
}

const reasonOf = (p: ClaimPlan, e = expected) => {
  try {
    verifyPlan(p, e, scriptsOf(p))
  } catch (error) {
    expect(error).toBeInstanceOf(ClaimError)
    return (error as ClaimError).reason
  }
  return null
}

const withUtxo = (patch: Partial<ClaimPlan['utxo']['output']>): ClaimPlan => ({
  ...plan,
  utxo: { ...plan.utxo, output: { ...plan.utxo.output, ...patch } },
})

describe('verifyPlan (spec/api.md §6): what is checked before anyone is asked to sign', () => {
  it('accepts the real fixture and returns what the transaction is built from', () => {
    const verified = verifyPlan(plan, expected, scriptsOf(plan))
    expect(verified.datum.root).toBe(plan.root)
    expect(verified.datum.reserve).toBe(BigInt(plan.datum.reserve))
    expect(verified.items).toHaveLength(1)
    expect(verified.items[0]!.leaf.beneficiary).toEqual({ kind: 'key', hash: expected.beneficiary.slice(4) })
    expect(verified.items[0]!.leaf.bundle[0]!.total).toBe(BigInt(expected.bundle[0]!.total))
    expect(verified.nextRoot).toBe(plan.nextRoot)
    expect(verified.scriptUtxo?.output.scriptHash).toBe(plan.policyId)
    // Completed with the script the client computed itself, not with bytes from the relayer.
    expect(verified.scriptUtxo?.output.scriptRef).toBe(resolveScriptRef({ code: scriptsOf(plan)(plan.ref).script, version: 'V3' }))
  })

  it('refuses a plan for another campaign than the one on screen', () => {
    expect(reasonOf(plan, { ...expected, policyId: 'ab'.repeat(28) })).toBe('invalid-plan')
  })

  it('refuses a campaign whose scripts do not hash to the policy ID (the relayer lies about ref or deps)', () => {
    expect(reasonOf({ ...plan, deps: { ...plan.deps, maxClaimFee: '1' } })).toBe('invalid-plan')
    expect(reasonOf({ ...plan, ref: { ...plan.ref, tokenName: '00' } })).toBe('invalid-plan')
  })

  it('refuses a UTxO that is not at the campaign address or lacks the thread token', () => {
    expect(reasonOf(withUtxo({ address: plan.settings.feeAddress }))).toBe('invalid-plan')
    expect(reasonOf(withUtxo({ amount: plan.utxo.output.amount.filter((a) => a.unit === 'lovelace') }))).toBe('invalid-plan')
  })

  it('refuses a UTxO without an inline datum, or whose datum root is not the root of the plan', () => {
    expect(reasonOf(withUtxo({ plutusData: undefined }))).toBe('invalid-plan')
    expect(reasonOf({ ...plan, root: '00'.repeat(32) })).toBe('invalid-plan')
  })

  it('refuses a plan that is not for exactly the connected wallet', () => {
    expect(reasonOf({ ...plan, items: [] })).toBe('invalid-plan')
    expect(reasonOf({ ...plan, items: [plan.items[0]!, plan.items[0]!] })).toBe('invalid-plan')
    expect(reasonOf(plan, { ...expected, beneficiary: 'key:' + 'cd'.repeat(28) })).toBe('invalid-plan')
  })

  it('refuses a bundle other than the one shown to the user', () => {
    const [asset] = expected.bundle
    expect(reasonOf(plan, { ...expected, bundle: [{ ...asset!, total: '1201' }] })).toBe('invalid-plan')
    expect(reasonOf(plan, { ...expected, bundle: [] })).toBe('invalid-plan')
  })

  it('refuses a Settings UTxO without the Settings token', () => {
    expect(reasonOf({ ...plan, settings: { ...plan.settings, utxo: { ...plan.settings.utxo, output: { ...plan.settings.utxo.output, amount: [{ unit: 'lovelace', quantity: '5000000' }] } } } })).toBe('invalid-plan')
  })

  it('uses a reference script only if it is the campaign script, otherwise carries the script itself', () => {
    const good = { ...plan.utxo, output: { ...plan.utxo.output, scriptHash: plan.policyId } }
    const bad = { ...plan.utxo, output: { ...plan.utxo.output, scriptHash: 'ab'.repeat(28) } }
    expect(verifyPlan({ ...plan, scriptUtxo: good }, expected, scriptsOf(plan)).scriptUtxo).toBeDefined()
    expect(verifyPlan({ ...plan, scriptUtxo: bad }, expected, scriptsOf(plan)).scriptUtxo).toBeUndefined()
    expect(verifyPlan({ ...plan, scriptUtxo: null }, expected, scriptsOf(plan)).scriptUtxo).toBeUndefined()
  })
})
