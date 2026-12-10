import type { Summary } from '../../shared/api/schemas'
import { CampaignCard } from './CampaignCard'

export function CampaignList({ campaigns }: { campaigns: readonly Summary[] }) {
  if (campaigns.length === 0) {
    return (
      <div className="card stack-sm">
        <h2>No campaigns yet</h2>
        <p className="muted">The relayer is not serving any campaign. Once a sponsor registers one, it will show up here.</p>
      </div>
    )
  }
  return (
    <div className="grid two">
      {campaigns.map((c) => (
        <CampaignCard key={c.policyId} campaign={c} />
      ))}
    </div>
  )
}
