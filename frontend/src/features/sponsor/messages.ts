import type { ClaimFailure } from '../claim/errors'
import type { Phase } from './engine'
import type { StepId } from './plan'

export const BUSY: Record<Phase, string> = {
  building: 'Building transaction…',
  'awaiting-signature': 'Waiting for your signature…',
  submitting: 'Submitting…',
  confirming: 'Waiting for the chain…',
  registering: 'Registering…',
}

type Failure = { title: string; text: string }

export const FAILURES: Record<ClaimFailure, Failure> = {
  'rejected-by-user': { title: 'Signature rejected', text: 'You declined to sign in your wallet. Nothing was sent in this step.' },
  'insufficient-funds': { title: 'Not enough ADA', text: 'Your wallet does not hold enough preprod ADA for this step. Fund it from the faucet and try again.' },
  'wrong-network': { title: 'Wrong network', text: 'Your wallet is not on a preprod account.' },
  'wallet-out-of-sync': {
    title: 'Your wallet is out of sync',
    text: 'Your wallet built this step on a transaction the chain does not have. Nothing was sent. Wait a few minutes or resync the wallet, then try again.',
  },
  'stale-plan': { title: 'The chain moved on', text: 'The wallet or the relayer was behind the chain. Try again.' },
  'invalid-plan': { title: 'The answer was refused', text: 'It does not match what was built, so nothing was signed. Try again later.' },
  'too-late': { title: 'The window is too short', text: 'Choose a longer claim window and start again.' },
  'already-claimed': { title: 'Something went wrong', text: 'The step could not be completed. Try again.' },
  unavailable: { title: 'Temporarily unavailable', text: 'The relayer or the chain provider did not answer. Try again in a moment.' },
  'not-confirmed': {
    title: 'Not on the chain yet',
    text: 'The transaction was sent but is not on the chain yet. It may still go through: wait a minute, then try again. Nothing is repeated once the chain shows it.',
  },
  unknown: { title: 'Something went wrong', text: 'The step could not be completed. Nothing is repeated once the chain shows it: try again.' },
}

/** The relayer is the only step that can fail after the campaign exists: say so, because nothing is lost. */
export const REGISTER_FAILURE: Failure = {
  title: 'The campaign exists, the relayer is not ready',
  text: 'Your campaign is on the chain, but the relayer could not confirm it yet. Try again: this step alone is repeated.',
}

export const failureText = (step: StepId, reason: ClaimFailure): Failure =>
  step === 'register' && (reason === 'unavailable' || reason === 'unknown') ? REGISTER_FAILURE : FAILURES[reason]
