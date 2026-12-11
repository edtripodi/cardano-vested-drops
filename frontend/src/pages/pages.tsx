import { lazy, Suspense } from 'react'
import { Link, useParams } from 'react-router'
import { CampaignDetail } from '../features/campaigns/CampaignDetail'
import { CampaignList } from '../features/campaigns/CampaignList'
import { AllocationSection } from '../features/campaigns/AllocationSection'
import { useCampaign, useCampaigns } from '../features/campaigns/queries'
import { SponsorDialog } from '../features/sponsor/SponsorDialog'
import { takesNoRegistrations, useDeployment } from '../features/sponsor/queries'
import { ClaimRoute } from '../features/claim/ClaimRoute'
import { ApiError } from '../shared/api/client'
import { ErrorNotice, Loading } from '../shared/ui/Notice'
import { WalletPrompt } from '../features/positions/WalletPrompt'
import { paymentCredential } from '../shared/cardano/address'
import { useWallet } from '../features/wallet/WalletProvider'
import { WalletList } from '../features/wallet/WalletList'

export const POLICY_ID = /^[0-9a-f]{56}$/

export function NotFoundPage() {
  return (
    <>
      <h1>Page not found</h1>
      <p className="lead">There is nothing at this address.</p>
      <p>
        <Link to="/">Campaigns</Link>
      </p>
    </>
  )
}

function TryItLink() {
  const deployment = useDeployment()
  if (!deployment.data || takesNoRegistrations(deployment.error)) return null
  return (
    <Link className="btn" to="/sponsor/new">
      Try it with your wallet
    </Link>
  )
}

export function ListPage({ sponsor = false }: { sponsor?: boolean }) {
  return (
    <div className="stack">
      <div className="card-head">
        <div>
          <h1>Vested drops</h1>
          <p className="lead">
            Token campaigns that pay out over time. Check if you have an allocation, then claim it into a vesting position you control.
          </p>
        </div>
        <TryItLink />
      </div>
      <CampaignList />
      {sponsor && <SponsorDialog />}
    </div>
  )
}

function CampaignView({ policyId, claim }: { policyId: string; claim: boolean }) {
  const campaign = useCampaign(policyId)
  if (campaign.isPending) return <Loading label="Loading campaign…" lines={3} />
  if (campaign.isError) {
    if (campaign.error instanceof ApiError && campaign.error.code === 'CAMPAIGN_NOT_FOUND') {
      return (
        <div className="stack">
          <h1>Campaign not found</h1>
          <p className="lead">No campaign has this ID.</p>
          <p>
            <Link className="btn secondary" to="/">
              Back to campaigns
            </Link>
          </p>
        </div>
      )
    }
    return (
      <div className="stack">
        <ErrorNotice title="Could not load this campaign" error={campaign.error} onRetry={() => void campaign.refetch()} />
        <p>
          <Link to="/">Back to campaigns</Link>
        </p>
      </div>
    )
  }
  return (
    <div className="split">
      <CampaignDetail campaign={campaign.data} nowMs={Date.now()} aside={<AllocationSection campaign={campaign.data} />} />
      {claim && <ClaimRoute campaign={campaign.data} />}
    </div>
  )
}

export function DetailPage({ claim = false }: { claim?: boolean }) {
  const { policyId = '' } = useParams()
  if (!POLICY_ID.test(policyId)) return <NotFoundPage />
  return <CampaignView policyId={policyId} claim={claim} />
}

// Reading a position needs the off-chain package, and with it Mesh: a few megabytes the other screens do not need.
const PositionsList = lazy(() => import('../features/positions/PositionsList').then((m) => ({ default: m.PositionsList })))

export function MyPositionsPage() {
  const { wallet } = useWallet()
  const credential = wallet.status === 'connected' ? paymentCredential(wallet.address) : null
  const hash = credential?.startsWith('key:') ? credential.slice('key:'.length) : null
  return (
    <div className="stack">
      <h1>My positions</h1>
      {hash !== null ? (
        <Suspense fallback={<Loading label="Loading your positions" />}>
          <PositionsList hash={hash} />
        </Suspense>
      ) : (
        <WalletPrompt />
      )}
    </div>
  )
}

export function WalletsPage() {
  return (
    <div className="stack">
      <div>
        <h1>Wallets</h1>
        <p className="lead">The wallets found in this browser. This app only works on the Cardano preprod test network.</p>
      </div>
      <WalletList />
    </div>
  )
}
