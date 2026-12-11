import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletAdapter } from '../features/wallet/adapter'
import { fakeApi } from '../test/fake-api'
import { idleEngine, idleSponsor } from '../test/fake-engine'
import { App } from './App'

const ADDR = 'addr_test1qp2fh9xqmd9hxs3y8w9m4jjsq2ssjqp83dqsqnx4w5n5m7h24nga'
const POLICY = '705bbde148b1b8373e0145cf8726040acaaf73ae2f17dd6ba7c55292'

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)))
  return { promise, resolve, reject }
}

function fakeAdapter(names: string[] = ['lace', 'eternl']) {
  const pending = deferred<{ address: string; networkId: number }>()
  const adapter: WalletAdapter = { detect: vi.fn(() => names), connect: vi.fn(() => pending.promise) }
  return { adapter, pending }
}

function setup(route = '/', names?: string[]) {
  const wallet = fakeAdapter(names)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[route]}>
      <App adapter={wallet.adapter} api={fakeApi()} claimEngine={idleEngine} sponsorEngine={idleSponsor} />
    </MemoryRouter>,
  )
  const avatar = () => screen.getByRole('button', { name: /account menu/i })
  return { ...wallet, user, avatar }
}

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})
afterEach(() => vi.useRealTimers())

describe('App: shell and routes', () => {
  it('has a skip link, the brand, the preprod chip and the risk footer', () => {
    setup()
    expect(screen.getByRole('link', { name: /skip to content/i })).toHaveAttribute('href', '#main')
    expect(screen.getByRole('link', { name: /vested drops/i })).toHaveAttribute('href', '/')
    expect(screen.getByText(/preprod/i, { selector: '.chip' })).toBeInTheDocument()
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/unaudited/i)
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/nothing here is financial advice/i)
  })

  it.each([
    ['/', /vested drops/i],
    [`/c/${POLICY}`, /VDROP drop/],
    [`/c/${POLICY}/claim`, /VDROP drop/],
  ])('%s renders its page', async (route, heading) => {
    setup(route)
    expect(await within(screen.getByRole('main')).findByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
  })

  it('an unknown route is a 404 with a way back', () => {
    setup('/nope/at/all')
    expect(screen.getByRole('heading', { level: 1, name: /page not found/i })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('link', { name: /campaigns/i })).toHaveAttribute('href', '/')
  })

  it('a malformed policy id is a 404, not a campaign', () => {
    setup('/c/not-a-policy-id')
    expect(screen.getByRole('heading', { level: 1, name: /page not found/i })).toBeInTheDocument()
  })

  it('the main landmark is focusable for the skip link', () => {
    setup()
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1')
  })

  it('Campaigns is current on the list and not on a 404', async () => {
    const { user, avatar } = setup('/')
    await user.click(avatar())
    expect(screen.getByRole('menuitem', { name: /campaigns/i })).toHaveAttribute('aria-current', 'page')
  })

  it('Campaigns is not current on a 404', async () => {
    const { user, avatar } = setup('/nope')
    await user.click(avatar())
    expect(screen.getByRole('menuitem', { name: /campaigns/i })).not.toHaveAttribute('aria-current')
  })
})

describe('App: wallets page', () => {
  it('lists every detected wallet with a Connect that asks first', async () => {
    const { user, adapter } = setup('/wallets')
    const main = within(screen.getByRole('main'))
    expect(main.getByRole('heading', { level: 1, name: /wallets/i })).toBeInTheDocument()
    expect(main.getAllByRole('listitem')).toHaveLength(2)
    expect(main.queryByRole('link', { name: /get (lace|eternl)/i })).toBeNull()
    expect(main.getByRole('button', { name: /reload to detect/i })).toBeInTheDocument()
    await user.click(main.getAllByRole('button', { name: 'Connect' })[0]!)
    expect(screen.getByRole('dialog', { name: /connect lace\?/i })).toBeInTheDocument()
    expect(adapter.connect).not.toHaveBeenCalled()
  })

  it('offers to install only the wallets that were not detected', () => {
    setup('/wallets', ['lace'])
    const main = within(screen.getByRole('main'))
    expect(main.queryByRole('link', { name: /get lace/i })).toBeNull()
    expect(main.getByRole('link', { name: /get eternl/i })).toHaveAttribute('href', 'https://eternl.io/')
    expect(main.getByRole('link', { name: /get eternl/i })).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('without any wallet it says so', () => {
    setup('/wallets', [])
    const main = within(screen.getByRole('main'))
    expect(main.getByText(/no cardano wallet was found/i)).toBeInTheDocument()
    expect(main.getByRole('heading', { name: /connect a new wallet/i })).toBeInTheDocument()
    expect(main.getByRole('link', { name: /get lace/i })).toHaveAttribute('href', 'https://www.lace.io/')
  })

  describe('the new-wallet card folds so the page fits a phone', () => {
    const narrow = () => vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
    afterEach(() => vi.unstubAllGlobals())

    it('is folded on a narrow screen while wallets are listed', () => {
      narrow()
      setup('/wallets')
      expect(within(screen.getByRole('main')).getByRole('group', { name: /connect a new wallet/i })).not.toHaveAttribute('open')
    })

    it('stays open on a narrow screen when no wallet was found', () => {
      narrow()
      setup('/wallets', [])
      expect(within(screen.getByRole('main')).getByRole('group', { name: /connect a new wallet/i })).toHaveAttribute('open')
    })

    it('is open on a wide screen', () => {
      setup('/wallets')
      expect(within(screen.getByRole('main')).getByRole('group', { name: /connect a new wallet/i })).toHaveAttribute('open')
    })
  })

  it('a connected wallet shows its address and a Disconnect that asks first; the others wait', async () => {
    const { user, adapter, pending } = setup('/wallets')
    const main = within(screen.getByRole('main'))
    await user.click(main.getAllByRole('button', { name: 'Connect' })[0]!)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /connect lace/i }))
    await act(async () => pending.resolve({ address: ADDR, networkId: 0 }))
    expect(await main.findByText(/connected · preprod/i)).toBeInTheDocument()
    expect(main.getByRole('button', { name: 'Connect' })).toBeDisabled()
    await user.click(main.getByRole('button', { name: 'Disconnect' }))
    expect(screen.getByRole('dialog', { name: /disconnect wallet\?/i })).toBeInTheDocument()
  })
})

