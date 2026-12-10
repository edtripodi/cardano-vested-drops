import { describe, expect, it } from 'vitest'
import { shorten, walletLabel } from './format'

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
