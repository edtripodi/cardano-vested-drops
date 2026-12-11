import { useCallback, useReducer, useRef, useState } from 'react'
import { ClaimError, type ClaimFailure } from '../claim/errors'
import type { SponsorEngine } from './engine'
import { nextStep, type Run } from './plan'
import { saveRun } from './run-store'
import { initialSponsor, sponsorReducer } from './sponsor-reducer'

const failureOf = (error: unknown): { reason: ClaimFailure; txHash?: string; code?: string } =>
  error instanceof ClaimError
    ? { reason: error.reason, ...(error.txHash ? { txHash: error.txHash } : {}), ...(error.code ? { code: error.code } : {}) }
    : { reason: 'unknown' }

/** Runs the steps of a run through the engine and keeps its state and what each step produced. */
export function useSponsor(engine: SponsorEngine) {
  const [state, dispatch] = useReducer(sponsorReducer, initialSponsor)
  const [run, setRun] = useState<Run | null>(null)
  const running = useRef(false)

  const begin = useCallback(
    async (start: Run) => {
      const first = nextStep(start)
      if (running.current || first === null) return
      running.current = true
      setRun(start)
      saveRun(start)
      dispatch({ type: 'start', step: first })
      try {
        await engine.advance(start, {
          phase: (step, phase) => dispatch({ type: 'phase', step, phase }),
          run: (updated) => {
            setRun(updated)
            saveRun(updated)
          },
        })
        dispatch({ type: 'done' })
      } catch (error) {
        dispatch({ type: 'failed', ...failureOf(error) })
      } finally {
        running.current = false
      }
    },
    [engine],
  )

  const reset = useCallback(() => {
    dispatch({ type: 'reset' })
    setRun(null)
  }, [])

  return { state, run, begin, reset }
}