describe('App: wallet flow', () => {
  it('detects wallets and offers them in the menu', async () => {
    const { user, avatar } = setup()
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
    await user.click(avatar())
    expect(screen.getByRole('menuitem', { name: /connect lace/i })).toBeInTheDocument()
  })

  it('without any wallet it says so', () => {
    const { avatar } = setup('/', [])
    expect(avatar()).toHaveAccessibleName(/no wallet found/i)
  })

  it('wallet extensions that inject late are picked up', async () => {
    vi.useFakeTimers()
    const names: string[] = []
    const adapter: WalletAdapter = { detect: () => [...names], connect: () => new Promise(() => {}) }
    render(
      <MemoryRouter>
        <App adapter={adapter} api={fakeApi()} claimEngine={idleEngine} sponsorEngine={idleSponsor} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: /no wallet found/i })).toBeInTheDocument()
    names.push('lace')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(screen.getByRole('button', { name: /wallet not connected/i })).toBeInTheDocument()
  })

  it('Connect asks first: nothing happens until the dialog is confirmed', async () => {
    const { user, avatar, adapter } = setup()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    const dialog = screen.getByRole('dialog', { name: /connect lace\?/i })
    expect(dialog).toHaveTextContent(/preprod account only/i)
    expect(adapter.connect).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(adapter.connect).not.toHaveBeenCalled()
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
  })

  it('Escape in the dialog cancels', async () => {
    const { user, avatar, adapter } = setup()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    screen.getByRole('dialog').dispatchEvent(new Event('close'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(adapter.connect).not.toHaveBeenCalled()
  })

  it('confirming connects: connecting, then connected on preprod', async () => {
    const { user, avatar, adapter, pending } = setup()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    await user.click(screen.getByRole('button', { name: /^connect lace$/i }))
    expect(adapter.connect).toHaveBeenCalledWith('lace')
    expect(avatar()).toHaveAccessibleName(/connecting lace/i)
    await act(async () => pending.resolve({ address: ADDR, networkId: 0 }))
    expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i)
    await user.click(avatar())
    expect(screen.getByRole('menu').parentElement).toHaveTextContent('addr_test1qp…h24nga')
  })

  it('a wallet on another network is flagged and never shows an address', async () => {
    const { user, avatar, pending } = setup()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect eternl/i }))
    await user.click(screen.getByRole('button', { name: /^connect eternl$/i }))
    await act(async () => pending.resolve({ address: 'addr1qxyz', networkId: 1 }))
    expect(avatar()).toHaveAccessibleName(/wrong network/i)
    expect(document.body).not.toHaveTextContent('addr1qxyz')
  })

  it('a refused connection goes back to disconnected', async () => {
    const { user, avatar, pending } = setup()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    await user.click(screen.getByRole('button', { name: /^connect lace$/i }))
    await act(async () => pending.reject(new Error('user declined')))
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
    expect(document.body).not.toHaveTextContent('user declined')
  })

  it('Disconnect asks first and then forgets the session', async () => {
    const { user, avatar, pending } = setup()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    await user.click(screen.getByRole('button', { name: /^connect lace$/i }))
    await act(async () => pending.resolve({ address: ADDR, networkId: 0 }))

    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /disconnect wallet/i }))
    const dialog = screen.getByRole('dialog', { name: /disconnect wallet\?/i })
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }))
    expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i)

    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /disconnect wallet/i }))
    await user.click(screen.getByRole('button', { name: /^disconnect$/i }))
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
  })

  it('copy address writes the full address to the clipboard', async () => {
    const { user, avatar, pending } = setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    await user.click(screen.getByRole('button', { name: /^connect lace$/i }))
    await act(async () => pending.resolve({ address: ADDR, networkId: 0 }))
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /copy address/i }))
    expect(writeText).toHaveBeenCalledWith(ADDR)
  })
})

describe('App: theme', () => {
  it('toggles the theme, applies it to <html> and remembers it', async () => {
    const { user, avatar } = setup()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitemcheckbox', { name: /dark theme/i }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('theme')).toBe('dark')
    expect(screen.getByRole('menuitemcheckbox', { name: /dark theme/i })).toBeChecked()
    await user.click(screen.getByRole('menuitemcheckbox', { name: /dark theme/i }))
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('starts from the remembered theme', () => {
    localStorage.setItem('theme', 'dark')
    setup()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('ignores a corrupted remembered value', () => {
    localStorage.setItem('theme', 'purple')
    setup()
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })
})
