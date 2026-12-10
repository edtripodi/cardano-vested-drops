import type { ClaimFailure } from './errors'

/** The stages of a claim (docs/06 Q17). `confirmed` is reached only through `confirming`. */
export const STAGES = ['planning', 'building', 'awaiting-signature', 'submitting', 'confirming'] as const
export type Stage = (typeof STAGES)[number]

export type ClaimState =
  | { status: 'idle' }
  | { status: Stage; attempt: 1 | 2 }
  | { status: 'confirmed'; txHash: string }
  | { status: 'failed'; reason: ClaimFailure; txHash?: string; code?: string }

export type ClaimEvent =
  | { type: 'start' }
  | { type: 'stage'; stage: Stage }
  | { type: 'retry' }
  | { type: 'confirmed'; txHash: string }
  | { type: 'failed'; reason: ClaimFailure; txHash?: string; code?: string }
  | { type: 'reset' }

export const initialClaim: ClaimState = { status: 'idle' }

export const isBusy = (state: ClaimState): state is Extract<ClaimState, { attempt: 1 | 2 }> => 'attempt' in state

export function claimReducer(state: ClaimState, event: ClaimEvent): ClaimState {
  switch (event.type) {
    case 'start':
      return state.status === 'idle' || state.status === 'failed' ? { status: 'planning', attempt: 1 } : state
    case 'stage':
      return isBusy(state) && STAGES.indexOf(event.stage) > STAGES.indexOf(state.status) ? { status: event.stage, attempt: state.attempt } : state
    case 'retry':
      return isBusy(state) && state.attempt === 1 ? { status: 'planning', attempt: 2 } : state
    case 'confirmed':
      return state.status === 'confirming' ? { status: 'confirmed', txHash: event.txHash } : state
    case 'failed':
      return isBusy(state) ? { status: 'failed', reason: event.reason, ...(event.txHash ? { txHash: event.txHash } : {}), ...(event.code ? { code: event.code } : {}) } : state
    case 'reset':
      return isBusy(state) ? state : initialClaim
  }
}
