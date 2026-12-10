import { describe, expect, it, vi } from 'vitest'
import allocationClaimed from '../../../../spec/api-fixtures/allocation-claimed.json'
import allocation from '../../../../spec/api-fixtures/allocation.json'
import campaign from '../../../../spec/api-fixtures/campaign.json'
import campaigns from '../../../../spec/api-fixtures/campaigns.json'
import notFound from '../../../../spec/api-fixtures/error-not-found.json'
import outOfSync from '../../../../spec/api-fixtures/error-out-of-sync.json'
import claimPlan from '../../../../spec/api-fixtures/claim-plan.json'
import health from '../../../../spec/api-fixtures/health.json'
import { ApiError, createApi } from './client'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const apiWith = (respond: (url: string) => Response | Promise<Response>) => {
  const fetchFn = vi.fn((input: RequestInfo | URL) => Promise.resolve(respond(String(input))))
  return { api: createApi({ baseUrl: '/v1', fetch: fetchFn as unknown as typeof fetch }), fetchFn }
}

const POLICY = campaign.policyId
const CRED = allocation.beneficiary

describe('api client: valid responses', () => {
  it('reads health', async () => {
    const { api, fetchFn } = apiWith(() => json(health))
    expect(await api.health()).toEqual(health)
    expect(fetchFn.mock.calls[0]?.[0]).toBe('/v1/health')
  })

  it('reads the campaign list', async () => {
    const { api } = apiWith(() => json(campaigns))
    const list = await api.campaigns()
    expect(list).toHaveLength(2)
    expect(list[0]?.status).toBe('open')
    expect(list[0]?.balance.assets[0]?.total).toBe('4700')
  })

  it('reads a campaign detail and keeps amounts as strings', async () => {
    const { api, fetchFn } = apiWith(() => json(campaign))
    const detail = await api.campaign(POLICY)
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`/v1/campaigns/${POLICY}`)
    expect(detail.settings.claimFee).toBe('500000')
    expect(detail.datum?.leaves).toBe(3)
    expect(detail.scriptRef?.outputIndex).toBe(0)
  })

  it('accepts a swept campaign without datum', async () => {
    const swept = { ...campaign, status: 'swept' } as Record<string, unknown>
    delete swept.datum
    const { api } = apiWith(() => json(swept))
    expect((await api.campaign(POLICY)).datum).toBeUndefined()
  })

  it('reads an allocation, claimed or not', async () => {
    const { api, fetchFn } = apiWith((url) => json(url.endsWith(encodeURIComponent(CRED)) ? allocation : allocationClaimed))
    expect((await api.allocation(POLICY, CRED)).claimed).toBe(false)
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`/v1/campaigns/${POLICY}/allocations/${encodeURIComponent(CRED)}`)
    expect((await api.allocation(POLICY, 'key:x')).claimed).toBe(true)
  })

  it('ignores unknown fields (spec §2)', async () => {
    const { api } = apiWith(() => json({ ...health, extra: { nested: 1 } }))
    expect((await api.health()).status).toBe('ok')
  })
})

describe('api client: claim plan', () => {
  it('reads the plan and asks for each beneficiary as its own query parameter', async () => {
    const { api, fetchFn } = apiWith(() => json(claimPlan))
    const plan = await api.claimPlan(POLICY, [CRED, 'script:' + 'ab'.repeat(28)])
    expect(plan.nextRoot).toBe(claimPlan.nextRoot)
    expect(plan.items).toHaveLength(claimPlan.items.length)
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      `/v1/campaigns/${POLICY}/claim-plan?beneficiary=key%3A${CRED.slice(4)}&beneficiary=script%3A${'ab'.repeat(28)}`,
    )
  })

  const badPlans: [string, (p: typeof claimPlan) => unknown][] = [
    ['an unknown proof step type', (p) => ({ ...p, items: [{ ...p.items[0], proof: [{ type: 'twig', skip: 0 }] }, ...p.items.slice(1)] })],
    ['a fork without its neighbour', (p) => ({ ...p, items: [{ ...p.items[0], proof: [{ type: 'fork', skip: 0 }] }] })],
    ['a utxo without its input', (p) => ({ ...p, utxo: { output: p.utxo.output } })],
    ['a quantity as a number', (p) => ({ ...p, utxo: { ...p.utxo, output: { ...p.utxo.output, amount: [{ unit: 'lovelace', quantity: 5 }] } } })],
    ['a root that is not hex', (p) => ({ ...p, root: 'zz' })],
    ['no settings utxo', (p) => ({ ...p, settings: { ...p.settings, utxo: undefined } })],
  ]
  it.each(badPlans)('rejects %s', async (_name, make) => {
    const { api } = apiWith(() => json(make(claimPlan)))
    expect(await api.claimPlan(POLICY, [CRED]).catch((e) => e)).toMatchObject({ code: 'BAD_RESPONSE' })
  })

  it('passes the relayer errors through', async () => {
    const { api } = apiWith(() => json({ error: { code: 'ALLOCATION_ALREADY_CLAIMED', message: 'x' } }, 409))
    expect(await api.claimPlan(POLICY, [CRED]).catch((e) => e)).toMatchObject({ code: 'ALLOCATION_ALREADY_CLAIMED', status: 409 })
  })
})

