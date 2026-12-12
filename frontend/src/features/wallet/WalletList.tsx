import { useState } from 'react'
import { walletLabel } from '../../shared/format'
import { CopyValue } from '../../shared/ui/CopyValue'
import { Icon } from '../../shared/ui/Icon'
import { walletColor } from './brand'
import { useConnectRequest, useDisconnectRequest } from './connect-request'
import { useWallet } from './WalletProvider'

function Status({ name }: { name: string }) {
  const { wallet } = useWallet()
  if (!('name' in wallet) || wallet.name !== name) return <p className="muted">Available</p>
  switch (wallet.status) {
    case 'connected':
      return (
        <>
          <p className="muted">Connected · preprod</p>
          <CopyValue value={wallet.address} what={`${walletLabel(name)} address`} head={12} tail={6} />
        </>
      )
    case 'connecting':
      return (
        <p className="muted" role="status">
          Approve the request in your wallet.
        </p>
      )
    case 'wrong-network':
      return (
        <p className="muted" role="status">
          Wrong network: switch the wallet to a preprod account, then reconnect.
        </p>
      )
    default:
      return <p className="muted">Available</p>
  }
}

const INSTALL = [
  { key: 'lace', name: 'Lace', href: 'https://www.lace.io/' },
  { key: 'eternl', name: 'Eternl', href: 'https://eternl.io/' },
]

/** Open on a wide screen, or when no wallet was found; folded on a narrow one so the page fits without scrolling. */
function startsOpen(): boolean {
  return typeof matchMedia !== 'function' || matchMedia('(min-width: 48em)').matches
}

/** Wallets come from browser extensions, so a new one is installed outside the app and picked up on reload. */
function NewWallet({ available }: { available: string[] }) {
  const [wide] = useState(startsOpen)
  return (
    <details className="card fold" open={wide || available.length === 0} aria-labelledby="new-wallet">
      <summary>
        <h2 id="new-wallet">Connect a new wallet</h2>
      </summary>
      <div className="stack-sm">
        <p className="muted">Install a CIP-30 wallet extension, create a preprod (testnet) account, then reload this page. The wallet appears in the list above, ready to connect.</p>
        <div className="wallet-actions">
          {INSTALL.filter((w) => !available.includes(w.key)).map((w) => (
            <a key={w.name} className="btn secondary" href={w.href} target="_blank" rel="noreferrer noopener">
              Get {w.name}
            </a>
          ))}
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload to detect
          </button>
        </div>
      </div>
    </details>
  )
}

/** Every CIP-30 wallet found in this browser, with its session state and the one action that applies. */
export function WalletList() {
  const { wallet } = useWallet()
  const requestConnect = useConnectRequest()
  const requestDisconnect = useDisconnectRequest()
  if (wallet.status === 'unavailable') {
    return (
      <div className="stack">
        <p className="muted card">No Cardano wallet was found in this browser.</p>
        <NewWallet available={wallet.available} />
      </div>
    )
  }
  const active = wallet.status === 'disconnected' ? null : wallet.name
  return (
    <div className="stack">
      <ul className="wallets" aria-label="Wallets">
        {wallet.available.map((name) => {
          const label = walletLabel(name)
          const mine = active === name
          return (
            <li key={name} className="card wallet-row">
              <span className="face large" style={walletColor(name) ? { background: walletColor(name) } : undefined} aria-hidden="true">
                {label.charAt(0)}
              </span>
              <div className="wallet-info">
                <h2>{label}</h2>
                <Status name={name} />
              </div>
              {mine ? (
                <button type="button" className="btn secondary" onClick={requestDisconnect} disabled={wallet.status === 'connecting'}>
                  <Icon name="unplug" />
                  Disconnect
                </button>
              ) : (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => requestConnect(name)}
                  disabled={active !== null}
                  title={active !== null ? 'Disconnect the current wallet first' : undefined}
                >
                  Connect
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <NewWallet available={wallet.available} />
    </div>
  )
}
