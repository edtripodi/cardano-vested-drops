import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { WalletState } from '../features/wallet/wallet-reducer'
import { AccountMenu, menuKeyAction } from './AccountMenu'

const ADDR = 'addr_test1qp2fh9xqmd9hxs3y8w9m4jjsq2ssjqp83dqsqnx4w5n5m7h24nga'
const states: Record<string, WalletState> = {
  unavailable: { status: 'unavailable', available: [] },
  disconnected: { status: 'disconnected', available: ['lace', 'eternl'] },
  connecting: { status: 'connecting', name: 'lace', available: ['lace', 'eternl'] },
  connected: { status: 'connected', name: 'lace', address: ADDR, available: ['lace', 'eternl'] },
  'wrong-network': { status: 'wrong-network', name: 'lace', available: ['lace', 'eternl'] },
}

function setup(wallet: WalletState, extra: Partial<Parameters<typeof AccountMenu>[0]> = {}) {
  const props = {
    wallet,
    theme: 'light' as const,
    campaignsCurrent: true,
    positionsCurrent: false,
    walletsCurrent: false,
    onConnect: vi.fn(),
    onDisconnect: vi.fn(),
    onCopy: vi.fn(),
    onToggleTheme: vi.fn(),
    ...extra,
  }
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <AccountMenu {...props} />
    </MemoryRouter>,
  )
  return { props, user, button: screen.getByRole('button', { name: /account menu/i }) }
}

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
const items = () => menuItems().map((e) => e.textContent ?? '')

describe('AccountMenu: the avatar', () => {
  it.each([
    ['unavailable', 'no wallet found'],
    ['disconnected', 'wallet not connected'],
    ['connecting', 'connecting Lace'],
    ['connected', 'Lace connected on preprod'],
    ['wrong-network', 'wrong network'],
  ])('%s: the label says %s and the menu starts closed', (key, text) => {
    const { button } = setup(states[key]!)
    expect(button).toHaveAccessibleName(new RegExp(text, 'i'))
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows the wallet initial when connected, and the name of the button contains the wallet it stands for', () => {
    const { button } = setup(states.connected!)
    expect(button).toHaveTextContent('L')
    expect(button).toHaveAccessibleName(/\bLace\b/)
  })

  it('points at the menu with aria-controls only while the menu is on the page', async () => {
    const { button, user } = setup(states.connected!)
    expect(button).not.toHaveAttribute('aria-controls')
    await user.click(button)
    const id = button.getAttribute('aria-controls')
    expect(id).toBeTruthy()
    expect(document.getElementById(id!)).toContainElement(screen.getByRole('menu'))
  })
})

describe('AccountMenu: contents per wallet state', () => {
  const expected: Record<string, string[]> = {
    unavailable: ['Campaigns', 'My positions', 'Wallets', 'Dark theme'],
    disconnected: ['Connect Lace', 'Connect Eternl', 'Campaigns', 'My positions', 'Wallets', 'Dark theme'],
    connecting: ['Campaigns', 'My positions', 'Wallets', 'Dark theme'],
    connected: ['Copy address', 'Disconnect wallet', 'Campaigns', 'My positions', 'Wallets', 'Dark theme'],
    'wrong-network': ['Disconnect wallet', 'Campaigns', 'My positions', 'Wallets', 'Dark theme'],
  }
  it.each(Object.keys(expected))('%s', async (key) => {
    const { user, button } = setup(states[key]!)
    await user.click(button)
    const labels = items()
    expect(labels).toHaveLength(expected[key]!.length)
    expected[key]!.forEach((want) => expect(labels.some((l) => l.includes(want))).toBe(true))
  })

  it('links My positions to /me, and marks it as the current page when it is', async () => {
    const { user, button } = setup(states.connected!, { campaignsCurrent: false, positionsCurrent: true })
    await user.click(button)
    const link = screen.getByRole('menuitem', { name: /my positions/i })
    expect(link).toHaveAttribute('href', '/me')
    expect(link).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('menuitem', { name: /campaigns/i })).not.toHaveAttribute('aria-current')
  })

  it.each(Object.keys(states))('%s: Wallets is always reachable, and current on its own page', async (key) => {
    const { user, button } = setup(states[key]!, { walletsCurrent: true })
    await user.click(button)
    const link = screen.getByRole('menuitem', { name: /wallets/i })
    expect(link).toHaveAttribute('href', '/wallets')
    expect(link).toHaveAttribute('aria-current', 'page')
  })

  it.each(Object.keys(states))('%s: My positions is always reachable, the page itself asks for a wallet', async (key) => {
    const { user, button } = setup(states[key]!)
    await user.click(button)
    expect(screen.getByRole('menuitem', { name: /my positions/i })).toHaveAttribute('href', '/me')
  })

  it('shows the wallet, the network and the short address when connected', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    const menu = screen.getByRole('menu').parentElement!
    expect(menu).toHaveTextContent('Connected · preprod')
    expect(menu).toHaveTextContent('addr_test1qp…h24nga')
  })

  it('explains each non-connected state', async () => {
    for (const [key, text] of [
      ['unavailable', /install a cip-30 wallet/i],
      ['wrong-network', /switch your wallet to a preprod account/i],
      ['connecting', /approve the request in your wallet/i],
      ['disconnected', /connect a wallet to see your allocation/i],
    ] as const) {
      const { user, button } = setup(states[key]!)
      await user.click(button)
      expect(screen.getByRole('menu').parentElement).toHaveTextContent(text)
      document.body.innerHTML = ''
    }
  })
})

