import { act } from '@testing-library/react'
import { vi } from 'vitest'
import type { Stage } from '../features/claim/claim-reducer'
import type { ClaimEngine } from '../features/claim/engine'
import type { SponsorEngine } from '../features/sponsor/engine'
import type { Run } from '../features/sponsor/plan'

/** A claim engine the test drives by hand: it reports stages and finishes when told to. */
export function controlledEngine() {
  let onStage: (stage: Stage) => void = () => {}
  let settle: { resolve: (hash: string) => void; reject: (error: unknown) => void } | null = null
  const start = (_request: unknown, report: (stage: Stage) => void) => {
    onStage = report
    return new Promise<string>((resolve, reject) => {
      settle = { resolve, reject }
    })
  }
  const engine: ClaimEngine = { run: vi.fn(start), withdraw: vi.fn(start) }
  return {
    engine,
    stage: (stage: Stage) => act(async () => onStage(stage)),
    succeed: (hash: string) => act(async () => settle!.resolve(hash)),
    fail: (error: unknown) => act(async () => settle!.reject(error)),
  }
}

/** An engine for tests that never claim. */
export const idleEngine: ClaimEngine = { run: vi.fn(() => new Promise<string>(() => {})), withdraw: vi.fn(() => new Promise<string>(() => {})) }

/** A sponsor engine for tests that never create a campaign. */
export const idleSponsor: SponsorEngine = { advance: vi.fn(() => new Promise<Run>(() => {})) }
