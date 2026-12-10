import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef } from 'react'
import { useNavigate } from 'react-router'
import type { Campaign } from '../../shared/api/schemas'
import type { AllocationView } from '../campaigns/AllocationPanel'
import { useAllocationView } from '../campaigns/useAllocationView'
import { ClaimDialog } from './ClaimDialog'
import { useClaimEngine } from './ClaimEngineProvider'
import { useClaim } from './useClaim'

type Claimable = Extract<AllocationView, { kind: 'claimable' }>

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
    if (sent) {
      void queryClient.invalidateQueries({ queryKey: ['allocation', campaign.policyId] })
      void queryClient.invalidateQueries({ queryKey: ['campaign', campaign.policyId] })
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] })
    }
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
