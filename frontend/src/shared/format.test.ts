import { describe, expect, it } from 'vitest'
import { assetLabel, formatAda, formatAsset, formatAssets, formatDateUtc, formatDuration, formatQuantity, formatRelative, formatUnit, shorten, walletLabel } from './format'

describe('shorten', () => {
  const addr = 'addr_test1qp2fh9xqmd9hxs3y8w9m4jjsq2ssjqp83dqsqnx4w5n5m7h24nga'
  it('keeps the head and the tail around an ellipsis', () => {
    expect(shorten(addr, 12, 6)).toBe('addr_test1qp…h24nga')
    expect(shorten(addr, 8, 4)).toBe('addr_tes…4nga')
  })
  it('returns short values untouched', () => {
    expect(shorten('abcdef', 4, 4)).toBe('abcdef')
  })
})

describe('walletLabel', () => {
  it('uses the known display names and capitalises the rest', () => {
    expect(walletLabel('lace')).toBe('Lace')
    expect(walletLabel('eternl')).toBe('Eternl')
    expect(walletLabel('nami')).toBe('Nami')
  })
})

describe('amounts', () => {
  it('groups thousands in token quantities, big ones included', () => {
    expect(formatQuantity('0')).toBe('0')
    expect(formatQuantity('1200')).toBe('1,200')
    expect(formatQuantity('45000000000000000000')).toBe('45,000,000,000,000,000,000')
  })
  it('shows lovelace as ADA without trailing zeros', () => {
    expect(formatAda('0')).toBe('0 ADA')
    expect(formatAda('2000000')).toBe('2 ADA')
    expect(formatAda('500000')).toBe('0.5 ADA')
    expect(formatAda('1')).toBe('0.000001 ADA')
    expect(formatAda('11000000')).toBe('11 ADA')
    expect(formatAda('1234567890')).toBe('1,234.56789 ADA')
  })
  it('names an asset from its hex when it is plain text, else from the hex itself', () => {
    expect(assetLabel('5644524f50')).toBe('VDROP')
    expect(assetLabel('')).toBe('(unnamed)')
    expect(assetLabel('00ff00ff')).toBe('00ff00ff')
    expect(assetLabel('6162206364')).toBe('ab cd')
    expect(assetLabel('ab'.repeat(32))).toBe('abababab…abab')
    expect(assetLabel('7a')).toBe('z')
  })
  it('formats an asset as quantity and name', () => {
    expect(formatAsset({ policy: 'aa', name: '5644524f50', total: '4700' })).toBe('4,700 VDROP')
  })
  it('lists several assets, or says there is nothing', () => {
    const a = { policy: 'aa', name: '41', total: '1' }
    const b = { policy: 'bb', name: '42', total: '2000' }
    expect(formatAssets([a, b])).toBe('1 A, 2,000 B')
    expect(formatAssets([])).toBe('Nothing')
  })
})

describe('time', () => {
  const at = Date.UTC(2026, 11, 20, 16, 58, 36, 599)
  it('prints a UTC date', () => {
    expect(formatDateUtc(at)).toBe('20 Dec 2026, 16:58 UTC')
    expect(formatDateUtc(Date.UTC(2026, 0, 5, 3, 7))).toBe('5 Jan 2026, 03:07 UTC')
  })
  it('prints durations in the biggest exact unit', () => {
    expect(formatDuration(86_400_000)).toBe('1 day')
    expect(formatDuration(30 * 86_400_000)).toBe('30 days')
    expect(formatDuration(3 * 3_600_000)).toBe('3 hours')
    expect(formatDuration(3_600_000)).toBe('1 hour')
    expect(formatDuration(600_000)).toBe('10 minutes')
    expect(formatDuration(90 * 3_600_000)).toBe('90 hours')
    expect(formatDuration(1500)).toBe('1.5 seconds')
  })
  it('says how far away a moment is', () => {
    const now = at
    expect(formatRelative(now + 6 * 86_400_000 + 3_600_000, now)).toBe('in 6 days')
    expect(formatRelative(now + 5 * 3_600_000, now)).toBe('in 5 hours')
    expect(formatRelative(now + 150_000, now)).toBe('in 2 minutes')
    expect(formatRelative(now + 10_000, now)).toBe('in less than a minute')
    expect(formatRelative(now - 10_000, now)).toBe('less than a minute ago')
    expect(formatRelative(now - 2 * 86_400_000, now)).toBe('2 days ago')
    expect(formatRelative(now + 86_400_000, now)).toBe('in 1 day')
  })
})

describe('formatUnit', () => {
  it('writes lovelace as ADA and a native unit by its readable name', () => {
    expect(formatUnit('lovelace', '4000000')).toBe('4 ADA')
    expect(formatUnit(`${'17'.repeat(28)}5644524f50`, '1000')).toBe('1,000 VDROP')
  })
})
