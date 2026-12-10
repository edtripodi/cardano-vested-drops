import allocationClaimed from '../../../spec/api-fixtures/allocation-claimed.json'
import allocation from '../../../spec/api-fixtures/allocation.json'
import campaign from '../../../spec/api-fixtures/campaign.json'
import campaigns from '../../../spec/api-fixtures/campaigns.json'
import { vi } from 'vitest'
import type { Api } from '../shared/api/client'
import { ApiError } from '../shared/api/client'
import { campaignSchema, campaignsSchema, allocationSchema } from '../shared/api/schemas'
import { keyAddress } from '../shared/cardano/test-address'

export const fixtures = {
  campaigns: campaignsSchema.parse(campaigns).campaigns,
  campaign: campaignSchema.parse(campaign),
  allocation: allocationSchema.parse(allocation),
  claimed: allocationSchema.parse(allocationClaimed),
}

/** A preprod address whose payment credential is the fixture beneficiary's. */
export const BENEFICIARY_ADDRESS = keyAddress(allocation.beneficiary.slice('key:'.length))
export const BENEFICIARY = allocation.beneficiary
export const POLICY = campaign.policyId

/** An `Api` that answers from the fixtures; every method is a spy and can be overridden. */
export function fakeApi(overrides: Partial<Api> = {}): Api {
  return {
    health: vi.fn(async () => ({ status: 'ok' as const, network: 'preprod' as const, tipSlot: 1, nowMs: 1 })),
    campaigns: vi.fn(async () => fixtures.campaigns),
    campaign: vi.fn(async () => fixtures.campaign),
    allocation: vi.fn(async () => fixtures.allocation),
    ...overrides,
  }
}

export const apiError = (code: string, status: number) => new ApiError(code, status, `${code} message`)
