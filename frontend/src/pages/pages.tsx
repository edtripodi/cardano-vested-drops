import { Link, useParams } from 'react-router'
import { shorten } from '../shared/format'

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

export function ListPage() {
  return (
    <>
      <h1>Vested drops</h1>
      <p className="lead">
        Token campaigns that pay out over time. Check if you have an allocation, then claim it into a vesting position you control.
      </p>
    </>
  )
}

export function DetailPage() {
  const { policyId = '' } = useParams()
  if (!POLICY_ID.test(policyId)) return <NotFoundPage />
  return (
    <>
      <h1>Campaign</h1>
      <p className="mono muted" title={policyId}>
        {shorten(policyId, 10, 6)}
      </p>
    </>
  )
}
