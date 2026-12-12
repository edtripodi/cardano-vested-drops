import type { BrowserWallet, NetworkInput } from '@meshsdk/core'
import type { Api } from '../../shared/api/client'
import { chainProvider } from '../../shared/chain/provider'
import { isKnownDeployment, PREPROD_DEPLOYMENT, type Deployment } from '../../shared/deployment'
import { classify } from './classify'
import { awaitOnChain } from './confirm'
import type { ClaimEngine } from './engine'
import { ClaimError } from './errors'
import { positionGone } from '../positions/gone'
import { claimWindow } from './window'

const POLL_MS = 5000
const TIMEOUT_MS = 5 * 60_000

export type MeshEngineOptions = {
  api: Api
  /** Where the relayer's read-only chain proxy is (`<relayer>/chain`): the provider's key stays on the server. */
  chainUrl: string
  /** The connected wallet, or null when there is none. */
  wallet: () => BrowserWallet | null
  /** The chain's slot clock. The app is preprod; a test runs on a devnet with its own genesis. */
  network?: NetworkInput
  /** How far ahead of the tip a claim's validity range may reach; the default suits preprod. */
  aheadSlots?: number
  /** The scripts a plan may be for; the default is the preprod deployment. */
  deployment?: Deployment
}

/**
 * The real claim and withdrawal: plan from the relayer, check it, build with Mesh, sign and submit with the user's
 * wallet, and wait until the chain shows the transaction. Mesh and the contract bindings are
 * loaded here, on the first claim, not with the page.
 */
export function createMeshClaimEngine({ api, chainUrl, wallet: getWallet, network = 'preprod', aheadSlots, deployment = PREPROD_DEPLOYMENT }: MeshEngineOptions): ClaimEngine {
  return {
    async run(request, onStage) {
      try {
        onStage('planning')
        const [plan, health] = await Promise.all([api.claimPlan(request.policyId, [request.beneficiary]), api.health()])

        if (!isKnownDeployment(plan.deps, deployment)) throw new ClaimError('invalid-plan')

        onStage('building')
        const wallet = getWallet()
        if (!wallet) throw new ClaimError('unknown')
        if ((await wallet.getNetworkId()) !== 0) throw new ClaimError('wrong-network')
        const [mesh, offChain, { verifyPlan }] = await Promise.all([import('@meshsdk/core'), import('cardano-vested-drops-off-chain'), import('./verify')])
        const provider = chainProvider(mesh, { chain: health.chain, chainUrl })
        const contract = new offChain.CampaignContract({
          provider,
          network,
          networkId: 0,
          wallet,
          deps: {
            vestingScriptHash: plan.deps.vestingScriptHash,
            settingsPolicy: plan.deps.settingsPolicy,
            settingsTokenName: plan.deps.settingsTokenName,
            maxCreationFee: BigInt(plan.deps.maxCreationFee),
            maxClaimFee: BigInt(plan.deps.maxClaimFee),
          },
        })
        const verified = verifyPlan(plan, request, (ref) => contract.getScripts(ref))
        const slots = claimWindow({
          tipSlot: health.tipSlot,
          maxRangeWidthMs: verified.datum.maxRangeWidthMs,
          claimDeadlineMs: verified.datum.claimDeadlineMs,
          msOfSlot: (slot) => mesh.timeAt(network, slot),
          aheadSlots,
        })
        const built = await contract.claim({ ...verified, window: slots })

        onStage('awaiting-signature')
        await built.sign()

        onStage('submitting')
        await built.submit({ submitter: wallet })

        onStage('confirming')
        return await awaitOnChain({
          txHash: built.txHash,
          pollMs: POLL_MS,
          timeoutMs: TIMEOUT_MS,
          seen: async () => (await provider.fetchUTxOs(built.txHash)).length > 0,
        })
      } catch (error) {
        throw classify(error)
      }
    },

    async withdraw(request, onStage) {
      try {
        onStage('building')
        const wallet = getWallet()
        if (!wallet) throw new ClaimError('unknown')
        if ((await wallet.getNetworkId()) !== 0) throw new ClaimError('wrong-network')
        const [mesh, offChain, { verifyWithdrawal }, health] = await Promise.all([
          import('@meshsdk/core'),
          import('cardano-vested-drops-off-chain'),
          import('../positions/verify'),
          api.health(),
        ])
        const provider = chainProvider(mesh, { chain: health.chain, chainUrl })
        // The terms come from the output on the chain, not from the relayer's listing.
        const utxo = (await provider.fetchUTxOs(request.utxo.txHash, request.utxo.outputIndex)).find((u) => u.input.outputIndex === request.utxo.outputIndex)
        if (!utxo?.output.plutusData) throw new ClaimError('stale-plan')
        const terms = offChain.decodeVestingDatum(utxo.output.plutusData)
        const held = Object.fromEntries(utxo.output.amount.map((a) => [a.unit, BigInt(a.quantity)]))
        verifyWithdrawal({ held, terms, atMs: request.atMs, beneficiary: request.beneficiary, shown: request.shown })
        const built = await offChain.withdrawFromPosition({ provider, network, wallet, utxo, position: terms, atMs: request.atMs })

        onStage('awaiting-signature')
        await built.sign()

        onStage('submitting')
        await built.submit({ submitter: wallet })

        onStage('confirming')
        return await awaitOnChain({
          txHash: built.txHash,
          pollMs: POLL_MS,
          timeoutMs: TIMEOUT_MS,
          seen: async () => (await provider.fetchUTxOs(built.txHash)).length > 0 && (await positionGone(api, request.beneficiary, request.utxo)),
        })
      } catch (error) {
        throw classify(error)
      }
    },
  }
}
