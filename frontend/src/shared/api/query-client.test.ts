import { describe, expect, it } from 'vitest'
import { ApiError } from './client'
import { shouldRetry } from './query-client'

describe('shouldRetry', () => {
  it('does not repeat a request the server rejected as a client error', () => {
    expect(shouldRetry(0, new ApiError('CAMPAIGN_NOT_FOUND', 404, 'x'))).toBe(false)
    expect(shouldRetry(0, new ApiError('RATE_LIMITED', 429, 'x'))).toBe(false)
  })
  it('retries network and server failures, twice at most', () => {
    expect(shouldRetry(0, new ApiError('NETWORK', 0, 'x'))).toBe(true)
    expect(shouldRetry(1, new ApiError('TREE_OUT_OF_SYNC', 503, 'x'))).toBe(true)
    expect(shouldRetry(2, new ApiError('TREE_OUT_OF_SYNC', 503, 'x'))).toBe(false)
    expect(shouldRetry(0, new Error('boom'))).toBe(true)
  })
})
