import { createContext, useContext, type ReactNode } from 'react'
import type { SponsorEngine } from './engine'

const SponsorEngineContext = createContext<SponsorEngine | null>(null)

export function SponsorEngineProvider({ engine, children }: { engine: SponsorEngine; children: ReactNode }) {
  return <SponsorEngineContext value={engine}>{children}</SponsorEngineContext>
}

export function useSponsorEngine(): SponsorEngine {
  const engine = useContext(SponsorEngineContext)
  if (!engine) throw new Error('useSponsorEngine must be used inside <SponsorEngineProvider>')
  return engine
}
