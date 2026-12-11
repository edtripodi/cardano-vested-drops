import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMemo, useRef } from 'react'
import { useNavigate } from 'react-router'
import type { Campaign } from '../../shared/api/schemas'
import type { AllocationView } from '../campaigns/AllocationPanel'
import { useAllocationView } from '../campaigns/useAllocationView'
import { ClaimDialog } from './ClaimDialog'
import { useClaimEngine } from './ClaimEngineProvider'
import { useClaim } from './useClaim'

type Claimable = Extract<AllocationView, { kind: 'claimable' }>

const REFRESH_EVERY_MS = 2000
const REFRESH_FOR_MS = 30_000

/** The chain has the claim, but the relayer reads it from an indexer that may be a few seconds behind: ask again until it agrees. */
async function refreshUntilClaimed(queryClient: QueryClient, policyId: string): Promise<void> {
  const claimed = () =>
    queryClient.getQueriesData<{ claimed: boolean }>({ queryKey: ['allocation', policyId] }).some(([, data]) => data?.claimed === true)
  const until = Date.now() + REFRESH_FOR_MS
  for (;;) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['allocation', policyId] }),
      queryClient.invalidateQueries({ queryKey: ['campaign', policyId] }),
      queryClient.invalidateQueries({ queryKey: ['campaigns'] }),
    ])
    if (claimed() || Date.now() >= until) return
    await new Promise((resolve) => setTimeout(resolve, REFRESH_EVERY_MS))
  }
}

// The wallet itself changed: whatever was claimable no longer is.
const WALLET_LEVEL = new Set<AllocationView['kind']>(['no-wallet', 'connect', 'connecting', 'wrong-network'])

/** The claim dialog over the campaign page (route `/c/:policyId/claim`). */
export function ClaimRoute({ campaign }: { campaign: Campaign }) {
  const view = useAllocationView(campaign)
  const engine = useClaimEngine()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // Once the claim lands, the allocation reads as claimed: the dialog must keep what it was showing.
  const held = useRef<Claimable | null>(null)
  if (view.kind === 'claimable') held.current = view
  else if (WALLET_LEVEL.has(view.kind)) held.current = null
  const claimable = held.current

  const request = useMemo(
    () => (claimable ? { policyId: campaign.policyId, beneficiary: claimable.credential, bundle: claimable.bundle } : null),
    [campaign.policyId, claimable],
  )
  const { state, start } = useClaim(engine, request)
  const sent = state.status === 'confirmed' || (state.status === 'failed' && state.txHash !== undefined)

  const close = () => {
    if (sent) void refreshUntilClaimed(queryClient, campaign.policyId)
    navigate(`/c/${campaign.policyId}`)
  }

  return (
    <ClaimDialog
      campaign={campaign}
      view={view}
      claim={claimable ? { bundle: claimable.bundle, vesting: claimable.vesting, state, onStart: () => void start() } : undefined}
      onClose={close}
    />
  )
}
