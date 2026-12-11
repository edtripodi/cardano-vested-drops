import type { ZodType } from 'zod'
import { allocationSchema, campaignSchema, campaignsSchema, claimPlanSchema, deploymentSchema, errorSchema, healthSchema, positionsSchema, summarySchema } from './schemas'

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

export type ListQuery = { limit?: number; offset?: number; q?: string }

function listQueryString({ limit, offset, q }: ListQuery): string {
  const params = new URLSearchParams()
  if (limit !== undefined) params.set('limit', String(limit))
  if (offset !== undefined) params.set('offset', String(offset))
  if (q !== undefined && q.trim() !== '') params.set('q', q.trim())
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

export function createApi({ baseUrl, fetch: fetchFn = (...args) => globalThis.fetch(...args) }: Options) {
  const base = baseUrl.replace(/\/+$/, '')
  const seg = encodeURIComponent

  async function request<T>(path: string, schema: ZodType<T>, init?: { json: unknown }): Promise<T> {
    let response: Response
    try {
      response = await fetchFn(
        `${base}${path}`,
        init === undefined
          ? { headers: { accept: 'application/json' } }
          : { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(init.json) },
      )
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

  const get = <T,>(path: string, schema: ZodType<T>) => request(path, schema)

  return {
    health: () => get('/health', healthSchema),
    /** One page of the campaigns the relayer lists; the relayer pages and searches, not the browser. */
    campaigns: (query: ListQuery = {}) => get(`/campaigns${listQueryString(query)}`, campaignsSchema),
    campaign: (policyId: string) => get(`/campaigns/${seg(policyId)}`, campaignSchema),
    allocation: (policyId: string, beneficiary: string) =>
      get(`/campaigns/${seg(policyId)}/allocations/${seg(beneficiary)}`, allocationSchema),
    /** What a sponsor needs to build a campaign of this deployment; `NOT_FOUND` when the relayer takes no registrations. */
    deployment: () => get('/deployment', deploymentSchema),
    /** Hands the relayer the leaves of a campaign that is already on the chain; it checks them against the chain. */
    register: (file: unknown) => request('/campaigns', summarySchema, { json: file }),
    /** One page of the vesting positions of a payment-key hash, most urgent recovery first; the chain's word, nothing computed from the clock. */
    positions: (beneficiary: string, { limit, offset }: Pick<ListQuery, 'limit' | 'offset'> = {}) =>
      get(`/positions/${seg(beneficiary)}${listQueryString({ limit, offset })}`, positionsSchema),
    claimPlan: (policyId: string, beneficiaries: readonly string[]) =>
      get(
        `/campaigns/${seg(policyId)}/claim-plan?${beneficiaries.map((b) => `beneficiary=${seg(b)}`).join('&')}`,
        claimPlanSchema,
      ),
  }
}

export type Api = ReturnType<typeof createApi>
