import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import { fakeApi } from '../../test/fake-api'
import { idleEngine, idleSponsor } from '../../test/fake-engine'
import type { WalletAdapter } from './adapter'

const ADDR = 'addr_test1qp2fh9xqmd9hxs3y8w9m4jjsq2ssjqp83dqsqnx4w5n5m7h24nga'
const KEY = 'vested-drops:wallet'

function setup(options: { detect?: () => string[]; connect?: WalletAdapter['connect'] } = {}) {
  const adapter: WalletAdapter = {
    detect: vi.fn(options.detect ?? (() => ['lace', 'eternl'])),
    connect: vi.fn(options.connect ?? (async () => ({ address: ADDR, networkId: 0 }))),
  }
  const user = userEvent.setup()
  const view = () =>
    render(
      <MemoryRouter>
        <App adapter={adapter} api={fakeApi()} claimEngine={idleEngine} sponsorEngine={idleSponsor} />
      </MemoryRouter>,
    )
  const avatar = () => screen.getByRole('button', { name: /account menu/i })
  return { adapter, user, view, avatar }
}

beforeEach(() => localStorage.clear())

// Lace answers `isEnabled() === false` after every reload, yet `enable()` then answers without asking
// when the site is already authorized. So the app does not ask first: it enables the remembered wallet.
describe('wallet: the session survives a reload', () => {
  it('remembers only the name of the wallet, once it connected', async () => {
    const { user, view, avatar } = setup()
    view()
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /connect lace/i }))
    await user.click(screen.getByRole('button', { name: /^connect lace$/i }))
    await waitFor(() => expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i))
    expect(localStorage.getItem(KEY)).toBe('lace')
    expect(JSON.stringify(localStorage)).not.toContain(ADDR)
  })

  it('enables the remembered wallet by itself on load, with no click and no dialog', async () => {
    localStorage.setItem(KEY, 'lace')
    const { adapter, view, avatar } = setup()
    view()
    await waitFor(() => expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i))
    expect(adapter.connect).toHaveBeenCalledTimes(1)
    expect(adapter.connect).toHaveBeenCalledWith('lace')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a wallet that refuses goes back to disconnected and is forgotten, so it is not asked again', async () => {
    localStorage.setItem(KEY, 'lace')
    const { view, avatar } = setup({
      connect: async () => {
        throw new Error('declined')
      },
    })
    view()
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
    expect(document.body).not.toHaveTextContent('declined')
  })

  it('waits for an extension that injects late', async () => {
    localStorage.setItem(KEY, 'lace')
    let injected = false
    setTimeout(() => (injected = true), 300)
    const { adapter, view, avatar } = setup({ detect: () => (injected ? ['lace'] : []) })
    view()
    expect(adapter.connect).not.toHaveBeenCalled()
    await waitFor(() => expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i), { timeout: 3000 })
  })

  it('ignores a remembered wallet that is not there', async () => {
    localStorage.setItem(KEY, 'not-a-wallet')
    const { adapter, view, avatar } = setup()
    view()
    await act(async () => {})
    expect(adapter.connect).not.toHaveBeenCalled()
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
  })

  it('without a remembered wallet nothing is asked of any wallet', async () => {
    const { adapter, view } = setup()
    view()
    await act(async () => {})
    expect(adapter.connect).not.toHaveBeenCalled()
  })

  it('disconnecting forgets it, so the next load starts disconnected', async () => {
    localStorage.setItem(KEY, 'lace')
    const { adapter, user, view, avatar } = setup()
    const first = view()
    await waitFor(() => expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i))
    await user.click(avatar())
    await user.click(screen.getByRole('menuitem', { name: /disconnect wallet/i }))
    await user.click(screen.getByRole('button', { name: /^disconnect$/i }))
    expect(localStorage.getItem(KEY)).toBeNull()
    first.unmount()
    vi.mocked(adapter.connect).mockClear()
    view()
    await act(async () => {})
    expect(adapter.connect).not.toHaveBeenCalled()
  })

  it('works without storage (blocked cookies)', async () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { view, avatar } = setup()
    view()
    await act(async () => {})
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
    spy.mockRestore()
  })
})
