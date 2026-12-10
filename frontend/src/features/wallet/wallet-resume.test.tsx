import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import { fakeApi } from '../../test/fake-api'
import { idleEngine } from '../../test/fake-engine'
import type { WalletAdapter } from './adapter'

const ADDR = 'addr_test1qp2fh9xqmd9hxs3y8w9m4jjsq2ssjqp83dqsqnx4w5n5m7h24nga'
const KEY = 'vested-drops:wallet'

function setup(options: { detect?: () => string[]; authorized?: boolean | Error; connect?: WalletAdapter['connect'] } = {}) {
  const adapter: WalletAdapter = {
    detect: vi.fn(options.detect ?? (() => ['lace', 'eternl'])),
    connect: vi.fn(options.connect ?? (async () => ({ address: ADDR, networkId: 0 }))),
    isAuthorized: vi.fn(async () => {
      if (options.authorized instanceof Error) throw options.authorized
      return options.authorized ?? true
    }),
  }
  const user = userEvent.setup()
  const view = () =>
    render(
      <MemoryRouter>
        <App adapter={adapter} api={fakeApi()} claimEngine={idleEngine} />
      </MemoryRouter>,
    )
  const avatar = () => screen.getByRole('button', { name: /account menu/i })
  return { adapter, user, view, avatar }
}

beforeEach(() => localStorage.clear())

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

  it('reconnects by itself, without asking again, a wallet the user already authorized', async () => {
    localStorage.setItem(KEY, 'lace')
    const { adapter, view, avatar } = setup()
    view()
    await waitFor(() => expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i))
    expect(adapter.isAuthorized).toHaveBeenCalledWith('lace')
    expect(adapter.connect).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not reconnect, and forgets it, when the wallet no longer authorizes this site', async () => {
    localStorage.setItem(KEY, 'lace')
    const { adapter, view, avatar } = setup({ authorized: false })
    view()
    await waitFor(() => expect(adapter.isAuthorized).toHaveBeenCalled())
    expect(adapter.connect).not.toHaveBeenCalled()
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
  })

  it('a failing check or a failing reconnection leaves it disconnected and forgotten', async () => {
    localStorage.setItem(KEY, 'lace')
    const failing = setup({ authorized: new Error('boom') })
    failing.view()
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
    expect(failing.adapter.connect).not.toHaveBeenCalled()
    expect(failing.avatar()).toHaveAccessibleName(/wallet not connected/i)
  })

  it('a refused reconnection goes back to disconnected and is forgotten', async () => {
    localStorage.setItem(KEY, 'lace')
    const { view, avatar } = setup({
      connect: async () => {
        throw new Error('declined')
      },
    })
    view()
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
  })

  it('waits for an extension that injects late', async () => {
    localStorage.setItem(KEY, 'lace')
    let injected = false
    setTimeout(() => (injected = true), 300)
    const { view, avatar } = setup({ detect: () => (injected ? ['lace'] : []) })
    view()
    expect(avatar()).not.toHaveAccessibleName(/connected on preprod/i)
    await waitFor(() => expect(avatar()).toHaveAccessibleName(/lace connected on preprod/i), { timeout: 3000 })
  })

  it('ignores a remembered wallet that is not there and does not ask the wallet anything', async () => {
    localStorage.setItem(KEY, 'not-a-wallet')
    const { adapter, view, avatar } = setup()
    view()
    await act(async () => {})
    expect(adapter.isAuthorized).not.toHaveBeenCalled()
    expect(adapter.connect).not.toHaveBeenCalled()
    expect(avatar()).toHaveAccessibleName(/wallet not connected/i)
  })

  it('without a remembered wallet nothing is asked', async () => {
    const { adapter, view } = setup()
    view()
    await act(async () => {})
    expect(adapter.isAuthorized).not.toHaveBeenCalled()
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
