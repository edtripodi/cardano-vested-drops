import type { BrowserWallet, NetworkInput } from '@meshsdk/core'
import type { Api } from '../../shared/api/client'
import { chainProvider } from '../../shared/chain/provider'
import { classify } from './classify'
import { awaitOnChain } from './confirm'
import type { ClaimEngine } from './engine'
import { ClaimError } from './errors'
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
}

/**
 * The real claim: plan from the relayer, check it, build with Mesh, sign and submit with the user's
 * wallet, and wait until the chain shows the transaction. Mesh and the contract bindings are
 * loaded here, on the first claim, not with the page.
 */
export function createMeshClaimEngine({ api, chainUrl, wallet: getWallet, network = 'preprod' }: MeshEngineOptions): ClaimEngine {
  return {
    async run(request, onStage) {
      try {
        onStage('planning')
        const [plan, health] = await Promise.all([api.claimPlan(request.policyId, [request.beneficiary]), api.health()])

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
  }
}
