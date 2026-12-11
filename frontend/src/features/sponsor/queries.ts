import { useQuery } from '@tanstack/react-query'
import { useApi } from '../../shared/api/ApiProvider'
import { ApiError } from '../../shared/api/client'

/** What a sponsor needs from the relayer. `NOT_FOUND` (a 4xx, so not retried) means this relayer takes no test campaigns. */
export function useDeployment() {
  const api = useApi()
  return useQuery({ queryKey: ['deployment'], queryFn: () => api.deployment() })
}

export const takesNoRegistrations = (error: unknown): boolean => error instanceof ApiError && error.code === 'NOT_FOUND'
