import { useQuery } from '@tanstack/react-query'
import { useApi } from '../../shared/api/ApiProvider'

export function useCampaigns() {
  const api = useApi()
  return useQuery({ queryKey: ['campaigns'], queryFn: () => api.campaigns() })
}

export function useCampaign(policyId: string) {
  const api = useApi()
  return useQuery({ queryKey: ['campaign', policyId], queryFn: () => api.campaign(policyId) })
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
