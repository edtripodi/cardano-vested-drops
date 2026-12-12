import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './app/App'
import type { WalletAdapter } from './features/wallet/adapter'
import { BENEFICIARY_ADDRESS, POLICY, fakeApi } from './test/fake-api'
import { idleEngine, idleSponsor } from './test/fake-engine'

// The page loads the list on demand: the first load, under a busy suite, would otherwise count against the first findBy.
beforeAll(() => import('./features/positions/PositionsList'))

// What jsdom can judge: the structure of the page (names, roles, ARIA references, headings, landmarks).
// Contrast and anything that needs layout are not judged here: scripts/a11y-scan.mjs runs those in a real browser.
const RULES: axe.RunOptions = { rules: { 'color-contrast': { enabled: false } } }

const NOW = Date.UTC(2026, 11, 11, 20, 41, 0)

// A modal dialog leaves the rest of the page inert in a browser, and jsdom does not: so `onlyDialog` checks the dialog by itself.
type Scenario = { name: string; route: string; ready: () => Promise<unknown>; act?: (user: ReturnType<typeof userEvent.setup>) => Promise<unknown>; onlyDialog?: boolean }

const loaded = () => waitFor(() => expect(document.querySelector('.skeleton')).toBeNull())

const SCENARIOS: Scenario[] = [
  { name: 'the campaign list', route: '/', ready: () => screen.findAllByRole('link', { name: /campaign|drop/i }) },
  { name: 'a campaign', route: `/c/${POLICY}`, ready: async () => (await screen.findByRole('heading', { level: 1 }), loaded()) },
  { name: 'the claim dialog', route: `/c/${POLICY}/claim`, ready: () => screen.findByRole('dialog'), onlyDialog: true },
  { name: 'the test-campaign dialog', route: '/sponsor/new', ready: () => screen.findByRole('dialog'), onlyDialog: true },
  { name: 'my positions', route: '/me', ready: () => screen.findAllByRole('listitem') },
  {
    name: 'the withdraw dialog',
    route: '/me',
    onlyDialog: true,
    ready: () => screen.findAllByRole('listitem'),
    act: async (user) => {
      await user.click((await screen.findAllByRole('button', { name: /^withdraw from this/i }))[0]!)
      await screen.findByRole('dialog')
    },
  },
  { name: 'the wallets page', route: '/wallets', ready: () => screen.findByRole('heading', { level: 1, name: /wallets/i }) },
  { name: 'a page that does not exist', route: '/nowhere', ready: () => screen.findByRole('heading', { level: 1 }) },
  {
    name: 'the account menu, open',
    route: '/',
    ready: () => screen.findAllByRole('link', { name: /campaign|drop/i }),
    act: async (user) => {
      await user.click(screen.getByRole('button', { name: /account menu/i }))
      await screen.findByRole('menu')
    },
  },
]

function renderAt(route: string) {
  const adapter: WalletAdapter = { detect: () => ['lace', 'eternl'], connect: vi.fn(async () => ({ address: BENEFICIARY_ADDRESS, networkId: 0 })) }
  localStorage.setItem('vested-drops:wallet', 'lace')
  render(
    <MemoryRouter initialEntries={[route]}>
      <App adapter={adapter} api={fakeApi()} claimEngine={idleEngine} sponsorEngine={idleSponsor} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })} />
    </MemoryRouter>,
  )
}

/** The rule and the node of each violation, which is what a person needs to find it. */
async function violationsIn(root: Element = document.body) {
  const result = await axe.run(root, RULES)
  return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`))
}

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('accessibility rules that do not need a browser', () => {
  it('reports what it is there to catch', async () => {
    const broken = document.createElement('div')
    broken.innerHTML = '<main><button></button><img src="x.png"><button aria-controls="nothing-here" aria-haspopup="menu">Menu</button></main>'
    document.body.append(broken)
    const found = await violationsIn(broken)
    broken.remove()
    expect(found.map((f) => f.split(':')[0])).toEqual(expect.arrayContaining(['button-name', 'image-alt']))
  })

  it.each(SCENARIOS)('finds no violation in $name', async ({ route, ready, act, onlyDialog }) => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    renderAt(route)
    await ready()
    if (act) await act(user)
    expect(await violationsIn(onlyDialog ? screen.getByRole('dialog') : document.body)).toEqual([])
  })

  it('says what each scenario is before it is checked, so an empty page cannot pass', async () => {
    renderAt('/me')
    const list = await screen.findAllByRole('listitem')
    expect(within(list[0]!).getByRole('heading', { level: 2 })).toHaveTextContent(/vdrop/i)
  })
})
