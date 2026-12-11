import type { Status } from '../../shared/api/schemas'
import { Icon, type IconName } from '../../shared/ui/Icon'

const BADGES: Record<Status, { label: string; icon: IconName; className: string }> = {
  open: { label: 'Open', icon: 'check', className: 'open' },
  closed: { label: 'Closed', icon: 'clock', className: 'closed' },
  swept: { label: 'Swept', icon: 'box', className: 'swept' },
  'out-of-sync': { label: 'Out of sync', icon: 'warn', className: 'oos' },
}

export function StatusBadge({ status }: { status: Status }) {
  const badge = BADGES[status]
  return (
    <span className={`badge ${badge.className}`}>
      <Icon name={badge.icon} />
      {badge.label}
    </span>
  )
}
