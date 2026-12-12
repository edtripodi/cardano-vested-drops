import { useCallback, useMemo, useReducer, useRef } from 'react'
import { claimReducer, initialClaim, type Stage } from './claim-reducer'
import type { ClaimEngine, ClaimRequest } from './engine'
import { ClaimError, type ClaimFailure } from './errors'

const failureOf = (error: unknown): { reason: ClaimFailure; txHash?: string; code?: string } =>
  error instanceof ClaimError
    ? { reason: error.reason, ...(error.txHash ? { txHash: error.txHash } : {}), ...(error.code ? { code: error.code } : {}) }
    : { reason: 'unknown' }

/** One transaction to run: it reports its stages and resolves with the hash once the chain shows it. */
export type TransactionRun = (onStage: (stage: Stage) => void) => Promise<string>

/** Runs a transaction and keeps its state. A stale plan is retried once, and `run` is expected to plan afresh. */
export function useTransaction(run: TransactionRun | null) {
  const [state, dispatch] = useReducer(claimReducer, initialClaim)
  const running = useRef(false)

  const start = useCallback(async () => {
    if (running.current || run === null) return
    running.current = true
    dispatch({ type: 'start' })
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const txHash = await run((stage) => dispatch({ type: 'stage', stage }))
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
  }, [run])

  const reset = useCallback(() => dispatch({ type: 'reset' }), [])
  return { state, start, reset }
}

export function useClaim(engine: ClaimEngine, request: ClaimRequest | null) {
  const run = useMemo<TransactionRun | null>(() => (request === null ? null : (onStage) => engine.run(request, onStage)), [engine, request])
  return useTransaction(run)
}
