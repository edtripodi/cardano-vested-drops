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
  /** The same for taking what has unlocked out of one vesting position. */
  withdraw: (request: WithdrawRequest, onStage: (stage: Stage) => void) => Promise<string>
}

export type WithdrawRequest = {
  utxo: { txHash: string; outputIndex: number }
  /** Payment-key hash of the connected wallet, the beneficiary of the position. */
  beneficiary: string
  /** The time the amounts were worked out at, and the `validFrom` of the transaction. */
  atMs: number
  /** What the user was shown and agreed to take. */
  shown: { unit: string; quantity: string }[]
}
