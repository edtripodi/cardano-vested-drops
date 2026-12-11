import { BUSY, FAILURES } from '../claim/messages'

export const WITHDRAW_BUSY = { ...BUSY, planning: 'Reading the position…' }

export const WITHDRAW_FAILURES: typeof FAILURES = {
  ...FAILURES,
  'stale-plan': { title: 'The position changed', text: 'It changed while you were signing, perhaps by another withdrawal. Try again.', retry: true },
  'invalid-plan': { title: 'The listing was refused', text: 'The position on the chain does not match what was listed, so nothing was signed. Try again later.', retry: true },
  unknown: { title: 'Something went wrong', text: 'The withdrawal could not be completed. Nothing was confirmed on the chain.', retry: true },
}
