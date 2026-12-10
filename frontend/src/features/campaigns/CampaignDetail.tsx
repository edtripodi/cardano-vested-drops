import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Campaign } from '../../shared/api/schemas'
import { formatAda, formatAssets, formatDateUtc, formatDuration, formatRelative, shorten } from '../../shared/format'
import { CopyValue } from '../../shared/ui/CopyValue'
import { Notice } from '../../shared/ui/Notice'
import { ProgressBar } from './ProgressBar'
import { StatusBadge } from './StatusBadge'
import { campaignTitle } from './title'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** The campaign page without the allocation panel, which the page puts beside it. */
export function CampaignDetail({ campaign, nowMs }: { campaign: Campaign; nowMs: number }) {
  const { datum } = campaign
  const assets = datum?.allocated ?? campaign.balance.assets
  return (
    <div className="stack">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/">Campaigns</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page" className="mono" title={campaign.policyId}>
          {shorten(campaign.policyId, 10, 6)}
        </span>
      </nav>
      <div className="card-head">
        <h1>{campaignTitle(assets)}</h1>
        <StatusBadge status={campaign.status} />
      </div>
      {campaign.status === 'out-of-sync' && (
        <Notice tone="bad" title="Temporarily unavailable" live="status">
          <p>The relayer could not match its records with the chain, so it will not serve proofs for this campaign. Try again in a few minutes.</p>
        </Notice>
      )}
      <section className="card stack-sm" aria-labelledby="h-progress">
        <h2 id="h-progress">Progress</h2>
        <ProgressBar claimed={campaign.leavesClaimed} total={campaign.leavesTotal} />
        <p className="muted">
          {campaign.leavesClaimed} of {campaign.leavesTotal} allocations claimed
        </p>
      </section>
      <section className="card stack-sm" aria-labelledby="h-details">
        <h2 id="h-details">Details</h2>
        <dl className="kv">
          <Row label="Campaign ID">
            <CopyValue value={campaign.policyId} what="campaign ID" />
          </Row>
          {datum && <Row label="Total distributed">{formatAssets(datum.allocated)}</Row>}
          {datum && (
            <Row label="Sponsor key">
              <CopyValue value={datum.authority.slice(datum.authority.indexOf(':') + 1)} what="sponsor key" />
            </Row>
          )}
          <Row label="Claim deadline">
            {formatDateUtc(campaign.claimDeadlineMs)} <span className="muted">({formatRelative(campaign.claimDeadlineMs, nowMs)})</span>
          </Row>
          {datum && <Row label="Vesting">Linear, {formatDuration(datum.durationMs)} from claim</Row>}
          {datum && <Row label="Grace after vesting">{formatDuration(datum.graceMs)}</Row>}
          <Row label="Claim fee">{formatAda(campaign.settings.claimFee)}</Row>
          <Row label="Network">Cardano preprod</Row>
        </dl>
      </section>
    </div>
  )
}
