import { QueryClient } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import type { Api } from '../../shared/api/client'
import type { Position } from '../../shared/api/schemas'
import { BENEFICIARY, BENEFICIARY_ADDRESS, apiError, fakeApi, fixtures } from '../../test/fake-api'
import { controlledEngine, idleEngine, idleSponsor } from '../../test/fake-engine'
import { ClaimError } from '../claim/errors'
import type { WalletAdapter } from '../wallet/adapter'

// The page loads the list on demand: the first load, under a busy suite, would otherwise count against the first findBy.
beforeAll(() => import('./PositionsList'))

// 2026-12-11 20:41 UTC: the second fixture position (14:40 to 14:40 next day) has a quarter unlocked at 20:40, the first is long past its recovery date.
const NOW = Date.UTC(2026, 11, 11, 20, 41, 0)
const HASH = BENEFICIARY.slice('key:'.length)

function setup({ api = fakeApi(), connected = true, wallets = ['lace'], networkId = 0 }: { api?: Api; connected?: boolean; wallets?: string[]; networkId?: number } = {}) {
  const adapter: WalletAdapter = { detect: () => wallets, connect: vi.fn(async () => ({ address: BENEFICIARY_ADDRESS, networkId })) }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const user = userEvent.setup()
  if (connected) localStorage.setItem('vested-drops:wallet', 'lace')
  render(
    <MemoryRouter initialEntries={['/me']}>
      <App adapter={adapter} api={api} claimEngine={idleEngine} sponsorEngine={idleSponsor} queryClient={queryClient} />
    </MemoryRouter>,
  )
  return { api, user, main: () => within(screen.getByRole('main')) }
}

