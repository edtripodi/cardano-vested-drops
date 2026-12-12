import type { Status } from '../../shared/api/schemas'
import { Icon, type IconName } from '../../shared/ui/Icon'

const BADGES: Record<Status, { label: string; icon: IconName; className: string }> = {
  open: { label: 'Open', icon: 'check', className: 'open' },
  closed: { label: 'Closed', icon: 'clock', className: 'closed' },
  swept: { label: 'Swept', icon: 'box', className: 'swept' },
  'out-of-sync': { label: 'Out of sync', icon: 'warn', className: 'oos' },
}

const FULLY_CLAIMED = { label: 'Fully claimed', icon: 'check', className: 'swept' } as const

/** A campaign still inside its deadline with nothing left to claim is not "open" to anyone. */
export function StatusBadge({ status, fullyClaimed = false }: { status: Status; fullyClaimed?: boolean }) {
  const badge = status === 'open' && fullyClaimed ? FULLY_CLAIMED : BADGES[status]
  return (
    <span className={`badge ${badge.className}`}>
      <Icon name={badge.icon} />
      {badge.label}
    </span>
  )
}
