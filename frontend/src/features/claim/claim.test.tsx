import { QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import type { WalletAdapter } from '../wallet/adapter'
import type { Api } from '../../shared/api/client'
import { BENEFICIARY, BENEFICIARY_ADDRESS, POLICY, fakeApi, fixtures } from '../../test/fake-api'
import { controlledEngine, idleSponsor } from '../../test/fake-engine'
import { ClaimError } from './errors'

const HASH = 'ab'.repeat(32)

function setup({ api = fakeApi(), route = `/c/${POLICY}/claim`, connect = true }: { api?: Api; route?: string; connect?: boolean } = {}) {
  const control = controlledEngine()
  const adapter: WalletAdapter = { detect: () => ['lace'], connect: vi.fn(async () => ({ address: BENEFICIARY_ADDRESS, networkId: 0 })) }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[route]}>
      <App adapter={adapter} api={api} queryClient={queryClient} claimEngine={control.engine} sponsorEngine={idleSponsor} />
      <Where />
    </MemoryRouter>,
  )
  const connectWallet = async () => {
    await user.click(screen.getByRole('button', { name: /account menu/i }))
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    await user.click(within(screen.getByRole('dialog', { name: /connect lace\?/i })).getByRole('button', { name: /^connect lace$/i }))
  }
  const dialog = () => screen.findByRole('dialog', { name: /claim your allocation/i })
  return { api, user, control, queryClient, connectWallet, dialog }
}

// Shows the current location so a test can see where closing the dialog went.
import { useLocation } from 'react-router'
function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>
}

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

describe('claim dialog: what it shows before anything is sent', () => {
  it('without a wallet it explains and offers only to close, back to the campaign', async () => {
    const { dialog, user } = setup()
    const d = within(await dialog())
    expect(d.getByText(/connect a wallet to see whether you are part of this campaign/i)).toBeInTheDocument()
    await user.click(d.getByRole('button', { name: /^close$/i, hidden: true }))
    expect(screen.getByTestId('where')).toHaveTextContent(`/c/${POLICY}`)
    expect(screen.getByTestId('where')).not.toHaveTextContent('/claim')
  })

  it('for an eligible wallet it shows the amount, the fees, the risks and the steps', async () => {
    const { dialog, connectWallet } = setup()
    await connectWallet()
    const d = within(await dialog())
    expect(await d.findByText('1,200 VDROP')).toBeInTheDocument()
    expect(d.getByText(/linear over 1 day, starts within 10 min/i)).toBeInTheDocument()
    expect(d.getByText('Protocol fee').nextSibling).toHaveTextContent('1.2 ADA')
    expect(d.getByText(/locked, recoverable/i).nextSibling).toHaveTextContent('2 ADA')
    expect(d.getByText(/irreversible · no refunds/i)).toBeInTheDocument()
    expect(d.getByText(/unaudited libraries/i)).toBeInTheDocument()
    expect(d.getByText(/withdraw within 1 day after vesting ends, or the sponsor can take it back/i)).toBeInTheDocument()
    expect(d.getByRole('list', { name: /claim steps/i, hidden: true })).toBeInTheDocument()
    expect(d.getByRole('button', { name: /claim 1,200 vdrop/i })).toBeEnabled()
  })

  it('claims closed: says so, nothing to start', async () => {
    const api = fakeApi({ campaign: vi.fn(async () => ({ ...fixtures.campaign, status: 'closed' as const })) })
    const { dialog, connectWallet } = setup({ api })
    await connectWallet()
    const d = within(await dialog())
    expect(await d.findByText(/claims are closed/i)).toBeInTheDocument()
    expect(d.queryByRole('button', { name: /^claim/i })).toBeNull()
  })

  it('the Review claim link of the campaign page opens it', async () => {
    const { user, connectWallet } = setup({ route: `/c/${POLICY}` })
    await connectWallet()
    await user.click(await screen.findByRole('link', { name: /review claim/i }))
    expect(await screen.findByRole('dialog', { name: /claim your allocation/i })).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent(`/c/${POLICY}/claim`)
  })
})

