import { act, fireEvent, render, screen, within } from '@testing-library/react'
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

const pathOf = (el: Element) => el.querySelector('path')!.getAttribute('d')!
const openMenu = async (state: WalletState, extra: Parameters<typeof setup>[1] = {}) => {
  const made = setup(state, extra)
  await made.user.click(made.button)
  return made
}

describe('AccountMenu: what the avatar draws in each state', () => {
  it.each([
    ['connected', 'L', undefined, 'dot', 'M12 3l10 18H2z'],
    ['wrong-network', '', 'bad', 'dot bad', 'M12 3l10 18H2z'],
    ['connecting', '', 'neutral', null, 'M12 3a9 9 0 1 0 9 9'],
    ['unavailable', '', 'neutral', null, 'M3 7a2 2 0 0 1 2-2h13v4'],
    ['disconnected', '', 'neutral', null, 'M4 21a8 8 0 0 1 16 0'],
  ])('%s: face, icon and dot', (key, initial, faceClass, dot, icon) => {
    const { button } = setup(states[key]!)
    const face = button.querySelector('.face')!
    if (initial) {
      expect(face).toHaveTextContent(initial)
      expect(face.querySelector('svg')).toBeNull()
    } else {
      expect(pathOf(face)).toBe(icon)
    }
    expect(face.classList.contains('bad')).toBe(faceClass === 'bad')
    expect(face.classList.contains('neutral')).toBe(faceClass === 'neutral')
    const mark = button.querySelector('.dot')
    expect(mark?.className.trim() ?? null).toBe(dot)
  })

  it('the spinner of a connection under way spins', () => {
    const { button } = setup(states.connecting!)
    expect(button.querySelector('svg')).toHaveClass('spin')
  })

  it.each(Object.keys(states))('%s: only a connection under way is announced as a status', async (key) => {
    await openMenu(states[key]!)
    expect(screen.queryAllByRole('status')).toHaveLength(key === 'connecting' ? 1 : 0)
  })
})

describe('AccountMenu: the wallet items and what separates them', () => {
  const separators = () => document.querySelectorAll('[role="separator"]').length

  it.each([
    ['unavailable', 1],
    ['connecting', 1],
    ['wrong-network', 2],
    ['connected', 2],
    ['disconnected', 2],
  ])('%s: %i separators, one more when the wallet has something to offer', async (key, count) => {
    await openMenu(states[key]!)
    expect(separators()).toBe(count)
  })

  it('a wallet that is disconnected but has no wallet to connect offers nothing and adds no separator', async () => {
    await openMenu({ status: 'disconnected', available: [] })
    expect(separators()).toBe(1)
    expect(screen.queryByRole('menuitem', { name: /^connect/i })).toBeNull()
  })

  it('each wallet to connect shows its own initial', async () => {
    await openMenu(states.disconnected!)
    expect(screen.getByRole('menuitem', { name: /connect lace/i }).querySelector('.face')).toHaveTextContent('L')
    expect(screen.getByRole('menuitem', { name: /connect eternl/i }).querySelector('.face')).toHaveTextContent('E')
  })

  it('only Copy address carries the short address as a hint', async () => {
    await openMenu(states.connected!)
    expect(screen.getByRole('menuitem', { name: /copy address/i }).querySelector('.hint')).toHaveTextContent('addr_tes…4nga')
    expect(screen.getByRole('menuitem', { name: /disconnect wallet/i }).querySelector('.hint')).toBeNull()
  })

  it.each([
    ['dark', true],
    ['light', false],
  ] as const)('the %s theme item is %s-checked, with the tick only when it is on', async (theme, on) => {
    await openMenu(states.connected!, { theme })
    const item = screen.getByRole('menuitemcheckbox', { name: /dark theme/i })
    expect(item).toHaveAttribute('aria-checked', String(on))
    expect(item.querySelector('.menu-check') !== null).toBe(on)
  })

  it('Copied goes back to Copy address after a moment', async () => {
    vi.useFakeTimers()
    try {
      const { button } = setup(states.connected!)
      fireEvent.click(button)
      fireEvent.click(screen.getByRole('menuitem', { name: /copy address/i }))
      expect(screen.getByRole('menuitem', { name: /copied/i })).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(1499)
      })
      expect(screen.getByRole('menuitem', { name: /copied/i })).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(2)
      })
      expect(screen.getByRole('menuitem', { name: /copy address/i })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('AccountMenu: the focus after leaving the menu by a choice', () => {
  it('stays where the choice sent it, not on the avatar, after Connect and Disconnect', async () => {
    for (const [key, name] of [['disconnected', /connect lace/i], ['connected', /disconnect wallet/i]] as const) {
      const { user, button, props } = await openMenu(states[key]!)
      await user.click(screen.getByRole('menuitem', { name }))
      expect(screen.queryByRole('menu')).toBeNull()
      expect(button).not.toHaveFocus()
      expect(vi.mocked(props.onConnect).mock.calls.length + vi.mocked(props.onDisconnect).mock.calls.length).toBe(1)
      document.body.innerHTML = ''
    }
  })

  it.each(['Campaigns', 'My positions', 'Wallets'])('stays off the avatar after the link %s', async (name) => {
    const { user, button } = await openMenu(states.connected!)
    await user.click(screen.getByRole('menuitem', { name }))
    expect(button).not.toHaveFocus()
  })

  it('stays off the avatar after a click on the backdrop', async () => {
    const { user, button } = await openMenu(states.connected!)
    await user.click(document.querySelector('[data-backdrop]')!)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).not.toHaveFocus()
  })

  it('moves the focus to the first item when it opens', async () => {
    await openMenu(states.connected!)
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem')[0]).toHaveFocus()
  })
})
