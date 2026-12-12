import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { idleEngine, idleSponsor } from '../../test/fake-engine'
import { App } from '../../app/App'
import type { WalletAdapter } from '../wallet/adapter'
import type { Api, ListQuery } from '../../shared/api/client'
import { BENEFICIARY, BENEFICIARY_ADDRESS, POLICY, apiError, fakeApi, fixtures, pageOf } from '../../test/fake-api'

type Setup = { api?: Api; route?: string; wallets?: string[]; networkId?: number; address?: string }

function setup({ api = fakeApi(), route = '/', wallets = ['lace'], networkId = 0, address = BENEFICIARY_ADDRESS }: Setup = {}) {
  const adapter: WalletAdapter = {
    detect: vi.fn(() => wallets),
    connect: vi.fn(async () => ({ address, networkId })),
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[route]}>
      <App adapter={adapter} api={api} claimEngine={idleEngine} sponsorEngine={idleSponsor} queryClient={queryClient} />
    </MemoryRouter>,
  )
  const main = () => within(screen.getByRole('main'))
  const connect = async () => {
    await user.click(screen.getByRole('button', { name: /account menu/i }))
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^connect lace$/i }))
  }
  return { api, adapter, user, main, connect }
}

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

describe('campaign list', () => {
  it('marks a campaign with every allocation claimed as fully claimed, and one still open as open', async () => {
    const [first, second] = fixtures.campaigns
    const api = fakeApi({
      campaigns: vi.fn(async (query?: ListQuery) => pageOf([{ ...first!, leavesClaimed: first!.leavesTotal }, { ...second!, status: 'open' as const, leavesClaimed: 0 }], query)),
    })
    const { main } = setup({ api })
    const cards = await main().findAllByRole('link', { name: /campaign|drop/i })
    expect(cards[0]).toHaveTextContent('Fully claimed')
    expect(cards[1]).toHaveTextContent('Open')
  })

  it('announces loading, then shows a card per campaign', async () => {
    const { main } = setup()
    expect(main().getByRole('status')).toHaveTextContent(/loading campaigns/i)
    const cards = await main().findAllByRole('link', { name: /campaign|drop/i })
    expect(cards).toHaveLength(2)
    expect(cards[0]).toHaveAttribute('href', `/c/${POLICY}`)
    expect(cards[0]).toHaveTextContent('VDROP')
    expect(cards[0]).toHaveTextContent('Open')
    expect(cards[0]).toHaveTextContent('0 of 3 claimed')
    expect(cards[0]).toHaveTextContent('20 Dec 2026, 16:58 UTC')
    expect(cards[0]).toHaveTextContent('4,700 VDROP')
    expect(within(cards[0]!).getByRole('img', { name: /0 of 3 allocations claimed/i })).toBeInTheDocument()
    expect(cards[1]).toHaveTextContent('Swept')
    expect(cards[1]).toHaveTextContent('31 of 40 claimed')
  })

  describe('with more campaigns than fit', () => {
    const many = (n: number, name = '5644524f50') =>
      Array.from({ length: n }, (_, i) => ({
        ...fixtures.campaigns[0]!,
        policyId: `${(i + 1).toString(16).padStart(2, '0')}`.repeat(28),
        balance: { ...fixtures.campaigns[0]!.balance, assets: fixtures.campaigns[0]!.balance.assets.map((x) => ({ ...x, name })) },
      }))
    const served = (all: ReturnType<typeof many>) => fakeApi({ campaigns: vi.fn(async (query?: ListQuery) => pageOf(all, query)) })
    const links = () => screen.getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/c/'))

    it('wide: asks the relayer for four, and for the next four when told', async () => {
      const api = served(many(9))
      const { main, user } = setup({ api })
      await main().findAllByRole('link', { name: /campaign|drop/i })
      expect(api.campaigns).toHaveBeenLastCalledWith({ limit: 4, offset: 0, q: '' })
      expect(links()).toHaveLength(4)
      expect(main().getByText('1–4 of 9')).toBeInTheDocument()
      expect(main().getByRole('button', { name: /previous/i })).toBeDisabled()
      await user.click(main().getByRole('button', { name: /next/i }))
      await main().findByText('5–8 of 9')
      expect(api.campaigns).toHaveBeenLastCalledWith({ limit: 4, offset: 4, q: '' })
      await user.click(main().getByRole('button', { name: /next/i }))
      await main().findByText('9–9 of 9')
      expect(links()).toHaveLength(1)
      expect(main().getByRole('button', { name: /next/i })).toBeDisabled()
      await user.click(main().getByRole('button', { name: /previous/i }))
      await main().findByText('5–8 of 9')
    })

    it('narrow: asks for four compact rows too', async () => {
      vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
      try {
        const api = served(many(9))
        const { main } = setup({ api })
        await main().findAllByRole('link', { name: /campaign|drop/i })
        expect(api.campaigns).toHaveBeenLastCalledWith({ limit: 4, offset: 0, q: '' })
        expect(main().getByText('1–4 of 9')).toBeInTheDocument()
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('shows no pager when everything fits', async () => {
      const { main } = setup({ api: served(many(4)) })
      await main().findAllByRole('link', { name: /campaign|drop/i })
      expect(links()).toHaveLength(4)
      expect(main().queryByRole('navigation', { name: /campaign pages/i })).toBeNull()
    })

    it('searches on the relayer once the typing stops, from the first page', async () => {
      const api = served([...many(6), ...many(3, '5a4f4f').map((c, i) => ({ ...c, policyId: `f${i}`.repeat(28) }))])
      const { main, user } = setup({ api })
      await main().findByText('1–4 of 9')
      await user.click(main().getByRole('button', { name: /next/i }))
      await main().findByText('5–8 of 9')
      const box = main().getByRole('searchbox', { name: /search campaigns/i })
      await user.type(box, '  zoo ')
      expect(api.campaigns).not.toHaveBeenCalledWith(expect.objectContaining({ q: 'z' }))
      await waitFor(() => expect(api.campaigns).toHaveBeenLastCalledWith({ limit: 4, offset: 0, q: 'zoo' }))
      expect(await main().findAllByRole('link', { name: /campaign|drop/i })).not.toHaveLength(0)
      expect(links()).toHaveLength(3)
      expect(main().queryByRole('navigation', { name: /campaign pages/i })).toBeNull()
    })

    it('says so when nothing matches, and offers no pager', async () => {
      const { main, user } = setup({ api: served(many(9)) })
      await main().findByText('1–4 of 9')
      await user.type(main().getByRole('searchbox'), 'nope')
      expect(await main().findByRole('heading', { name: /no campaign matches/i })).toBeInTheDocument()
      expect(main().getByText(/“nope”/)).toBeInTheDocument()
      expect(main().queryByRole('navigation', { name: /campaign pages/i })).toBeNull()
    })

    it('drops what the relayer would refuse before sending it', async () => {
      const api = served(many(2))
      const { main, user } = setup({ api })
      await main().findAllByRole('link', { name: /campaign|drop/i })
      await user.type(main().getByRole('searchbox'), 'vd€')
      await waitFor(() => expect(api.campaigns).toHaveBeenLastCalledWith({ limit: 4, offset: 0, q: 'vd' }))
    })

    it('finds a campaign by part of its ID', async () => {
      const { main, user } = setup({ api: served(many(9)) })
      await main().findByText('1–4 of 9')
      await user.type(main().getByRole('searchbox'), '0505')
      await waitFor(() => expect(links()).toHaveLength(1))
      expect(links()[0]).toHaveAttribute('href', `/c/${'05'.repeat(28)}`)
    })
  })

  it('asks for the campaign when its card is pointed at, so opening it does not wait', async () => {
    const { main, user, api } = setup()
    const card = (await main().findAllByRole('link', { name: /campaign|drop/i }))[0]!
    await user.hover(card)
    await waitFor(() => expect(api.campaign).toHaveBeenCalledTimes(1))
    await user.click(card)
    expect(await main().findByRole('heading', { name: /progress|details/i, level: 2 })).toBeInTheDocument()
    expect(api.campaign).toHaveBeenCalledTimes(1)
  })

  it('has an empty state', async () => {
    const { main } = setup({ api: fakeApi({ campaigns: vi.fn(async () => pageOf([])) }) })
    expect(await main().findByRole('heading', { name: /no campaigns yet/i })).toBeInTheDocument()
  })

  it('shows an error with a retry that asks again', async () => {
    const campaigns = vi.fn().mockRejectedValueOnce(apiError('NETWORK', 0)).mockResolvedValue(pageOf(fixtures.campaigns))
    const { main, user } = setup({ api: fakeApi({ campaigns }) })
    const alert = await main().findByRole('alert')
    expect(alert).toHaveTextContent(/could not load campaigns/i)
    await user.click(within(alert).getByRole('button', { name: /try again/i }))
    expect(await main().findAllByRole('link', { name: /campaign|drop/i })).toHaveLength(2)
    expect(campaigns).toHaveBeenCalledTimes(2)
  })

  it('shows our own wording for a failure, never the server text', async () => {
    const hostile = Object.assign(apiError('INTERNAL_ERROR', 500), { message: '<img src=x onerror=alert(1)> secret-provider-url' })
    const { main } = setup({ api: fakeApi({ campaigns: vi.fn().mockRejectedValue(hostile) }) })
    const alert = await main().findByRole('alert')
    expect(alert.querySelector('img')).toBeNull()
    expect(alert).not.toHaveTextContent(/secret-provider-url/)
  })
})

describe('campaign detail', () => {
  const route = `/c/${POLICY}`

  it('says a campaign with every allocation claimed is fully claimed, not open', async () => {
    const api = fakeApi({ campaign: vi.fn(async () => ({ ...fixtures.campaign, leavesClaimed: fixtures.campaign.leavesTotal })) })
    const { main } = setup({ api, route })
    await main().findByRole('heading', { level: 1, name: /VDROP/ })
    expect(main().getByText('Fully claimed')).toBeInTheDocument()
    expect(main().queryByText('Open')).toBeNull()
  })

  it('shows the campaign, its progress and its terms', async () => {
    const { main } = setup({ route })
    expect(main().getByRole('status')).toHaveTextContent(/loading/i)
    expect(await main().findByRole('heading', { level: 1, name: /VDROP/ })).toBeInTheDocument()
    expect(main().getByText('Open')).toBeInTheDocument()
    expect(main().getByRole('img', { name: /0 of 3 allocations claimed/i })).toBeInTheDocument()
    const details = within(main().getByRole('group', { name: /details/i }))
    expect(details.getByText('4,700 VDROP')).toBeInTheDocument()
    expect(details.getByText('20 Dec 2026, 16:58 UTC')).toBeInTheDocument()
    expect(details.getByText(/linear, 1 day from claim/i)).toBeInTheDocument()
    expect(details.getByText('1 day', { selector: 'dd' })).toBeInTheDocument()
    expect(details.getByText('0.5 ADA')).toBeInTheDocument()
    expect(details.getByText(/cardano preprod/i)).toBeInTheDocument()
    expect(main().getByRole('link', { name: 'Campaigns' })).toHaveAttribute('href', '/')
  })

  it('a swept campaign has no datum, so no terms that come from it', async () => {
    const { datum: _datum, ...rest } = fixtures.campaign
    const swept = { ...rest, status: 'swept' as const, balance: { lovelace: '0', assets: [] } }
    const { main } = setup({ route, api: fakeApi({ campaign: vi.fn(async () => swept) }) })
    expect(await main().findByText('Swept')).toBeInTheDocument()
    const details = within(main().getByRole('group', { name: /details/i }))
    expect(details.queryByText(/linear/i)).toBeNull()
    expect(details.getByText(/cardano preprod/i)).toBeInTheDocument()
  })

  it('an unknown campaign says so, with a way back', async () => {
    const { main } = setup({ route, api: fakeApi({ campaign: vi.fn().mockRejectedValue(apiError('CAMPAIGN_NOT_FOUND', 404)) }) })
    expect(await main().findByRole('heading', { name: /campaign not found/i })).toBeInTheDocument()
    expect(main().getByRole('link', { name: /back to campaigns/i })).toHaveAttribute('href', '/')
  })

  it('a failing relayer is an error with retry, not a blank page', async () => {
    const campaign = vi.fn().mockRejectedValueOnce(apiError('NETWORK', 0)).mockResolvedValue(fixtures.campaign)
    const { main, user } = setup({ route, api: fakeApi({ campaign }) })
    await user.click(await within(await main().findByRole('alert')).findByRole('button', { name: /try again/i }))
    expect(await main().findByRole('heading', { level: 1, name: /VDROP/ })).toBeInTheDocument()
  })

  it('an out-of-sync campaign warns that no proofs are served', async () => {
    const api = fakeApi({ campaign: vi.fn(async () => ({ ...fixtures.campaign, status: 'out-of-sync' as const })) })
    const { main } = setup({ route, api })
    expect(await main().findByText(/temporarily unavailable/i)).toBeInTheDocument()
    expect(main().getByText('Out of sync')).toBeInTheDocument()
  })

  it('copies the whole campaign id, not the shortened one', async () => {
    const { main, user } = setup({ route })
    await user.click(await main().findByRole('button', { name: /copy campaign id/i }))
    expect(await navigator.clipboard.readText()).toBe(POLICY)
  })

  it('the claim route shows the same campaign (the modal is unit 7)', async () => {
    const { main } = setup({ route: `${route}/claim` })
    expect(await main().findByRole('heading', { level: 1, name: /VDROP/ })).toBeInTheDocument()
  })
})

describe('your allocation', () => {
  const route = `/c/${POLICY}`
  const panel = (main: ReturnType<typeof setup>['main']) => main().findByRole('complementary', { name: /your allocation/i })

  it('without a wallet it asks to install one and asks nothing of the relayer', async () => {
    const { api, main } = setup({ route, wallets: [] })
    expect(await within(await panel(main)).findByText(/no cardano wallet was found/i)).toBeInTheDocument()
    expect(api.allocation).not.toHaveBeenCalled()
  })

  it('without a wallet it links to the page that says where to get one', async () => {
    const { main } = setup({ route, wallets: [] })
    const link = await within(await panel(main)).findByRole('link', { name: /get a wallet/i })
    expect(link).toHaveAttribute('href', '/wallets')
  })

  it('disconnected: offers the wallets and confirms before connecting', async () => {
    const { main, user, adapter } = setup({ route })
    const aside = within(await panel(main))
    await user.click(await aside.findByRole('button', { name: /connect lace/i }))
    const dialog = screen.getByRole('dialog', { name: /connect lace\?/i })
    expect(adapter.connect).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: /^connect lace$/i }))
    expect(adapter.connect).toHaveBeenCalledWith('lace')
  })

  it('wrong network: says so and asks nothing', async () => {
    const { api, main, connect } = setup({ route, networkId: 1 })
    await connect()
    expect(await within(await panel(main)).findByText(/wrong network/i)).toBeInTheDocument()
    expect(api.allocation).not.toHaveBeenCalled()
  })

  it('connected and listed: shows the bundle and links to the claim', async () => {
    const { api, main, connect } = setup({ route })
    await connect()
    const aside = within(await panel(main))
    expect(await aside.findByText('1,200 VDROP')).toBeInTheDocument()
    expect(api.allocation).toHaveBeenCalledWith(POLICY, BENEFICIARY)
    expect(aside.getByRole('link', { name: /review claim/i })).toHaveAttribute('href', `/c/${POLICY}/claim`)
    expect(aside.getByText(/vests linearly for 1 day after you claim/i)).toBeInTheDocument()
  })

  it('connected, not part of the campaign', async () => {
    const api = fakeApi({ allocation: vi.fn().mockRejectedValue(apiError('ALLOCATION_NOT_FOUND', 404)) })
    const { main, connect } = setup({ route, api })
    await connect()
    expect(await within(await panel(main)).findByText(/not part of this campaign/i)).toBeInTheDocument()
  })

  it('already claimed: nothing to do, no claim link', async () => {
    const api = fakeApi({ allocation: vi.fn(async () => fixtures.claimed) })
    const { main, connect } = setup({ route, api })
    await connect()
    const aside = within(await panel(main))
    expect(await aside.findByText(/already claimed/i)).toBeInTheDocument()
    expect(aside.queryByRole('link', { name: /review claim/i })).toBeNull()
    expect(aside.getByRole('link', { name: /my positions/i })).toHaveAttribute('href', '/me')
  })

  it('the relayer out of sync: retry offered, no claim link', async () => {
    const allocation = vi.fn().mockRejectedValueOnce(apiError('TREE_OUT_OF_SYNC', 503)).mockResolvedValue(fixtures.allocation)
    const { main, connect, user } = setup({ route, api: fakeApi({ allocation }) })
    await connect()
    const aside = within(await panel(main))
    const alert = await aside.findByRole('alert')
    expect(alert).toHaveTextContent(/temporarily unavailable/i)
    expect(aside.queryByRole('link', { name: /review claim/i })).toBeNull()
    await user.click(within(alert).getByRole('button', { name: /try again/i }))
    expect(await aside.findByText('1,200 VDROP')).toBeInTheDocument()
  })

  it('a closed campaign: claims are closed and the allocation is not even asked for', async () => {
    const api = fakeApi({ campaign: vi.fn(async () => ({ ...fixtures.campaign, status: 'closed' as const })) })
    const { main, connect } = setup({ route, api })
    await connect()
    expect(await within(await panel(main)).findByText(/claims are closed/i)).toBeInTheDocument()
    expect(api.allocation).not.toHaveBeenCalled()
  })

  it('an out-of-sync campaign does not ask for the allocation either', async () => {
    const api = fakeApi({ campaign: vi.fn(async () => ({ ...fixtures.campaign, status: 'out-of-sync' as const })) })
    const { main, connect } = setup({ route, api })
    await connect()
    await panel(main)
    await waitFor(() => expect(screen.getByRole('button', { name: /account menu/i })).toHaveAccessibleName(/connected/i))
    expect(api.allocation).not.toHaveBeenCalled()
  })

  it('an address the app cannot read as a preprod address is reported, not guessed', async () => {
    const { api, main, connect } = setup({ route, address: 'addr_test1qpnotvalid' })
    await connect()
    expect(await within(await panel(main)).findByText(/cannot read this address/i)).toBeInTheDocument()
    expect(api.allocation).not.toHaveBeenCalled()
  })
})