describe('api client: errors', () => {
  it('maps an error body to ApiError with code, status and message', async () => {
    const { api } = apiWith(() => json(notFound, 404))
    const error = await api.campaign(POLICY).catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ code: 'CAMPAIGN_NOT_FOUND', status: 404, message: notFound.error.message })
  })

  it('keeps TREE_OUT_OF_SYNC (503) distinct', async () => {
    const { api } = apiWith(() => json(outOfSync, 503))
    expect(await api.allocation(POLICY, CRED).catch((e) => e)).toMatchObject({ code: 'TREE_OUT_OF_SYNC', status: 503 })
  })

  it('uses UNKNOWN for a failing response that is not an error body', async () => {
    const { api } = apiWith(() => new Response('<html>bad gateway</html>', { status: 502 }))
    expect(await api.health().catch((e) => e)).toMatchObject({ code: 'UNKNOWN', status: 502 })
  })

  it('uses NETWORK when the request itself fails', async () => {
    const api = createApi({ baseUrl: '/v1', fetch: (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch })
    const error = await api.health().catch((e) => e)
    expect(error).toMatchObject({ code: 'NETWORK', status: 0 })
    expect(error.message).not.toContain('Failed to fetch')
  })

  it('uses BAD_RESPONSE when a 200 does not match the contract', async () => {
    const { api } = apiWith(() => json({ ...health, tipSlot: 'soon' }))
    expect(await api.health().catch((e) => e)).toMatchObject({ code: 'BAD_RESPONSE' })
  })

  it('uses BAD_RESPONSE for a body that is not JSON', async () => {
    const { api } = apiWith(() => new Response('nope', { status: 200 }))
    expect(await api.health().catch((e) => e)).toMatchObject({ code: 'BAD_RESPONSE' })
  })
})

describe('api client: adulterated fixtures are rejected at the border', () => {
  const bad: [string, () => unknown, (api: ReturnType<typeof createApi>) => Promise<unknown>][] = [
    ['amount as a JSON number', () => ({ campaigns: [{ ...campaigns.campaigns[0], leavesTotal: '3' }] }), (a) => a.campaigns()],
    ['unknown status', () => ({ campaigns: [{ ...campaigns.campaigns[0], status: 'paused' }] }), (a) => a.campaigns()],
    ['lovelace as a number', () => ({ ...campaign, balance: { lovelace: 11000000, assets: [] } }), (a) => a.campaign(POLICY)],
    ['asset total with a sign', () => ({ ...campaign, balance: { lovelace: '1', assets: [{ policy: 'aa', name: '', total: '-5' }] } }), (a) => a.campaign(POLICY)],
    ['uppercase hex policy', () => ({ ...campaign, policyId: campaign.policyId.toUpperCase() }), (a) => a.campaign(POLICY)],
    ['credential without a prefix', () => ({ ...allocation, beneficiary: 'eeee' }), (a) => a.allocation(POLICY, CRED)],
    ['claimed as a string', () => ({ ...allocation, claimed: 'false' }), (a) => a.allocation(POLICY, CRED)],
    ['missing settings', () => ({ ...campaign, settings: undefined }), (a) => a.campaign(POLICY)],
    ['mainnet address', () => ({ ...campaign, address: 'addr1qxyz' }), (a) => a.campaign(POLICY)],
  ]
  it.each(bad)('%s', async (_name, body, call) => {
    const { api } = apiWith(() => json(body()))
    expect(await call(api).catch((e) => e)).toMatchObject({ code: 'BAD_RESPONSE' })
  })
})

describe('api client: URLs', () => {
  it('honours an absolute base URL', async () => {
    const fetchFn = vi.fn((_input: RequestInfo | URL) => Promise.resolve(json(health)))
    await createApi({ baseUrl: 'https://relayer.example.org/v1', fetch: fetchFn as unknown as typeof fetch }).health()
    expect(fetchFn.mock.calls[0]?.[0]).toBe('https://relayer.example.org/v1/health')
  })

  it('does not let a path segment escape its route', async () => {
    const { api, fetchFn } = apiWith(() => json(campaign))
    await api.campaign('../health').catch(() => undefined)
    expect(fetchFn.mock.calls[0]?.[0]).toBe('/v1/campaigns/..%2Fhealth')
  })
})
