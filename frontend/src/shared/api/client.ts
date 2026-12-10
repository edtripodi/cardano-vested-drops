import type { ZodType } from 'zod'
import { allocationSchema, campaignSchema, campaignsSchema, claimPlanSchema, errorSchema, healthSchema } from './schemas'

export class ApiError extends Error {
  constructor(
    /** A code of spec/api.md §5, or NETWORK, BAD_RESPONSE or UNKNOWN. */
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

type Options = { baseUrl: string; fetch?: typeof fetch }

export function createApi({ baseUrl, fetch: fetchFn = (...args) => globalThis.fetch(...args) }: Options) {
  const base = baseUrl.replace(/\/+$/, '')
  const seg = encodeURIComponent

  async function get<T>(path: string, schema: ZodType<T>): Promise<T> {
    let response: Response
    try {
      response = await fetchFn(`${base}${path}`, { headers: { accept: 'application/json' } })
    } catch {
      throw new ApiError('NETWORK', 0, 'Could not reach the server.')
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    if (!response.ok) {
      const parsed = errorSchema.safeParse(body)
      if (parsed.success) throw new ApiError(parsed.data.error.code, response.status, parsed.data.error.message)
      throw new ApiError('UNKNOWN', response.status, `Unexpected server error (${response.status}).`)
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) throw new ApiError('BAD_RESPONSE', response.status, 'The server sent an unexpected response.')
    return parsed.data
  }

  return {
    health: () => get('/health', healthSchema),
    campaigns: async () => (await get('/campaigns', campaignsSchema)).campaigns,
    campaign: (policyId: string) => get(`/campaigns/${seg(policyId)}`, campaignSchema),
    allocation: (policyId: string, beneficiary: string) =>
      get(`/campaigns/${seg(policyId)}/allocations/${seg(beneficiary)}`, allocationSchema),
    claimPlan: (policyId: string, beneficiaries: readonly string[]) =>
      get(
        `/campaigns/${seg(policyId)}/claim-plan?${beneficiaries.map((b) => `beneficiary=${seg(b)}`).join('&')}`,
        claimPlanSchema,
      ),
  }
}

export type Api = ReturnType<typeof createApi>
