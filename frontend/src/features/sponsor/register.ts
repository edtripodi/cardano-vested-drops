import { ApiError, type Api } from '../../shared/api/client'

/** The relayer reads the chain from an indexer that may be a few seconds behind the transaction. */
export const REGISTER_TRIES = 12
export const REGISTER_WAIT_MS = 5000

/**
 * Hand the relayer the campaign file once the chain shows the campaign. While the relayer's indexer
 * has not caught up it answers `CAMPAIGN_MISMATCH`; that, and only that, is asked again.
 */
export async function registerCampaign(api: Api, file: unknown, sleep: (ms: number) => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await api.register(file)
      return
    } catch (error) {
      const lagging = error instanceof ApiError && error.code === 'CAMPAIGN_MISMATCH'
      if (!lagging || attempt >= REGISTER_TRIES) throw error
      await sleep(REGISTER_WAIT_MS)
    }
  }
}
