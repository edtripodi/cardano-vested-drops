import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ListQuery } from '../../shared/api/client'
import { useApi } from '../../shared/api/ApiProvider'

/** A page of the list. The previous page stays on screen while the next one loads. */
export function useCampaigns(query: ListQuery) {
  const api = useApi()
  return useQuery({
    queryKey: ['campaigns', query.limit, query.offset, query.q ?? ''],
    queryFn: () => api.campaigns(query),
    placeholderData: keepPreviousData,
  })
}

/** What the campaign page shows is the same for a while: coming back to it does not ask again. */
const CAMPAIGN_FRESH_MS = 30_000

const campaignQuery = (api: ReturnType<typeof useApi>, policyId: string) => ({
  queryKey: ['campaign', policyId] as const,
  queryFn: () => api.campaign(policyId),
  staleTime: CAMPAIGN_FRESH_MS,
})

export function useCampaign(policyId: string) {
  const api = useApi()
  return useQuery(campaignQuery(api, policyId))
}

/** Asks for a campaign before the user opens it (on hover, focus or touch of its link, or when it is created). */
export function usePrefetchCampaign() {
  const api = useApi()
  const queryClient = useQueryClient()
  return (policyId: string) => void queryClient.prefetchQuery(campaignQuery(api, policyId))
}

/** The allocation of one beneficiary; `credential` null or `enabled` false means: do not ask. */
export function useAllocation(policyId: string, credential: string | null, enabled: boolean) {
  const api = useApi()
  return useQuery({
    queryKey: ['allocation', policyId, credential],
    queryFn: () => api.allocation(policyId, credential!),
    enabled: enabled && credential !== null,
  })
}
