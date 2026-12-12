import { useEffect, useState } from 'react'
import { useWide } from '../../shared/useWide'
import { formatDateUtc } from '../../shared/format'
import { ErrorNotice, Loading, Notice } from '../../shared/ui/Notice'
import { PositionRow } from './PositionRow'
import { usePositions } from './queries'
import { positionView } from './view'

/** A page holds what fits in a viewport without scrolling: four rows wide, three narrow (420 × 729). */
export const PER_PAGE = { wide: 4, narrow: 3 }

export function PositionsList({ hash }: { hash: string }) {
  const limit = useWide() ? PER_PAGE.wide : PER_PAGE.narrow
  const [page, setPage] = useState(0)
  const positions = usePositions(hash, limit, page * limit)
  useEffect(() => setPage(0), [limit])
  const total = positions.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / limit))
  useEffect(() => {
    if (positions.data && page > pages - 1) setPage(pages - 1)
  }, [positions.data, page, pages])

  const shown = positions.data?.positions ?? []
  const from = page * limit
  const nowMs = Date.now()
  return (
    <div className="stack-sm">
      {positions.isPending && <Loading label="Loading positions…" lines={2} />}
      {positions.isError && <ErrorNotice title="Could not load your positions" error={positions.error} onRetry={() => void positions.refetch()} />}
      {positions.data?.truncated && (
        <Notice tone="warn" title="This list may not show every position">
          <p>The relayer reads only the first 1,000 outputs at the vesting address, so a position beyond them would not appear here.</p>
        </Notice>
      )}
      {positions.data && total === 0 && !positions.data.truncated && (
        <div className="card stack-sm">
          <h2>No vesting positions</h2>
          <p className="muted">Nothing is vesting for this wallet. Claim an allocation from a campaign and its position will show up here.</p>
        </div>
      )}
      {shown.length > 0 && (
        <>
          <p className="muted small" title="A minute before now, so a clock a little behind still works">
            Withdrawable as of {formatAt(shown[0]!, nowMs)}
          </p>
          <ul className="list positions" aria-busy={positions.isPlaceholderData}>
            {shown.map((p) => (
              <PositionRow key={`${p.utxo.txHash}#${p.utxo.outputIndex}`} position={p} nowMs={nowMs} />
            ))}
          </ul>
        </>
      )}
      {pages > 1 && (
        <nav className="pager" aria-label="Position pages">
          <button type="button" className="btn secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="muted small" aria-live="polite">
            {from + 1}–{from + shown.length} of {total}
          </span>
          <button type="button" className="btn secondary" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </nav>
      )}
    </div>
  )
}

function formatAt(position: Parameters<typeof positionView>[0], nowMs: number) {
  return formatDateUtc(positionView(position, nowMs).atMs)
}
