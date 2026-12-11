export class ConfigError extends Error {
  constructor(variable: string, problem: string) {
    super(`${variable}: ${problem}`)
    this.name = 'ConfigError'
  }
}

export type Config = { relayerUrl: string; network: 'preprod' }

type Env = Record<string, string | undefined>

const DEFAULT_RELAYER = '/v1'

function relayerUrl(raw: string | undefined): string {
  const value = raw?.trim()
  if (!value) return DEFAULT_RELAYER
  const trimmed = value.replace(/\/+$/, '')
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed || DEFAULT_RELAYER
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new ConfigError('VITE_RELAYER_URL', 'must be an http(s) URL or a path starting with "/"')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError('VITE_RELAYER_URL', 'must use http or https')
  }
  if (url.username || url.password) throw new ConfigError('VITE_RELAYER_URL', 'must not contain credentials')
  return trimmed
}

/** Reads and validates the build-time settings. Messages name the variable, never its value. */
export function loadConfig(env: Env): Config {
  const network = env.VITE_NETWORK?.trim() || 'preprod'
  if (network !== 'preprod') throw new ConfigError('VITE_NETWORK', 'this app runs on preprod only')
  return { relayerUrl: relayerUrl(env.VITE_RELAYER_URL), network }
}
