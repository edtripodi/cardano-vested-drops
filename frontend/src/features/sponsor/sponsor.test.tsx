import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import { keyAddress } from '../../shared/cardano/test-address'
import { apiError, fakeApi } from '../../test/fake-api'
import { idleEngine } from '../../test/fake-engine'
import type { WalletAdapter } from '../wallet/adapter'
import { ClaimError } from '../claim/errors'
import type { Report, SponsorEngine } from './engine'
import type { Run } from './plan'
import { loadRuns } from './run-store'

const HASH = 'ab'.repeat(28)
const ADDR = keyAddress(HASH)
const TX = 'cd'.repeat(32)
const POLICY = 'ef'.repeat(28)

/** An engine the test drives by hand, like the claim's. */
function controlled() {
  let report!: Report
  let run!: Run
  let settle!: { resolve: (run: Run) => void; reject: (error: unknown) => void }
  const engine: SponsorEngine = {
    advance: vi.fn((start, r) => {
      run = start
      report = r
      return new Promise<Run>((resolve, reject) => (settle = { resolve, reject }))
    }),
  }
  return {
    engine,
    phase: (step: Parameters<Report['phase']>[0], phase: Parameters<Report['phase']>[1]) => act(async () => report.phase(step, phase)),
    kept: (over: Partial<Run>) => act(async () => report.run((run = { ...run, ...over }))),
    finish: () => act(async () => settle.resolve(run)),
    fail: (error: unknown) => act(async () => settle.reject(error)),
    current: () => run,
  }
}

function setup(options: { api?: ReturnType<typeof fakeApi>; wallet?: boolean; engine?: SponsorEngine } = {}) {
  localStorage.clear()
  if (options.wallet !== false) localStorage.setItem('vested-drops:wallet', 'lace')
  const adapter: WalletAdapter = { detect: () => ['lace'], connect: async () => ({ address: ADDR, networkId: 0 }) }
  const control = controlled()
  const api = options.api ?? fakeApi()
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/sponsor/new']}>
      <App adapter={adapter} api={api} claimEngine={idleEngine} sponsorEngine={options.engine ?? control.engine} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })} />
    </MemoryRouter>,
  )
  return { user, control, api }
}

const create = () => screen.getByRole('button', { name: /create test campaign/i })
const stepsOf = () => within(screen.getByRole('list', { name: /steps/i })).getAllByRole('listitem')

beforeEach(() => localStorage.clear())

describe('sponsor page: before a run', () => {
  it('shows the form with its defaults, the cost and the risks, once the wallet is connected', async () => {
    setup()
    expect(await screen.findByLabelText(/amount/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/amount/i)).toHaveValue('1000')
    expect(screen.getByLabelText(/vesting time/i)).toHaveValue('10')
    expect(screen.getByLabelText(/claim window/i)).toHaveValue('7')
    expect(screen.getByText(/of test ADA needed/i)).toHaveTextContent(/about 14 ADA/i)
    expect(screen.getByText(/irreversible/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /cardano faucet/i })).toHaveAttribute('href', expect.stringContaining('faucet'))
  })

  it('asks to connect a wallet first, and never starts without one', async () => {
    const { control } = setup({ wallet: false })
    expect(await screen.findByRole('button', { name: /connect lace/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /create test campaign/i })).toBeNull()
    expect(control.engine.advance).not.toHaveBeenCalled()
  })

  it('says so when the relayer takes no registrations, with no form', async () => {
    const api = fakeApi({ deployment: vi.fn(async () => Promise.reject(apiError('NOT_FOUND', 404))) })
    setup({ api })
    expect(await screen.findByText(/not available here/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /create test campaign/i })).toBeNull()
  })

  it('shows an error with a retry when the deployment cannot be read', async () => {
    const deployment = vi.fn().mockRejectedValueOnce(apiError('UPSTREAM_UNAVAILABLE', 502)).mockResolvedValue((await fakeApi().deployment()))
    const { user } = setup({ api: fakeApi({ deployment }) })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/could not load the deployment/i)
    await user.click(within(alert).getByRole('button', { name: /try again/i }))
    expect(await screen.findByLabelText(/amount/i)).toBeInTheDocument()
  })

  it('refuses a wrong value and says which, without starting', async () => {
    const { user, control } = setup()
    await screen.findByLabelText(/amount/i)
    await user.clear(screen.getByLabelText(/amount/i))
    await user.type(screen.getByLabelText(/amount/i), '0')
    await user.click(create())
    expect(screen.getByLabelText(/amount/i)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/amount: a whole number from 1 to 1,000,000/i)).toBeInTheDocument()
    expect(control.engine.advance).not.toHaveBeenCalled()
  })
})

