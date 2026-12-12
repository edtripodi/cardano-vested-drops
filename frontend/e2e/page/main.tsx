// The app as the E2E runs it: the same App, wallet adapter and claim engine as
// src/main.tsx, but on a devnet whose slot clock the test hands over. The
// production bundle knows nothing of this.
import '../../src/polyfill'
import type { NetworkInput } from '@meshsdk/core'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from '../../src/app/App'
import { createMeshClaimEngine } from '../../src/features/claim/mesh-engine'
import { createMeshSponsorEngine } from '../../src/features/sponsor/mesh-engine'
import { meshAdapter } from '../../src/features/wallet/mesh-adapter'
import { currentWallet } from '../../src/features/wallet/mesh-session'
import { createApi } from '../../src/shared/api/client'
import type { Deployment } from '../../src/shared/deployment'
import '../../src/styles.css'

const network = (window as unknown as { __E2E_NETWORK__: NetworkInput }).__E2E_NETWORK__
// A devnet deploys its own Settings on every run: the test hands over the deployment its relayer serves.
const deployment = (window as unknown as { __E2E_DEPLOYMENT__: Deployment }).__E2E_DEPLOYMENT__
const api = createApi({ baseUrl: '/v1' })
// The devnet's ledger (k = 100, f = 1) converts slots to time only 300 slots past its tip; preprod's reaches 129 600.
const claimEngine = createMeshClaimEngine({ api, chainUrl: '/chain', wallet: currentWallet, network, aheadSlots: 240, deployment })
const sponsorEngine = createMeshSponsorEngine({ api, chainUrl: '/chain', wallet: currentWallet, network, deployment })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App adapter={meshAdapter} api={api} claimEngine={claimEngine} sponsorEngine={sponsorEngine} />
    </BrowserRouter>
  </StrictMode>,
)
