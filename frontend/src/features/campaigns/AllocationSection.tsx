import type { Campaign } from '../../shared/api/schemas'
import { AllocationPanel } from './AllocationPanel'
import { useAllocationView } from './useAllocationView'

export function AllocationSection({ campaign }: { campaign: Campaign }) {
  return <AllocationPanel view={useAllocationView(campaign)} />
}
