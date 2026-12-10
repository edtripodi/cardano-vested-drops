import { decodeCampaignDatum, type CampaignDatum, type ClaimItemInput, type SettingsRef } from 'cardano-vested-drops-off-chain'
import { resolveScriptRef, type UTxO } from '@meshsdk/core'
import type { Asset, ClaimPlan } from '../../shared/api/schemas'
import { ClaimError } from './errors'

export type ExpectedClaim = {
  /** The campaign the user is looking at (from the URL). */
  policyId: string
  /** `key:<hash>` of the connected wallet. */
  beneficiary: string
  /** The bundle the user was shown. */
  bundle: Asset[]
}

/** What `CampaignContract.claim` takes, built only from what was checked. */
export type VerifiedClaim = {
  ref: ClaimPlan['ref']
  utxo: UTxO
  datum: CampaignDatum
  items: ClaimItemInput[]
  nextRoot: string
  settings: SettingsRef
  scriptUtxo?: UTxO
}

type Scripts = { script: string; policyId: string; address: string; unit: string }

const invalid = () => new ClaimError('invalid-plan')

const withScript = (utxo: ClaimPlan['utxo'], script: string): UTxO => ({ ...utxo, output: { ...utxo.output, scriptRef: resolveScriptRef({ code: script, version: 'V3' }) } }) as UTxO

const holds = (utxo: ClaimPlan['utxo'], unit: string) => utxo.output.amount.some((a) => a.unit === unit && BigInt(a.quantity) > 0n)

const sameBundle = (a: readonly Asset[], b: readonly Asset[]) =>
  a.length === b.length && a.every((x, i) => x.policy === b[i]!.policy && x.name === b[i]!.name && x.total === b[i]!.total)

/**
 * The relayer is not trusted (spec/api.md §6). Before the wallet is asked to sign, recompute the
 * campaign from `ref` and `deps`, require it to be the campaign on screen, and require the plan to
 * be for exactly this wallet and this bundle. The validator enforces the rest on-chain.
 */
export function verifyPlan(plan: ClaimPlan, expected: ExpectedClaim, getScripts: (ref: ClaimPlan['ref']) => Scripts): VerifiedClaim {
  if (plan.policyId !== expected.policyId) throw invalid()
  const scripts = getScripts(plan.ref)
  if (scripts.policyId !== expected.policyId || scripts.address !== plan.address || plan.utxo.output.address !== scripts.address) throw invalid()
  if (!holds(plan.utxo, scripts.unit)) throw invalid()

  const cbor = plan.utxo.output.plutusData
  if (cbor === undefined) throw invalid()
  let datum: CampaignDatum
  try {
    datum = decodeCampaignDatum(cbor)
  } catch {
    throw invalid()
  }
  if (datum.root !== plan.root || plan.datum.root !== plan.root) throw invalid()

  const [item, ...rest] = plan.items
  if (!item || rest.length > 0 || item.beneficiary !== expected.beneficiary || !sameBundle(item.bundle, expected.bundle)) throw invalid()
  const [kind, hash] = item.beneficiary.split(':') as ['key' | 'script', string]

  if (!holds(plan.settings.utxo, plan.deps.settingsPolicy + plan.deps.settingsTokenName)) throw invalid()

  const useScriptRef = plan.scriptUtxo !== null && plan.scriptUtxo.output.scriptHash === scripts.policyId
  return {
    ref: plan.ref,
    utxo: plan.utxo as UTxO,
    datum,
    items: [
      {
        leaf: { beneficiary: { kind, hash }, bundle: item.bundle.map((a) => ({ policy: a.policy, name: a.name, total: BigInt(a.total) })) },
        proof: item.proof,
      },
    ],
    nextRoot: plan.nextRoot,
    settings: {
      utxo: plan.settings.utxo as UTxO,
      creationFee: BigInt(plan.settings.creationFee),
      claimFee: BigInt(plan.settings.claimFee),
      feeAddress: plan.settings.feeAddress,
    },
    // The relayer sends the reference output without the script bytes. The client already holds the
    // script it just recomputed from `ref` and `deps`, so it completes the output with its own bytes.
    ...(useScriptRef ? { scriptUtxo: withScript(plan.scriptUtxo!, scripts.script) } : {}),
  }
}
