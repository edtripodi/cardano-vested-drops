import type { Run, StepId } from './plan'

export type Phase = 'building' | 'awaiting-signature' | 'submitting' | 'confirming' | 'registering'

export type Report = {
  /** The step is now in this phase. */
  phase: (step: StepId, phase: Phase) => void
  /** A step finished: the run now holds what it produced, to keep. */
  run: (run: Run) => void
}

/**
 * Does the steps of a run that are not done, in order, and resolves with the finished run. Each step
 * is done once the chain shows its transaction (or the relayer took the campaign), so running a run
 * again continues where it stopped and never repeats a step. Rejects with a `ClaimError`. The real
 * one is `createMeshSponsorEngine`.
 */
export type SponsorEngine = {
  advance: (run: Run, report: Report) => Promise<Run>
}
