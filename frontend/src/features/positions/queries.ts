import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useApi } from '../../shared/api/ApiProvider'

/** One page of a wallet's vesting positions; `hash` null means there is no wallet to ask for. The previous page stays while the next loads. */
export function usePositions(hash: string | null, limit: number, offset: number) {
  const api = useApi()
  return useQuery({
    queryKey: ['positions', hash, limit, offset],
    queryFn: () => api.positions(hash!, { limit, offset }),
    enabled: hash !== null,
    placeholderData: keepPreviousData,
  })
}