const manyPositions = (n: number): Position[] =>
  Array.from({ length: n }, (_, i) => ({ ...fixtures.positions.positions[1]!, utxo: { txHash: i.toString(16).padStart(64, '0'), outputIndex: 0 } }))

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('my positions', () => {
  it('asks to connect a wallet, with the button on the page, and does not ask the relayer anything', async () => {
    const { api, main } = setup({ connected: false })
    expect(await main().findByRole('heading', { name: /my positions/i })).toBeInTheDocument()
    expect(main().getByText(/connect your wallet/i)).toBeInTheDocument()
    expect(await main().findByRole('button', { name: /^connect lace$/i })).toBeInTheDocument()
    expect(api.positions).not.toHaveBeenCalled()
  })

  it('connects from the page, after the same confirmation as the menu, and then lists the positions', async () => {
    const { api, main, user } = setup({ connected: false })
    await user.click(await main().findByRole('button', { name: /^connect lace$/i }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^connect lace$/i }))
    expect(await main().findAllByRole('listitem')).toHaveLength(2)
    expect(api.positions).toHaveBeenCalledWith(HASH, { limit: 4, offset: 0 })
    expect(main().queryByRole('button', { name: /^connect lace$/i })).toBeNull()
  })

  it('offers a button per wallet found', async () => {
    const { main } = setup({ connected: false, wallets: ['lace', 'eternl'] })
    expect(await main().findByRole('button', { name: /^connect lace$/i })).toBeInTheDocument()
    expect(main().getByRole('button', { name: /^connect eternl$/i })).toBeInTheDocument()
  })

  it('says so when the browser has no wallet', async () => {
    const { main } = setup({ connected: false, wallets: [] })
    expect(await main().findByText(/no cardano wallet was found/i)).toBeInTheDocument()
    expect(main().queryByRole('button', { name: /connect/i })).toBeNull()
  })

  it('says so when the wallet is not on a preprod account', async () => {
    const { main, user } = setup({ connected: false, networkId: 1 })
    await user.click(await main().findByRole('button', { name: /^connect lace$/i }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^connect lace$/i }))
    expect(await main().findByText(/switch it to a preprod account/i)).toBeInTheDocument()
  })

  it('asks for the connected wallet\'s key hash, four at a time, and shows each position with what can be taken now', async () => {
    const { api, main } = setup()
    const rows = await main().findAllByRole('listitem')
    expect(api.positions).toHaveBeenCalledWith(HASH, { limit: 4, offset: 0 })
    expect(rows).toHaveLength(2)
    // fixture order: the most urgent recovery first; this one is past its end and its recovery date
    expect(rows[0]).toHaveTextContent('VDROP')
    expect(rows[0]).toHaveTextContent(/recoverable/i)
    expect(rows[0]).toHaveTextContent('1,000 VDROP')
    expect(rows[0]).toHaveTextContent('4 ADA')
    expect(rows[0]).toHaveTextContent('1 Jan 1970, 00:15 UTC')
    expect(rows[1]).toHaveTextContent(/vesting/i)
    expect(rows[1]).toHaveTextContent('250 VDROP')
    expect(rows[1]).toHaveTextContent('12 Dec 2026, 14:40 UTC')
    expect(rows[1]).toHaveTextContent('19 Dec 2026, 14:40 UTC')
    expect(main().getByText(/withdrawable as of 11 dec 2026, 20:40 utc/i)).toBeInTheDocument()
  })

  it('keeps the locker and the output behind a named fold and the recovery date in plain sight', async () => {
    const { main, user } = setup()
    const rows = await main().findAllByRole('listitem')
    const fold = within(rows[0]!).getByRole('group', { name: /details/i })
    expect(fold).toBeInTheDocument()
    expect(rows[0]).toHaveTextContent(/recover/i)
    await user.click(within(fold).getByText(/details/i))
    expect(fold).toHaveTextContent(fixtures.positions.positions[0]!.utxo.txHash.slice(0, 8))
  })

  it('names the withdraw button and the details of each position by its output, so two positions of one token can be told apart', async () => {
    const api = fakeApi({ positions: vi.fn(async () => ({ positions: manyPositions(2), total: 2, limit: 4, offset: 0, truncated: false })) })
    const { main } = setup({ api })
    await main().findAllByRole('listitem')
    for (const output of ['00000000…000000#0', '00000000…000001#0']) {
      expect(main().getByRole('button', { name: `Withdraw from this VDROP position ${output}` })).toBeInTheDocument()
      expect(main().getByRole('group', { name: `Details of VDROP position ${output}` })).toBeInTheDocument()
    }
  })

  it('pages: the next four are the next offset, and the counter says where it is', async () => {
    const all = manyPositions(9)
    const api = fakeApi({ positions: vi.fn(async (_h, { limit = 50, offset = 0 } = {}) => ({ positions: all.slice(offset, offset + limit), total: 9, limit, offset, truncated: false })) })
    const { main, user } = setup({ api })
    await main().findAllByRole('listitem')
    expect(main().getByText('1–4 of 9')).toBeInTheDocument()
    await user.click(main().getByRole('button', { name: /next/i }))
    expect(await main().findByText('5–8 of 9')).toBeInTheDocument()
    expect(api.positions).toHaveBeenLastCalledWith(HASH, { limit: 4, offset: 4 })
  })

  it('says there is nothing when the wallet has no positions', async () => {
    const api = fakeApi({ positions: vi.fn(async () => ({ ...fixtures.positions, positions: [], total: 0 })) })
    const { main } = setup({ api })
    expect(await main().findByText(/no vesting positions/i)).toBeInTheDocument()
  })

  it('does not say "none" when the read was cut short', async () => {
    const api = fakeApi({ positions: vi.fn(async () => ({ ...fixtures.positions, positions: [], total: 0, truncated: true })) })
    const { main } = setup({ api })
    expect(await main().findByText(/may not show every position/i)).toBeInTheDocument()
    expect(main().queryByText(/no vesting positions/i)).not.toBeInTheDocument()
  })

  it('offers a retry when the relayer fails', async () => {
    const positions = vi.fn().mockRejectedValueOnce(apiError('UPSTREAM_UNAVAILABLE', 502)).mockResolvedValue(fixtures.positions)
    const { main, user } = setup({ api: fakeApi({ positions }) })
    await user.click(await main().findByRole('button', { name: /try again/i }))
    expect(await main().findAllByRole('listitem')).toHaveLength(2)
  })
})

