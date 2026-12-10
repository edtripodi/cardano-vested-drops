import { createContext, useContext, type ReactNode } from 'react'
import type { ClaimEngine } from './engine'

const ClaimEngineContext = createContext<ClaimEngine | null>(null)

export function ClaimEngineProvider({ engine, children }: { engine: ClaimEngine; children: ReactNode }) {
  return <ClaimEngineContext value={engine}>{children}</ClaimEngineContext>
}

export function useClaimEngine(): ClaimEngine {
  const engine = useContext(ClaimEngineContext)
  if (!engine) throw new Error('useClaimEngine must be used inside <ClaimEngineProvider>')
  return engine
}
