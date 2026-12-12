import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, Route, Routes, useLocation } from 'react-router'
import { ConnectRequestContext, DisconnectRequestContext } from '../features/wallet/connect-request'
import type { WalletAdapter } from '../features/wallet/adapter'
import { WalletProvider, useWallet } from '../features/wallet/WalletProvider'
import type { ClaimEngine } from '../features/claim/engine'
import { ClaimEngineProvider } from '../features/claim/ClaimEngineProvider'
import type { SponsorEngine } from '../features/sponsor/engine'
import { SponsorEngineProvider } from '../features/sponsor/SponsorEngineProvider'
import { ApiProvider } from '../shared/api/ApiProvider'
import type { Api } from '../shared/api/client'
import { createQueryClient } from '../shared/api/query-client'
import { walletLabel } from '../shared/format'
import { DetailPage, ListPage, MyPositionsPage, NotFoundPage, WalletsPage } from '../pages/pages'
import { AccountMenu } from './AccountMenu'
import { ConfirmDialog } from './ConfirmDialog'
import { useTheme } from './theme'

const REPO = 'https://github.com/edtripodi/cardano-vested-drops'

type Question = { kind: 'connect'; name: string } | { kind: 'disconnect' } | null

function Shell() {
  const { wallet, connect, disconnect } = useWallet()
  const [theme, toggleTheme] = useTheme()
  const [question, setQuestion] = useState<Question>(null)
  const { pathname } = useLocation()
  const campaignsCurrent = pathname === '/' || /^\/c\/([0-9a-f]{56})(\/claim)?$/.test(pathname)

  const copy = () => {
    if (wallet.status === 'connected') void navigator.clipboard?.writeText(wallet.address)
  }

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="header">
        <div className="header-in">
          <div className="top">
            <Link className="brand" to="/">
              <span className="logo" aria-hidden="true">VD</span>
              <span>Vested Drops</span>
            </Link>
            <span className="chip" title="This app only talks to the Cardano preprod test network">
              <span className="dot" aria-hidden="true" />
              Preprod<span className="wide">&nbsp;testnet</span>
            </span>
          </div>
          <AccountMenu
            wallet={wallet}
            theme={theme}
            campaignsCurrent={campaignsCurrent}
            positionsCurrent={pathname === '/me'}
            walletsCurrent={pathname === '/wallets'}
            onConnect={(name) => setQuestion({ kind: 'connect', name })}
            onDisconnect={() => setQuestion({ kind: 'disconnect' })}
            onCopy={copy}
            onToggleTheme={toggleTheme}
          />
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <ConnectRequestContext value={(name) => setQuestion({ kind: 'connect', name })}>
        <DisconnectRequestContext value={() => setQuestion({ kind: 'disconnect' })}>
        <Routes>
          <Route path="/" element={<ListPage />} />
          <Route path="/sponsor/new" element={<ListPage sponsor />} />
          <Route path="/me" element={<MyPositionsPage />} />
          <Route path="/wallets" element={<WalletsPage />} />
          <Route path="/c/:policyId" element={<DetailPage />} />
          <Route path="/c/:policyId/claim" element={<DetailPage claim />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </DisconnectRequestContext>
        </ConnectRequestContext>
      </main>
      <footer>
        <div className="foot-in">
          <p>Experimental software on the Cardano preprod test network. Libraries are unaudited preview releases. Nothing here is financial advice.</p>
          <nav aria-label="Footer">
            <a href={REPO} rel="noreferrer noopener" target="_blank">Source code</a>
            <a href={`${REPO}/blob/main/spec/vested-drops.md`} rel="noreferrer noopener" target="_blank">Protocol spec</a>
            <a href={`${REPO}/blob/main/spec/api.md`} rel="noreferrer noopener" target="_blank">API contract</a>
            <a href={`${REPO}#risks`} rel="noreferrer noopener" target="_blank">Risks</a>
          </nav>
        </div>
      </footer>
      {question?.kind === 'connect' && (
        <ConfirmDialog
          title={`Connect ${walletLabel(question.name)}?`}
          confirmLabel={`Connect ${walletLabel(question.name)}`}
          onCancel={() => setQuestion(null)}
          onConfirm={() => {
            setQuestion(null)
            connect(question.name)
          }}
        >
          <p className="muted">The app will read your address and balance on preprod. It never sees your keys, and your wallet asks you to sign only when you claim.</p>
          <p className="muted">Use a preprod account only.</p>
        </ConfirmDialog>
      )}
      {question?.kind === 'disconnect' && (
        <ConfirmDialog
          title="Disconnect wallet?"
          confirmLabel="Disconnect"
          onCancel={() => setQuestion(null)}
          onConfirm={() => {
            setQuestion(null)
            disconnect()
          }}
        >
          <p className="muted">The app forgets this session. Your funds and any vesting positions are not affected.</p>
        </ConfirmDialog>
      )}
    </>
  )
}

/** The whole app below a router; the wallet adapter and the API are injected so tests (and the E2E) can supply their own. */
export function App({ adapter, api, claimEngine, sponsorEngine, queryClient }: { adapter: WalletAdapter; api: Api; claimEngine: ClaimEngine; sponsorEngine: SponsorEngine; queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? createQueryClient())
  return (
    <QueryClientProvider client={client}>
      <ApiProvider api={api}>
        <ClaimEngineProvider engine={claimEngine}>
          <SponsorEngineProvider engine={sponsorEngine}>
            <WalletProvider adapter={adapter}>
              <Shell />
            </WalletProvider>
          </SponsorEngineProvider>
        </ClaimEngineProvider>
      </ApiProvider>
    </QueryClientProvider>
  )
}
