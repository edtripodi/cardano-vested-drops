import { ClaimError, type ClaimFailure } from './errors'

const BY_CODE: Record<string, ClaimFailure> = {
  // Mesh, the wallet
  SIGN_DECLINED: 'rejected-by-user',
  INSUFFICIENT_FUNDS: 'insufficient-funds',
  // Mesh, the wallet's submitter refusing a transaction: most likely a plan another claim outdated
  REJECTED: 'stale-plan',
  // the relayer (spec/api.md §5)
  ALLOCATION_ALREADY_CLAIMED: 'already-claimed',
  CAMPAIGN_NOT_OPEN: 'too-late',
  ALLOCATION_NOT_FOUND: 'invalid-plan',
  TREE_OUT_OF_SYNC: 'unavailable',
  UPSTREAM_UNAVAILABLE: 'unavailable',
  RATE_LIMITED: 'unavailable',
  NETWORK: 'unavailable',
}

// Library codes are SHOUTING_SNAKE_CASE constants. Anything else could carry data, so it is dropped.
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{2,39}$/

/** What went wrong, from whatever the planning, building, signing or submitting threw. Never carries the original message. */
export function classify(error: unknown): ClaimError {
  if (error instanceof ClaimError) return error
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  const reason = typeof code === 'string' ? (BY_CODE[code] ?? 'unknown') : 'unknown'
  return reason === 'unknown' && typeof code === 'string' && CODE_SHAPE.test(code) ? new ClaimError(reason, undefined, code) : new ClaimError(reason)
}