describe('withdrawing from a position', () => {
  const setupWithEngine = (api: Api = fakeApi()) => {
    const control = controlledEngine()
    const adapter: WalletAdapter = { detect: () => ['lace'], connect: vi.fn(async () => ({ address: BENEFICIARY_ADDRESS, networkId: 0 })) }
    localStorage.setItem('vested-drops:wallet', 'lace')
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/me']}>
        <App adapter={adapter} api={api} claimEngine={control.engine} sponsorEngine={idleSponsor} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })} />
      </MemoryRouter>,
    )
    return { api, control, user, main: () => within(screen.getByRole('main')) }
  }
  const second = fixtures.positions.positions[1]!

  it('offers a withdraw only where something can be taken and the beneficiary is a key', async () => {
    const [first] = fixtures.positions.positions
    const notStarted = { ...second, startMs: NOW + 3_600_000, endMs: NOW + 7_200_000 }
    const forScript = { ...first!, utxo: { txHash: 'ee'.repeat(32), outputIndex: 1 }, beneficiary: { kind: 'script' as const, hash: first!.beneficiary.hash } }
    const api = fakeApi({ positions: vi.fn(async () => ({ ...fixtures.positions, positions: [first!, notStarted, forScript], total: 3 })) })
    const { main } = setupWithEngine(api)
    const rows = await main().findAllByRole('listitem')
    expect(within(rows[0]!).getByRole('button', { name: /^withdraw/i })).toBeInTheDocument()
    expect(within(rows[1]!).queryByRole('button', { name: /^withdraw/i })).toBeNull()
    expect(within(rows[2]!).queryByRole('button', { name: /^withdraw/i })).toBeNull()
  })

  it('asks for confirmation with the amount and the reference time, and sends the engine what was shown', async () => {
    const { main, control, user } = setupWithEngine()
    const row = (await main().findAllByRole('listitem'))[1]!
    await user.click(within(row).getByRole('button', { name: /^withdraw/i }))
    const dialog = within(screen.getByRole('dialog', { name: /withdraw/i }))
    expect(dialog.getByText('250 VDROP')).toBeInTheDocument()
    expect(dialog.getByText(/11 Dec 2026, 20:40 UTC/)).toBeInTheDocument()
    expect(dialog.getByText(/irreversible/i)).toBeInTheDocument()
    expect(control.engine.withdraw).not.toHaveBeenCalled()
    await user.click(dialog.getByRole('button', { name: /withdraw 250 vdrop/i }))
    expect(control.engine.withdraw).toHaveBeenCalledWith(
      { utxo: second.utxo, beneficiary: second.beneficiary.hash, atMs: Date.UTC(2026, 11, 11, 20, 40, 0), shown: [{ unit: second.vesting[0]!.unit, quantity: '250' }] },
      expect.any(Function),
    )
  })

  it('says confirmed only when the engine does, then asks the relayer again', async () => {
    const { main, control, user, api } = setupWithEngine()
    const row = (await main().findAllByRole('listitem'))[1]!
    await user.click(within(row).getByRole('button', { name: /^withdraw/i }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: /withdraw 250 vdrop/i }))
    await control.stage('awaiting-signature')
    expect(dialog.getByText(/waiting for your signature/i)).toBeInTheDocument()
    expect(dialog.queryByText(/withdrawal confirmed/i)).toBeNull()
    await control.stage('confirming')
    await control.succeed('ab'.repeat(32))
    expect(await dialog.findByText(/withdrawal confirmed/i)).toBeInTheDocument()
    const calls = vi.mocked(api.positions).mock.calls.length
    await user.click(dialog.getByRole('button', { name: /done/i }))
    await vi.waitFor(() => expect(vi.mocked(api.positions).mock.calls.length).toBeGreaterThan(calls))
  })

  it('shows why it failed, and lets the user try again when that can help', async () => {
    const { main, control, user } = setupWithEngine()
    const row = (await main().findAllByRole('listitem'))[1]!
    await user.click(within(row).getByRole('button', { name: /^withdraw/i }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: /withdraw 250 vdrop/i }))
    await control.fail(new ClaimError('rejected-by-user'))
    expect(await dialog.findByText(/signature rejected/i)).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })
})
