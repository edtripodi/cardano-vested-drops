import './polyfill'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './app/App'
import { createMeshClaimEngine } from './features/claim/mesh-engine'
import { createMeshSponsorEngine } from './features/sponsor/mesh-engine'
import { currentWallet } from './features/wallet/mesh-session'
import { meshAdapter } from './features/wallet/mesh-adapter'
import { createApi } from './shared/api/client'
import { loadConfig } from './shared/config/config'
import './styles.css'

const root = document.getElementById('root')!

try {
  // Validated at start-up so a bad setting stops here with a clear message, not deep in a request.
  const config = loadConfig(import.meta.env)
  const api = createApi({ baseUrl: config.relayerUrl })
  const claimEngine = createMeshClaimEngine({ api, chainUrl: `${config.relayerUrl}/chain`, wallet: currentWallet })
  const sponsorEngine = createMeshSponsorEngine({ api, chainUrl: `${config.relayerUrl}/chain`, wallet: currentWallet })
  createRoot(root).render(
    <StrictMode>
      <BrowserRouter>
        <App adapter={meshAdapter} api={api} claimEngine={claimEngine} sponsorEngine={sponsorEngine} />
      </BrowserRouter>
    </StrictMode>,
  )
} catch (error) {
  root.textContent = `Configuration error: ${error instanceof Error ? error.message : 'invalid settings'}`
}
