/** Why a claim did not complete. `invalid-plan` is a relayer answer the app refused to sign. */
export type ClaimFailure =
  | 'stale-plan'
  | 'rejected-by-user'
  | 'insufficient-funds'
  | 'wrong-network'
  | 'wallet-out-of-sync'
  | 'invalid-plan'
  | 'too-late'
  | 'already-claimed'
  | 'unavailable'
  | 'not-confirmed'
  | 'unknown'

export class ClaimError extends Error {
  constructor(
    readonly reason: ClaimFailure,
    /** Set once the transaction was handed to the wallet's submitter. */
    readonly txHash?: string,
    /** The provider's or the library's error code (never its message), for an unclassified failure. */
    readonly code?: string,
  ) {
    super(reason)
    this.name = 'ClaimError'
  }
}
