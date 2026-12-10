import { Link } from 'react-router'
import type { Summary } from '../../shared/api/schemas'
import { formatAssets, formatDateUtc, shorten } from '../../shared/format'
import { ProgressBar } from './ProgressBar'
import { StatusBadge } from './StatusBadge'
import { campaignTitle } from './title'

export function CampaignCard({ campaign }: { campaign: Summary }) {
  return (
    <Link className="card link" to={`/c/${campaign.policyId}`}>
      <span className="card-head">
        <h2>{campaignTitle(campaign.balance.assets)}</h2>
        <StatusBadge status={campaign.status} />
      </span>
      <p className="mono muted" title={campaign.policyId}>
        {shorten(campaign.policyId, 10, 6)}
      </p>
      <dl className="kv">
        {campaign.status !== 'swept' && (
          <div>
            <dt>Remaining</dt>
            <dd>{formatAssets(campaign.balance.assets)}</dd>
          </div>
        )}
        <div>
          <dt>Claim deadline</dt>
          <dd>{formatDateUtc(campaign.claimDeadlineMs)}</dd>
        </div>
      </dl>
      <ProgressBar claimed={campaign.leavesClaimed} total={campaign.leavesTotal} />
      <p className="muted small">
        {campaign.leavesClaimed} of {campaign.leavesTotal} claimed
      </p>
    </Link>
  )
}
