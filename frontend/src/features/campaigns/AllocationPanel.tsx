import { Link } from 'react-router'
import { formatAssets, shorten, walletLabel, type AssetAmount } from '../../shared/format'
import { Notice } from '../../shared/ui/Notice'

export type AllocationView =
  | { kind: 'no-wallet' }
  | { kind: 'connect'; wallets: string[]; onConnect: (name: string) => void }
  | { kind: 'connecting'; name: string }
  | { kind: 'wrong-network' }
  | { kind: 'closed' }
  | { kind: 'out-of-sync' }
  | { kind: 'bad-address' }
  | { kind: 'loading' }
  | { kind: 'error'; unavailable: boolean; onRetry: () => void }
  | { kind: 'none'; address: string }
  | { kind: 'claimed' }
  | { kind: 'claimable'; address: string; credential: string; bundle: AssetAmount[]; vesting: string; claimPath: string }

export function AllocationBody({ view }: { view: AllocationView }) {
  switch (view.kind) {
    case 'no-wallet':
      return (
        <>
          <p className="muted">No Cardano wallet was found in this browser. Install a CIP-30 wallet such as Lace or Eternl, then reload.</p>
          <Link className="btn secondary block" to="/wallets">
            Get a wallet
          </Link>
        </>
      )
    case 'connect':
      return (
        <>
          <p className="muted">Connect a wallet to see whether you are part of this campaign.</p>
          <div className="stack-sm">
            {view.wallets.map((name) => (
              <button key={name} type="button" className="btn secondary block" onClick={() => view.onConnect(name)}>
                Connect {walletLabel(name)}
              </button>
            ))}
          </div>
        </>
      )
    case 'connecting':
      return (
        <Notice tone="info" title={`Connecting ${walletLabel(view.name)}…`} live="status">
          <p>Approve the request in your wallet.</p>
        </Notice>
      )
    case 'wrong-network':
      return (
        <Notice tone="bad" title="Wrong network" live="status">
          <p>Your wallet is on a different network. Switch it to a preprod account (testnet) and reconnect.</p>
        </Notice>
      )
    case 'closed':
      return (
        <Notice tone="info" title="Claims are closed" live="status">
          <p>The deadline passed. Unclaimed funds return to the sponsor.</p>
        </Notice>
      )
    case 'out-of-sync':
      return <p className="muted">Allocations cannot be checked until the relayer catches up with the chain.</p>
    case 'bad-address':
      return (
        <Notice tone="bad" title="Unsupported address" live="status">
          <p>The app cannot read this address as a preprod address. Switch your wallet to a preprod account and reconnect.</p>
        </Notice>
      )
    case 'loading':
      return (
        <div role="status" aria-live="polite">
          <span className="sr">Checking your allocation…</span>
          <div className="skeleton" aria-hidden="true" />
        </div>
      )
    case 'error':
      return (
        <Notice tone="bad" title={view.unavailable ? 'Temporarily unavailable' : 'Could not check your allocation'} live="alert">
          <p>{view.unavailable ? 'The relayer is catching up with the chain. Try again in a moment.' : 'The server did not answer. Try again in a moment.'}</p>
          <p className="notice-actions">
            <button type="button" className="btn secondary" onClick={view.onRetry}>
              Try again
            </button>
          </p>
        </Notice>
      )
    case 'none':
      return (
        <>
          <p className="muted">This wallet is not part of this campaign.</p>
          <p className="mono muted" title={view.address}>{shorten(view.address, 14, 8)}</p>
        </>
      )
    case 'claimed':
      return (
        <Notice tone="ok" title="Already claimed" live="status">
          <p>Your vesting position was created. Nothing else to do here.</p>
          <p>
            <Link to="/me">See my positions</Link>
          </p>
        </Notice>
      )
    case 'claimable':
      return (
        <>
          <p className="mono muted" title={view.address}>{shorten(view.address, 14, 8)}</p>
          <p className="amount">{formatAssets(view.bundle)}</p>
          <p className="muted">Linear over {view.vesting}, starts within 10 min of your claim.</p>
          <Link className="btn block" to={view.claimPath}>
            Review claim
          </Link>
        </>
      )
  }
}

export function AllocationPanel({ view }: { view: AllocationView }) {
  return (
    <aside className="card stack-sm" aria-labelledby="h-allocation" aria-label="Your allocation">
      <h2 id="h-allocation">Your allocation</h2>
      <AllocationBody view={view} />
    </aside>
  )
}
