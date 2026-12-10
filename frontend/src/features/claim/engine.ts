import type { Asset } from '../../shared/api/schemas'
import type { Stage } from './claim-reducer'

export type ClaimRequest = {
  policyId: string
  /** `key:<hash>` of the connected wallet. */
  beneficiary: string
  /** The bundle the user was shown and agreed to. */
  bundle: Asset[]
}

/**
 * Plans, builds, signs and submits one claim, and resolves with the transaction hash only once the
 * transaction is seen on the chain. Rejects with a `ClaimError`. The real one is `createMeshClaimEngine`.
 */
export type ClaimEngine = {
  run: (request: ClaimRequest, onStage: (stage: Stage) => void) => Promise<string>
}