describe('AccountMenu: behaviour', () => {
  it('opens with a backdrop and focuses the first item', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(menuItems()[0]).toHaveFocus()
    expect(document.querySelector('[data-backdrop]')).not.toBeNull()
  })

  it('Escape closes it and returns the focus to the avatar', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveFocus()
  })

  it('a click on the backdrop closes it', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    await user.click(document.querySelector('[data-backdrop]')!)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('the avatar toggles it', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    await user.click(button)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('moves with the arrow keys, Home and End, wrapping around', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    const all = menuItems()
    await user.keyboard('{ArrowDown}')
    expect(all[1]).toHaveFocus()
    await user.keyboard('{End}')
    expect(all[all.length - 1]).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(all[0]).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(all[all.length - 1]).toHaveFocus()
    await user.keyboard('{Home}')
    expect(all[0]).toHaveFocus()
  })

  it('ArrowDown on the avatar opens it', async () => {
    const { user, button } = setup(states.connected!)
    button.focus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('Tab closes it', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    await user.tab()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('choosing Connect asks the parent to confirm and closes the menu', async () => {
    const { user, button, props } = setup(states.disconnected!)
    await user.click(button)
    await user.click(screen.getByRole('menuitem', { name: /connect eternl/i }))
    expect(props.onConnect).toHaveBeenCalledWith('eternl')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('choosing Disconnect asks the parent to confirm and closes the menu', async () => {
    const { user, button, props } = setup(states.connected!)
    await user.click(button)
    await user.click(screen.getByRole('menuitem', { name: /disconnect wallet/i }))
    expect(props.onDisconnect).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Copy address calls back and says so, keeping the menu open', async () => {
    const { user, button, props } = setup(states.connected!)
    await user.click(button)
    await user.click(screen.getByRole('menuitem', { name: /copy address/i }))
    expect(props.onCopy).toHaveBeenCalledOnce()
    expect(screen.getByRole('menuitem', { name: /copied/i })).toBeInTheDocument()
  })

  it('the theme item is a checkbox that keeps the menu open', async () => {
    const { user, button, props } = setup(states.connected!, { theme: 'dark' })
    await user.click(button)
    const theme = screen.getByRole('menuitemcheckbox', { name: /dark theme/i })
    expect(theme).toBeChecked()
    await user.click(theme)
    expect(props.onToggleTheme).toHaveBeenCalledOnce()
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('Campaigns is a link, current on the list and closing the menu on click', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    const link = screen.getByRole('menuitem', { name: /campaigns/i })
    expect(link).toHaveAttribute('href', '/')
    expect(link).toHaveAttribute('aria-current', 'page')
    await user.click(link)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it.each([
    ['My positions', '/me'],
    ['Wallets', '/wallets'],
  ])('%s is a link to %s and closes the menu on click', async (name, href) => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    const link = screen.getByRole('menuitem', { name })
    expect(link).toHaveAttribute('href', href)
    await user.click(link)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('ignores the keys it has no use for, in the menu and on the avatar', async () => {
    const { user, button } = setup(states.connected!)
    button.focus()
    await user.keyboard('a')
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(button)
    const first = menuItems()[0]!
    await user.keyboard('a')
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(first).toHaveFocus()
  })

  it('every menu item is a 2.75rem touch target by class', async () => {
    const { user, button } = setup(states.connected!)
    await user.click(button)
    menuItems().forEach((el) => expect(el).toHaveClass('menu-item'))
  })
})

describe('menuKeyAction', () => {
  it.each([
    ['Escape', 2, { close: 'refocus' }],
    ['Tab', 2, { close: 'keep' }],
    ['ArrowDown', 2, { focus: 3 }],
    ['ArrowUp', 2, { focus: 1 }],
    ['ArrowUp', -1, { focus: -1 }],
    ['Home', 2, { focus: 0 }],
    ['End', 2, { focus: -1 }],
    ['a', 2, null],
  ])('%s with the focus at %i does %j', (key, at, expected) => {
    expect(menuKeyAction(key, at)).toEqual(expected)
  })
})
