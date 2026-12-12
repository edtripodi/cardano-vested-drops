import allocationClaimed from '../../../spec/api-fixtures/allocation-claimed.json'
import allocation from '../../../spec/api-fixtures/allocation.json'
import campaign from '../../../spec/api-fixtures/campaign.json'
import claimPlanJson from '../../../spec/api-fixtures/claim-plan.json'
import campaigns from '../../../spec/api-fixtures/campaigns.json'
import deployment from '../../../spec/api-fixtures/deployment.json'
import positionsJson from '../../../spec/api-fixtures/positions.json'
import { vi } from 'vitest'
import type { Api, ListQuery } from '../shared/api/client'
import { ApiError } from '../shared/api/client'
import { campaignSchema, campaignsSchema, allocationSchema, claimPlanSchema, deploymentSchema, positionsSchema } from '../shared/api/schemas'
import { keyAddress } from '../shared/cardano/test-address'

export const fixtures = {
  campaigns: campaignsSchema.parse(campaigns).campaigns,
  campaign: campaignSchema.parse(campaign),
  allocation: allocationSchema.parse(allocation),
  claimed: allocationSchema.parse(allocationClaimed),
  claimPlan: claimPlanSchema.parse(claimPlanJson),
  deployment: deploymentSchema.parse(deployment),
  positions: positionsSchema.parse(positionsJson),
}

/** A preprod address whose payment credential is the fixture beneficiary's. */
export const BENEFICIARY_ADDRESS = keyAddress(allocation.beneficiary.slice('key:'.length))
export const BENEFICIARY = allocation.beneficiary
export const POLICY = campaign.policyId

/** What the relayer answers for a list query: policy ID order, filtered by `q` on the ID and on the names of the assets. */
export function pageOf(all: typeof fixtures.campaigns, { limit = 20, offset = 0, q = '' }: ListQuery = {}) {
  const wanted = q.trim().toLowerCase()
  const text = (c: (typeof all)[number]) =>
    [c.policyId, ...c.balance.assets.map((a) => Buffer.from(a.name, 'hex').toString('utf8'))].join('\n').toLowerCase()
  const matching = [...all].sort((a, b) => (a.policyId < b.policyId ? -1 : 1)).filter((c) => wanted === '' || text(c).includes(wanted))
  return { campaigns: matching.slice(offset, offset + limit), totalCampaigns: matching.length, limit, offset }
}

/** An `Api` that answers from the fixtures; every method is a spy and can be overridden. */
export function fakeApi(overrides: Partial<Api> = {}): Api {
  return {
    health: vi.fn(async () => ({ status: 'ok' as const, network: 'preprod' as const, chain: 'proxy' as const, tipSlot: 1, nowMs: 1 })),
    campaigns: vi.fn(async (query?: ListQuery) => pageOf(fixtures.campaigns, query)),
    campaign: vi.fn(async () => fixtures.campaign),
    allocation: vi.fn(async () => fixtures.allocation),
    claimPlan: vi.fn(async () => fixtures.claimPlan),
    deployment: vi.fn(async () => fixtures.deployment),
    positions: vi.fn(async () => fixtures.positions),
    register: vi.fn(async () => fixtures.campaigns[0]!),
    ...overrides,
  }
}

export const apiError = (code: string, status: number) => new ApiError(code, status, `${code} message`)
