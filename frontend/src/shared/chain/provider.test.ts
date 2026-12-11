import { describe, expect, it } from 'vitest'

import { chainProvider } from './provider'

class FakeKoios {
  _axiosInstance = { defaults: { headers: { Authorization: 'Bearer undefined', Accept: 'application/json' } as Record<string, string> } }
  constructor(readonly url: string) {}
}
class FakeBlockfrost {
  constructor(readonly url: string) {}
}
const mesh = { KoiosProvider: FakeKoios, BlockfrostProvider: FakeBlockfrost } as never

describe('chainProvider', () => {
  it('builds Blockfrost requests against the relayer when its provider speaks Blockfrost', () => {
    const provider = chainProvider(mesh, { chain: 'proxy', chainUrl: '/v1/chain' }) as unknown as FakeBlockfrost
    expect(provider).toBeInstanceOf(FakeBlockfrost)
    expect(provider.url).toBe(`${window.location.origin}/v1/chain`)
  })

  it('builds Koios requests against the relayer, not against Koios, and without a bearer token', () => {
    const provider = chainProvider(mesh, { chain: 'koios', chainUrl: '/v1/chain' }) as unknown as FakeKoios
    expect(provider).toBeInstanceOf(FakeKoios)
    expect(provider.url).toBe(`${window.location.origin}/v1/chain`)
    expect(provider._axiosInstance.defaults.headers).toEqual({ Accept: 'application/json' })
  })

  it('keeps an absolute relayer address and drops a trailing slash', () => {
    const provider = chainProvider(mesh, { chain: 'koios', chainUrl: 'http://127.0.0.1:8787/v1/chain/' }) as unknown as FakeKoios
    expect(provider.url).toBe('http://127.0.0.1:8787/v1/chain')
  })

  it('refuses to go on when the Mesh provider no longer exposes the header it must clear', () => {
    class Opaque {
      constructor(readonly url: string) {}
    }
    expect(() => chainProvider({ KoiosProvider: Opaque, BlockfrostProvider: FakeBlockfrost } as never, { chain: 'koios', chainUrl: '/v1/chain' })).toThrow(/Unsupported @meshsdk\/provider/)
  })
})
