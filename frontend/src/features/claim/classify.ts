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

// Mesh turns any error of a wallet's submitter into SUBMIT_FAILED and keeps the wallet's own in `cause`.
// Lace answers with one of these texts when the transaction spends outputs the chain does not have: ones of
// an earlier transaction of its own that never landed (its own wording, or the ledger rule it relays).
// Only a fixed reason leaves here, never the text.
const MISSING_INPUTS = /all inputs are spent|BadInputsUTxO/i
const CAUSE_DEPTH = 3

function missingInputs(error: unknown, depth = 0): boolean {
  if (depth > CAUSE_DEPTH) return false
  if (typeof error === 'string') return MISSING_INPUTS.test(error)
  if (typeof error !== 'object' || error === null) return false
  const { message, info, cause } = error as { message?: unknown; info?: unknown; cause?: unknown }
  return [message, info].some((text) => typeof text === 'string' && MISSING_INPUTS.test(text)) || missingInputs(cause, depth + 1)
}

/** What went wrong, from whatever the planning, building, signing or submitting threw. Never carries the original message. */
export function classify(error: unknown): ClaimError {
  if (error instanceof ClaimError) return error
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  if (code === 'SUBMIT_FAILED' && missingInputs((error as { cause?: unknown }).cause)) return new ClaimError('wallet-out-of-sync')
  const reason = typeof code === 'string' ? (BY_CODE[code] ?? 'unknown') : 'unknown'
  return reason === 'unknown' && typeof code === 'string' && CODE_SHAPE.test(code) ? new ClaimError(reason, undefined, code) : new ClaimError(reason)
}
