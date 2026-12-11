import { useEffect, useState } from 'react'
import { ErrorNotice, Loading } from '../../shared/ui/Notice'
import { useDebounced } from '../../shared/useDebounced'
import { useWide } from '../../shared/useWide'
import { CampaignCard } from './CampaignCard'
import { useCampaigns } from './queries'

/** A page holds what fits in a viewport without scrolling: four rows wide, four compact rows narrow. */
export const PER_PAGE = { wide: 4, narrow: 4 }
export const SEARCH_DELAY_MS = 300

/** What the relayer accepts as search text: printable ASCII, up to 64 characters. */
const searchText = (typed: string) => typed.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 64)

/** The campaigns the relayer lists: a search box, one page of them and the way to the others. The relayer pages and searches. */
export function CampaignList() {
  const limit = useWide() ? PER_PAGE.wide : PER_PAGE.narrow
  const [typed, setTyped] = useState('')
  const q = useDebounced(searchText(typed), SEARCH_DELAY_MS)
  const [page, setPage] = useState(0)
  const campaigns = useCampaigns({ limit, offset: page * limit, q })

  useEffect(() => setPage(0), [q, limit])
  const total = campaigns.data?.totalCampaigns ?? 0
  const pages = Math.max(1, Math.ceil(total / limit))
  useEffect(() => {
    if (campaigns.data && page > pages - 1) setPage(pages - 1)
  }, [campaigns.data, page, pages])

  const shown = campaigns.data?.campaigns ?? []
  const from = page * limit
  return (
    <div className="stack">
      <div className="search">
        <input
          type="search"
          aria-label="Search campaigns"
          placeholder="Search by name or campaign ID"
          maxLength={64}
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </div>
      {campaigns.isPending && <Loading label="Loading campaigns…" lines={2} />}
      {campaigns.isError && <ErrorNotice title="Could not load campaigns" error={campaigns.error} onRetry={() => void campaigns.refetch()} />}
      {campaigns.data && total === 0 && (
        <div className="card stack-sm">
          {q === '' ? (
            <>
              <h2>No campaigns yet</h2>
              <p className="muted">The relayer is not serving any campaign. Once a sponsor registers one, it will show up here.</p>
            </>
          ) : (
            <>
              <h2>No campaign matches</h2>
              <p className="muted">Nothing listed has “{q}” in its name or campaign ID. A campaign you created yourself is not listed: open it from your list or by its ID.</p>
            </>
          )}
        </div>
      )}
      {shown.length > 0 && (
        <div className="list" aria-busy={campaigns.isPlaceholderData}>
          {shown.map((c) => (
            <CampaignCard key={c.policyId} campaign={c} />
          ))}
        </div>
      )}
      {pages > 1 && (
        <nav className="pager" aria-label="Campaign pages">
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
