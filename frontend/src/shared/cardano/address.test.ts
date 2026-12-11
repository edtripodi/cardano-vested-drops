import { describe, expect, it } from 'vitest'
import campaign from '../../../../spec/api-fixtures/campaign.json'
import allocation from '../../../../spec/api-fixtures/allocation.json'
import { bech32Encode, fromHex, keyAddress } from './test-address'
import { paymentCredential } from './address'

describe('paymentCredential', () => {
  it('reads the script hash of a real preprod script address (enterprise, script)', () => {
    expect(paymentCredential(campaign.address)).toBe(`script:${campaign.policyId}`)
    expect(paymentCredential(campaign.vestingAddress)).toBe(`script:${campaign.deps.vestingScriptHash}`)
  })

  it('reads the key hash of an enterprise key address', () => {
    const hash = allocation.beneficiary.slice('key:'.length)
    expect(paymentCredential(keyAddress(hash))).toBe(allocation.beneficiary)
  })

  it('reads the payment part of a base address (key, key)', () => {
    const pay = 'ab'.repeat(28)
    const stake = 'cd'.repeat(28)
    const bytes = fromHex(`00${pay}${stake}`)
    expect(paymentCredential(bech32Encode('addr_test', bytes))).toBe(`key:${pay}`)
  })

  it('tells a script payment part in a base address (script, key)', () => {
    const pay = 'ab'.repeat(28)
    const bytes = fromHex(`10${pay}${'cd'.repeat(28)}`)
    expect(paymentCredential(bech32Encode('addr_test', bytes))).toBe(`script:${pay}`)
  })

  it('rejects a bad checksum, mixed case, a wrong prefix and garbage', () => {
    const good = keyAddress('ab'.repeat(28))
    const last = good.slice(-1) === 'q' ? 'p' : 'q'
    expect(paymentCredential(good.slice(0, -1) + last)).toBeNull()
    expect(paymentCredential(good.toUpperCase().replace('ADDR_TEST1', 'addr_test1'))).toBeNull()
    expect(paymentCredential(good.replace('addr_test', 'addr'))).toBeNull()
    expect(paymentCredential('')).toBeNull()
    expect(paymentCredential('not an address')).toBeNull()
  })

  it('rejects mainnet addresses: this app is preprod only', () => {
    const bytes = fromHex(`61${'ab'.repeat(28)}`)
    expect(paymentCredential(bech32Encode('addr', bytes))).toBeNull()
  })

  it('rejects reward and pointer-less short payloads and a Byron header', () => {
    expect(paymentCredential(bech32Encode('addr_test', Uint8Array.from([0x60, 1, 2, 3])))).toBeNull()
    const byron = fromHex(`82${'ab'.repeat(28)}`)
    expect(paymentCredential(bech32Encode('addr_test', byron))).toBeNull()
    const reward = fromHex(`e0${'ab'.repeat(28)}`)
    expect(paymentCredential(bech32Encode('addr_test', reward))).toBeNull()
  })
})