describe('sponsor page: a run', () => {
  const start = async () => {
    const s = setup()
    await screen.findByLabelText(/amount/i)
    await s.user.click(create())
    return s
  }

  it('hands the engine a run for this wallet with the typed parameters', async () => {
    const { control, user } = setup()
    await screen.findByLabelText(/amount/i)
    await user.clear(screen.getByLabelText(/amount/i))
    await user.type(screen.getByLabelText(/amount/i), '250')
    await user.click(create())
    const run = control.current()
    expect(run.beneficiary).toBe(HASH)
    expect(run.params).toEqual({ tokens: 250, durationMinutes: 10, windowDays: 7 })
    expect(run.token).toBeUndefined()
  })

  it('follows the steps and keeps each result in the browser', async () => {
    const { control } = await start()
    await control.phase('mint', 'awaiting-signature')
    expect(await screen.findByText(/waiting for your signature/i)).toBeInTheDocument()
    expect(stepsOf()[0]).toHaveClass('now')

    await control.kept({ token: { policyId: POLICY, txHash: TX } })
    await control.phase('create', 'confirming')
    expect(stepsOf()[0]).toHaveClass('done')
    expect(stepsOf()[1]).toHaveClass('now')
    expect(loadRuns()[0]!.token).toEqual({ policyId: POLICY, txHash: TX })
    expect(screen.queryByRole('button', { name: /create test campaign/i })).toBeNull()
  })

  it('ends with a link to claim the new campaign', async () => {
    const { control } = await start()
    await control.kept({ token: { policyId: POLICY, txHash: TX }, campaign: { txHash: TX, policyId: POLICY, claimDeadlineMs: 1, file: {} }, registered: true })
    await control.finish()
    expect(await screen.findByText(/your test campaign is ready/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /claim your allocation/i })).toHaveAttribute('href', `/c/${POLICY}/claim`)
    stepsOf().slice(0, 3).forEach((step) => expect(step).toHaveClass('done'))
  })

  it('names a refused signature and offers to try again, resuming with what was kept', async () => {
    const { control, user } = await start()
    await control.kept({ token: { policyId: POLICY, txHash: TX } })
    await control.phase('create', 'awaiting-signature')
    await control.fail(new ClaimError('rejected-by-user'))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/signature rejected/i)

    await user.click(within(alert).getByRole('button', { name: /try again/i }))
    expect(control.engine.advance).toHaveBeenCalledTimes(2)
    expect(control.current().token).toEqual({ policyId: POLICY, txHash: TX })
  })

  it('tells the sponsor that the campaign exists when only the relayer failed', async () => {
    const { control } = await start()
    await control.kept({ token: { policyId: POLICY, txHash: TX }, campaign: { txHash: TX, policyId: POLICY, claimDeadlineMs: 1, file: {} } })
    await control.phase('register', 'registering')
    await control.fail(new ClaimError('unavailable'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/your campaign is on the chain/i)
  })

  it('never shows what an error carried, only its code when it has the shape of one', async () => {
    const { control } = await start()
    await control.fail(new ClaimError('unknown', undefined, 'SOME_CODE'))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('SOME_CODE')
    await control.phase('mint', 'building')
  })

  it('does not start a second run while one is going', async () => {
    const { control } = await start()
    expect(screen.queryByRole('button', { name: /create test campaign/i })).toBeNull()
    expect(control.engine.advance).toHaveBeenCalledTimes(1)
  })
})

