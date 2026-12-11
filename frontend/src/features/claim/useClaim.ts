import { useCallback, useReducer, useRef } from 'react'
import { claimReducer, initialClaim } from './claim-reducer'
import type { ClaimEngine, ClaimRequest } from './engine'
import { ClaimError, type ClaimFailure } from './errors'

const failureOf = (error: unknown): { reason: ClaimFailure; txHash?: string; code?: string } =>
  error instanceof ClaimError
    ? { reason: error.reason, ...(error.txHash ? { txHash: error.txHash } : {}), ...(error.code ? { code: error.code } : {}) }
    : { reason: 'unknown' }

/** Runs a claim through the engine and keeps its state. A stale plan is retried once with a fresh one. */
export function useClaim(engine: ClaimEngine, request: ClaimRequest | null) {
  const [state, dispatch] = useReducer(claimReducer, initialClaim)
  const running = useRef(false)

  const start = useCallback(async () => {
    if (running.current || request === null) return
    running.current = true
    dispatch({ type: 'start' })
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const txHash = await engine.run(request, (stage) => dispatch({ type: 'stage', stage }))
          dispatch({ type: 'confirmed', txHash })
          return
        } catch (error) {
          const failure = failureOf(error)
          if (failure.reason === 'stale-plan' && attempt === 1) {
            dispatch({ type: 'retry' })
            continue
          }
          dispatch({ type: 'failed', ...failure })
          return
        }
      }
    } finally {
      running.current = false
    }
  }, [engine, request])

  const reset = useCallback(() => dispatch({ type: 'reset' }), [])
  return { state, start, reset }
}
