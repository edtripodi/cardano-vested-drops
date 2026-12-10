import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from './config'

describe('loadConfig', () => {
  it('uses same-origin /v1 and preprod by default', () => {
    expect(loadConfig({})).toEqual({ relayerUrl: '/v1', network: 'preprod' })
  })

  it('treats blank values as unset', () => {
    expect(loadConfig({ VITE_RELAYER_URL: '', VITE_NETWORK: '' })).toEqual({ relayerUrl: '/v1', network: 'preprod' })
  })

  it('accepts an absolute relayer URL and strips trailing slashes', () => {
    expect(loadConfig({ VITE_RELAYER_URL: 'https://relayer.example.org/v1//' }).relayerUrl).toBe('https://relayer.example.org/v1')
  })

  it('accepts a same-origin path', () => {
    expect(loadConfig({ VITE_RELAYER_URL: '/api/v1' }).relayerUrl).toBe('/api/v1')
  })

  it.each(['mainnet', 'preview', 'Preprod'])('rejects network %s: this app runs on preprod only', (network) => {
    expect(() => loadConfig({ VITE_NETWORK: network })).toThrow(ConfigError)
  })

  it.each(['not a url', 'javascript:alert(1)', 'ftp://relayer.example.org', 'http://user:pw@relayer.example.org'])(
    'rejects the relayer URL %s',
    (url) => {
      expect(() => loadConfig({ VITE_RELAYER_URL: url })).toThrow(ConfigError)
    },
  )

  it('names the variable and never echoes its value', () => {
    try {
      loadConfig({ VITE_RELAYER_URL: 'http://user:s3cret@relayer.example.org' })
      expect.unreachable()
    } catch (error) {
      expect((error as Error).message).toContain('VITE_RELAYER_URL')
      expect((error as Error).message).not.toContain('s3cret')
    }
  })
})