describe('claim dialog: running a claim', () => {
  const start = async (s: ReturnType<typeof setup>) => {
    await s.connectWallet()
    const d = within(await s.dialog())
    await s.user.click(await d.findByRole('button', { name: /claim 1,200 vdrop/i }))
    return d
  }

  it('hands the engine exactly the wallet, the campaign and the bundle shown', async () => {
    const s = setup()
    await start(s)
    expect(s.control.engine.run).toHaveBeenCalledTimes(1)
    expect(s.control.engine.run).toHaveBeenCalledWith(
      { policyId: POLICY, beneficiary: BENEFICIARY, bundle: fixtures.allocation.bundle },
      expect.any(Function),
    )
  })

  it('shows each stage, cannot be closed while it runs, and confirms only when the engine does', async () => {
    const s = setup()
    const d = await start(s)
    await s.control.stage('planning')
    expect(d.getByRole('status', { hidden: true })).toHaveTextContent(/step 1 of 6/i)
    await s.control.stage('awaiting-signature')
    expect(d.getByRole('status', { hidden: true })).toHaveTextContent(/step 3 of 6 · sign in your wallet/i)
    expect(d.getByText(/keep this tab open/i)).toBeInTheDocument()
    expect(d.getByRole('button', { name: /waiting for your signature/i })).toBeDisabled()
    expect(d.getByRole('button', { name: /close dialog/i, hidden: true })).toHaveAttribute('aria-disabled', 'true')
    expect(d.queryByText(/claim confirmed/i)).toBeNull()

    // Escape (the dialog's cancel event) must not close a running claim.
    const cancel = new Event('cancel', { cancelable: true })
    screen.getByRole('dialog', { name: /claim your allocation/i }).dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)

    await s.control.stage('confirming')
    await s.control.succeed(HASH)
    expect(await d.findByText(/claim confirmed/i)).toBeInTheDocument()
    expect(d.getByText(HASH.slice(0, 10) + '…' + HASH.slice(-6))).toBeInTheDocument()
    expect(d.getByRole('button', { name: /^done$/i })).toBeEnabled()
  })

  it('after the claim the dialog keeps its confirmation even if the allocation now reads as claimed', async () => {
    const api = fakeApi()
    const s = setup({ api })
    const d = await start(s)
    await s.control.stage('confirming')
    await s.control.succeed(HASH)
    expect(await d.findByText(/claim confirmed/i)).toBeInTheDocument()
    ;(api.allocation as ReturnType<typeof vi.fn>).mockResolvedValue(fixtures.claimed)
    await act(() => s.queryClient.invalidateQueries({ queryKey: ['allocation'] }))
    expect(d.getByText(/claim confirmed/i)).toBeInTheDocument()
  })

  it('Done closes and the page then shows the allocation as claimed', async () => {
    const api = fakeApi()
    const s = setup({ api })
    const d = await start(s)
    await s.control.stage('confirming')
    await s.control.succeed(HASH)
    ;(api.allocation as ReturnType<typeof vi.fn>).mockResolvedValue(fixtures.claimed)
    await s.user.click(await d.findByRole('button', { name: /^done$/i }))
    expect(screen.getByTestId('where')).toHaveTextContent(`/c/${POLICY}`)
    expect(screen.getByTestId('where')).not.toHaveTextContent('/claim')
    const aside = await screen.findByRole('complementary', { name: /your allocation/i })
    expect(await within(aside).findByText(/already claimed/i)).toBeInTheDocument()
  })

  it('Done keeps asking while the relayer has not caught up with a confirmed claim', async () => {
    const api = fakeApi()
    const s = setup({ api })
    const d = await start(s)
    await s.control.stage('confirming')
    await s.control.succeed(HASH)
    // The chain has the claim; the relayer still says "not claimed" for a few answers.
    ;(api.allocation as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(fixtures.allocation)
      .mockResolvedValueOnce(fixtures.allocation)
      .mockResolvedValue(fixtures.claimed)
    await s.user.click(await d.findByRole('button', { name: /^done$/i }))
    const aside = await screen.findByRole('complementary', { name: /your allocation/i })
    expect(await within(aside).findByText(/already claimed/i, undefined, { timeout: 8000 })).toBeInTheDocument()
  }, 15000)

  it.each([
    ['rejected-by-user', /signature rejected/i],
    ['insufficient-funds', /not enough ada/i],
    ['wrong-network', /wrong network/i],
    ['invalid-plan', /refused/i],
    ['unavailable', /temporarily unavailable/i],
    ['unknown', /something went wrong/i],
  ] as const)('%s is an alert that says nothing was confirmed, and allows another try', async (reason, title) => {
    const s = setup()
    const d = await start(s)
    await s.control.stage('building')
    await s.control.fail(new ClaimError(reason))
    const alert = await d.findByRole('alert')
    expect(alert).toHaveTextContent(title)
    expect(d.queryByText(/claim confirmed/i)).toBeNull()
    await s.user.click(d.getByRole('button', { name: /try again/i }))
    expect(s.control.engine.run).toHaveBeenCalledTimes(2)
  })

  it('an unclassified failure shows its code, so it can be reported, and not the message', async () => {
    const s = setup()
    const d = await start(s)
    await s.control.stage('building')
    await s.control.fail(new ClaimError('unknown', undefined, 'OUTPUT_BELOW_MIN_COIN'))
    const alert = await d.findByRole('alert')
    expect(alert).toHaveTextContent(/error code: OUTPUT_BELOW_MIN_COIN/i)
  })

  it('a transaction sent but not seen yet shows its hash and warns it may still go through', async () => {
    const s = setup()
    const d = await start(s)
    await s.control.stage('confirming')
    await s.control.fail(new ClaimError('not-confirmed', HASH))
    const alert = await d.findByRole('alert')
    expect(alert).toHaveTextContent(/may still go through/i)
    expect(d.getByText(HASH.slice(0, 10) + '…' + HASH.slice(-6))).toBeInTheDocument()
    expect(d.queryByText(/claim confirmed/i)).toBeNull()
  })

  it('already claimed or too late: no retry is offered', async () => {
    const s = setup()
    const d = await start(s)
    await s.control.fail(new ClaimError('already-claimed'))
    await d.findByRole('alert')
    expect(d.queryByRole('button', { name: /try again/i })).toBeNull()
    expect(d.getByRole('button', { name: /^close$/i, hidden: true })).toBeEnabled()
  })

  it('leaves the wallet connected path alone when the user closes after a failure', async () => {
    const s = setup()
    const d = await start(s)
    await s.control.fail(new ClaimError('rejected-by-user'))
    await d.findByRole('alert')
    await s.user.click(d.getByRole('button', { name: /close dialog/i, hidden: true }))
    await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('/claim'))
  })
})
