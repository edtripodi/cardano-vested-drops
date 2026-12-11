import type { ClaimFailure } from '../claim/errors'
import type { Phase } from './engine'
import type { StepId } from './plan'

export type SponsorState =
  | { status: 'idle' }
  | { status: 'running'; step: StepId; phase: Phase }
  | { status: 'done' }
  | { status: 'failed'; step: StepId; reason: ClaimFailure; txHash?: string; code?: string }

export type SponsorEvent =
  | { type: 'start'; step: StepId }
  | { type: 'phase'; step: StepId; phase: Phase }
  | { type: 'done' }
  | { type: 'failed'; reason: ClaimFailure; txHash?: string; code?: string }
  | { type: 'reset' }

export const initialSponsor: SponsorState = { status: 'idle' }

export const isRunning = (state: SponsorState): state is Extract<SponsorState, { status: 'running' }> => state.status === 'running'

export function sponsorReducer(state: SponsorState, event: SponsorEvent): SponsorState {
  switch (event.type) {
    case 'start':
      return state.status === 'running' || state.status === 'done' ? state : { status: 'running', step: event.step, phase: 'building' }
    case 'phase':
      return isRunning(state) ? { status: 'running', step: event.step, phase: event.phase } : state
    case 'done':
      return isRunning(state) ? { status: 'done' } : state
    case 'failed':
      return isRunning(state)
        ? { status: 'failed', step: state.step, reason: event.reason, ...(event.txHash ? { txHash: event.txHash } : {}), ...(event.code ? { code: event.code } : {}) }
        : state
    case 'reset':
      return isRunning(state) ? state : initialSponsor
  }
}
