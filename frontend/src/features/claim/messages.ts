import type { ClaimFailure } from './errors'
import type { Stage } from './claim-reducer'

export const STEPS: readonly { id: Stage | 'confirmed'; label: string }[] = [
  { id: 'planning', label: 'Fetch a fresh proof' },
  { id: 'building', label: 'Build the transaction' },
  { id: 'awaiting-signature', label: 'Sign in your wallet' },
  { id: 'submitting', label: 'Submit' },
  { id: 'confirming', label: 'Wait for the chain' },
  { id: 'confirmed', label: 'Confirmed' },
]

export const BUSY: Record<Stage, string> = {
  planning: 'Fetching proof…',
  building: 'Building transaction…',
  'awaiting-signature': 'Waiting for your signature…',
  submitting: 'Submitting…',
  confirming: 'Waiting for confirmation…',
}

export const FAILURES: Record<ClaimFailure, { title: string; text: string; retry: boolean }> = {
  'stale-plan': { title: 'The proof is out of date', text: 'The campaign changed while you were signing. Try again.', retry: true },
  'rejected-by-user': { title: 'Signature rejected', text: 'You declined to sign in your wallet. Nothing was sent.', retry: true },
  'insufficient-funds': { title: 'Not enough ADA', text: 'Not enough ADA for the fees and the minimum position balance.', retry: true },
  'wrong-network': { title: 'Wrong network', text: 'Your wallet is not on a preprod account.', retry: true },
  'wallet-out-of-sync': {
    title: 'Your wallet is out of sync',
    text: 'Your wallet built this on a transaction the chain does not have. Nothing was sent. Wait a few minutes or resync the wallet, then try again.',
    retry: true,
  },
  'invalid-plan': { title: "The server's answer was refused", text: 'It does not match the campaign, so nothing was signed. Try again later.', retry: true },
  'too-late': { title: 'The claim window is closing', text: 'The campaign is closed or about to close. Nothing was sent.', retry: false },
  'already-claimed': { title: 'Already claimed', text: 'This allocation was already claimed. Nothing was sent.', retry: false },
  unavailable: { title: 'Temporarily unavailable', text: 'The relayer or the chain provider did not answer. Nothing was sent. Try again in a moment.', retry: true },
  'not-confirmed': {
    title: 'Not on the chain yet',
    text: 'The transaction was sent but is not on the chain yet. It may still go through: check it before trying again.',
    retry: false,
  },
  unknown: { title: 'Something went wrong', text: 'The claim could not be completed. Nothing was confirmed on the chain.', retry: true },
}
