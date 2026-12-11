import { describe, expect, it, vi } from 'vitest'
import { apiError, fakeApi } from '../../test/fake-api'
import { REGISTER_TRIES, REGISTER_WAIT_MS, registerCampaign } from './register'

const file = { leaves: [] }

describe('registerCampaign', () => {
  it('registers at once when the relayer already sees the campaign', async () => {
    const api = fakeApi()
    const sleep = vi.fn(async () => {})
    await registerCampaign(api, file, sleep)
    expect(api.register).toHaveBeenCalledTimes(1)
    expect(api.register).toHaveBeenCalledWith(file)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('waits and asks again while the relayer lags behind the chain', async () => {
    const register = vi.fn().mockRejectedValueOnce(apiError('CAMPAIGN_MISMATCH', 422)).mockRejectedValueOnce(apiError('CAMPAIGN_MISMATCH', 422)).mockResolvedValue({})
    const sleep = vi.fn(async () => {})
    await registerCampaign(fakeApi({ register }), file, sleep)
    expect(register).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(REGISTER_WAIT_MS)
  })

  it('gives up after its tries, with the relayer’s own error', async () => {
    const register = vi.fn().mockRejectedValue(apiError('CAMPAIGN_MISMATCH', 422))
    const error = await registerCampaign(fakeApi({ register }), file, async () => {}).catch((e) => e)
    expect(register).toHaveBeenCalledTimes(REGISTER_TRIES)
    expect(error).toMatchObject({ code: 'CAMPAIGN_MISMATCH' })
  })

  it.each(['BAD_REQUEST', 'REGISTRY_FULL', 'PAYLOAD_TOO_LARGE', 'RATE_LIMITED', 'UPSTREAM_UNAVAILABLE', 'NETWORK'])('does not ask again after %s', async (code) => {
    const register = vi.fn().mockRejectedValue(apiError(code, 400))
    const sleep = vi.fn(async () => {})
    await registerCampaign(fakeApi({ register }), file, sleep).catch(() => undefined)
    expect(register).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })
})
