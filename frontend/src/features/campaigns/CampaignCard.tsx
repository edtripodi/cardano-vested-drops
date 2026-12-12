import { Link } from 'react-router'
import type { Summary } from '../../shared/api/schemas'
import { formatAssets, formatDateUtc, shorten } from '../../shared/format'
import { ProgressBar } from './ProgressBar'
import { StatusBadge } from './StatusBadge'
import { usePrefetchCampaign } from './queries'
import { campaignTitle } from './title'

export function CampaignCard({ campaign }: { campaign: Summary }) {
  const prefetch = usePrefetchCampaign()
  const ahead = () => prefetch(campaign.policyId)
  return (
    <Link className="card link row" to={`/c/${campaign.policyId}`} onPointerEnter={ahead} onFocus={ahead} onTouchStart={ahead}>
      <span className="row-id">
        <span className="card-head">
          <h2>{campaignTitle(campaign.balance.assets)}</h2>
          <StatusBadge status={campaign.status} fullyClaimed={campaign.leavesClaimed >= campaign.leavesTotal} />
        </span>
        <p className="mono muted sr-narrow" title={campaign.policyId}>
          {shorten(campaign.policyId, 10, 6)}
        </p>
      </span>
      <dl className="kv hide-narrow">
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
      <span className="row-progress">
        <ProgressBar claimed={campaign.leavesClaimed} total={campaign.leavesTotal} />
        <p className="muted small hide-narrow">
          {campaign.leavesClaimed} of {campaign.leavesTotal} claimed
        </p>
      </span>
    </Link>
  )
}
