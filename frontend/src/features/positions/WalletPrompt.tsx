import { walletLabel } from '../../shared/format'
import { Notice } from '../../shared/ui/Notice'
import { useConnectRequest } from '../wallet/connect-request'
import { useWallet } from '../wallet/WalletProvider'

/** What `/me` shows when there is no wallet to ask positions for, with the way to get one. */
export function WalletPrompt() {
  const { wallet } = useWallet()
  const requestConnect = useConnectRequest()
  switch (wallet.status) {
    case 'unavailable':
      return <p className="muted card">No Cardano wallet was found in this browser. Install a CIP-30 wallet such as Lace or Eternl, create a preprod account and reload.</p>
    case 'connecting':
      return (
        <Notice tone="info" title={`Connecting ${walletLabel(wallet.name)}…`} live="status">
          <p>Approve the request in your wallet.</p>
        </Notice>
      )
    case 'wrong-network':
      return (
        <Notice tone="bad" title="Wrong network" live="status">
          <p>Your wallet is on a different network. Switch it to a preprod account (testnet) and reconnect.</p>
        </Notice>
      )
    case 'connected':
      return (
        <Notice tone="bad" title="This address cannot hold positions" live="status">
          <p>Vesting positions belong to a payment key, and this address has none. Switch to a preprod account with a key address and reconnect.</p>
        </Notice>
      )
    case 'disconnected':
      return (
        <div className="card stack-sm">
          <h2>Connect your wallet</h2>
          <p className="muted">Connect a preprod wallet to see its vesting positions.</p>
          <div className="stack-sm">
            {wallet.available.map((name) => (
              <button key={name} type="button" className="btn secondary block" onClick={() => requestConnect(name)}>
                Connect {walletLabel(name)}
              </button>
            ))}
          </div>
        </div>
      )
  }
}