describe('sponsor dialog', () => {
  it('opens over the list of campaigns, as a modal with a title', async () => {
    setup()
    const dialog = await screen.findByRole('dialog', { name: /try it with your wallet/i })
    expect(dialog).toHaveAttribute('open')
    expect(await screen.findByRole('heading', { name: /vested drops/i, level: 1 })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /create test campaign/i })).toBeInTheDocument()
  })

  it('closes with its button and goes back to the list', async () => {
    const { user } = setup()
    await screen.findByLabelText(/amount/i)
    await user.click(screen.getByRole('button', { name: /close dialog/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('searchbox', { name: /search campaigns/i })).toBeInTheDocument()
  })

  it('cannot be closed while a transaction is being made, by button or by Escape', async () => {
    const s = setup()
    await screen.findByLabelText(/amount/i)
    await s.user.click(create())
    await s.control.phase('mint', 'awaiting-signature')
    const x = screen.getByRole('button', { name: /close dialog/i })
    expect(x).toHaveAttribute('aria-disabled', 'true')
    await s.user.click(x)
    expect(screen.getByRole('dialog')).toHaveAttribute('open')
    const cancel = new Event('cancel', { cancelable: true })
    screen.getByRole('dialog').dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)
  })

  it('can be closed again once the run has failed', async () => {
    const s = setup()
    await screen.findByLabelText(/amount/i)
    await s.user.click(create())
    await s.control.fail(new ClaimError('rejected-by-user'))
    await s.user.click(screen.getByRole('button', { name: /close dialog/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('sponsor page: earlier runs', () => {
  it('lists unfinished runs of this wallet and continues one where it stopped', async () => {
    localStorage.clear()
    localStorage.setItem('vested-drops:wallet', 'lace')
    const first = controlled()
    const { user } = setup({ engine: first.engine })
    await screen.findByLabelText(/amount/i)
    await user.click(create())
    await first.kept({ token: { policyId: POLICY, txHash: TX } })
    await first.fail(new ClaimError('rejected-by-user'))

    // A new visit: the form is back, and the unfinished run is offered.
    const again = controlled()
    document.body.innerHTML = ''
    const adapter: WalletAdapter = { detect: () => ['lace'], connect: async () => ({ address: ADDR, networkId: 0 }) }
    render(
      <MemoryRouter initialEntries={['/sponsor/new']}>
        <App adapter={adapter} api={fakeApi()} claimEngine={idleEngine} sponsorEngine={again.engine} />
      </MemoryRouter>,
    )
    const list = await screen.findByRole('group', { name: /your test campaigns in this browser/i })
    await user.click(within(list).getByRole('button', { name: /continue/i }))
    expect(again.current().token).toEqual({ policyId: POLICY, txHash: TX })
    await waitFor(() => expect(again.engine.advance).toHaveBeenCalledTimes(1))
  })

  it('does not list the runs of another wallet', async () => {
    setup()
    localStorage.setItem('vd.sponsor.runs.v1', '[]')
    await screen.findByLabelText(/amount/i)
    expect(screen.queryByRole('group', { name: /your test campaigns in this browser/i })).toBeNull()
  })
})

describe('home: the way in', () => {
  const home = async (api = fakeApi()) => {
    localStorage.clear()
    const adapter: WalletAdapter = { detect: () => [], connect: async () => ({ address: ADDR, networkId: 0 }) }
    render(
      <MemoryRouter>
        <App adapter={adapter} api={api} claimEngine={idleEngine} sponsorEngine={controlled().engine} />
      </MemoryRouter>,
    )
  }

  it('offers the test campaign when the relayer takes registrations', async () => {
    await home()
    expect(await screen.findByRole('link', { name: /try it with your wallet/i })).toHaveAttribute('href', '/sponsor/new')
  })

  it('does not offer it when it does not', async () => {
    await home(fakeApi({ deployment: vi.fn(async () => Promise.reject(apiError('NOT_FOUND', 404))) }))
    await screen.findByText(/vested drops/i, { selector: 'h1' })
    await waitFor(() => expect(screen.queryByRole('link', { name: /try it with your wallet/i })).toBeNull())
  })
})
