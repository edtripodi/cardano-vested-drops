import type { Campaign } from '../../shared/api/schemas'
import { ApiError } from '../../shared/api/client'
import { paymentCredential } from '../../shared/cardano/address'
import { formatDuration } from '../../shared/format'
import { useConnectRequest } from '../wallet/connect-request'
import { useWallet } from '../wallet/WalletProvider'
import { AllocationPanel, type AllocationView } from './AllocationPanel'
import { useAllocation } from './queries'

/** Decides what the allocation panel shows from the wallet, the campaign and the relayer's answer. */
export function AllocationSection({ campaign }: { campaign: Campaign }) {
  const { wallet } = useWallet()
  const requestConnect = useConnectRequest()
  const connected = wallet.status === 'connected'
  const open = campaign.status === 'open'
  const credential = connected ? paymentCredential(wallet.address) : null
  const query = useAllocation(campaign.policyId, credential, open)

  let view: AllocationView
  if (wallet.status === 'unavailable') view = { kind: 'no-wallet' }
  else if (wallet.status === 'disconnected') view = { kind: 'connect', wallets: wallet.available, onConnect: requestConnect }
  else if (wallet.status === 'connecting') view = { kind: 'connecting', name: wallet.name }
  else if (wallet.status === 'wrong-network') view = { kind: 'wrong-network' }
  else if (campaign.status === 'out-of-sync') view = { kind: 'out-of-sync' }
  else if (!open) view = { kind: 'closed' }
  else if (credential === null) view = { kind: 'bad-address' }
  else if (query.isError) {
    const error = query.error
    if (error instanceof ApiError && error.code === 'ALLOCATION_NOT_FOUND') view = { kind: 'none', address: wallet.address }
    else view = { kind: 'error', unavailable: error instanceof ApiError && error.code === 'TREE_OUT_OF_SYNC', onRetry: () => void query.refetch() }
  } else if (!query.data) view = { kind: 'loading' }
  else if (query.data.claimed) view = { kind: 'claimed' }
  else {
    view = {
      kind: 'claimable',
      address: wallet.address,
      bundle: query.data.bundle,
      vesting: campaign.datum ? formatDuration(campaign.datum.durationMs) : '—',
      claimPath: `/c/${campaign.policyId}/claim`,
    }
  }
  return <AllocationPanel view={view} />
}
