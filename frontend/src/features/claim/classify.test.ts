import { describe, expect, it } from 'vitest'
import { ApiError } from '../../shared/api/client'
import { classify } from './classify'
import { ClaimError } from './errors'

const coded = (code: string) => Object.assign(new Error('provider says: https://secret.example/key'), { code })

describe('classify', () => {
  it.each([
    ['SIGN_DECLINED', 'rejected-by-user'],
    ['INSUFFICIENT_FUNDS', 'insufficient-funds'],
    ['REJECTED', 'stale-plan'],
    ['SIGNER_FAILED', 'unknown'],
    ['UNRESOLVED', 'unknown'],
  ])('Mesh %s is %s', (code, reason) => {
    expect(classify(coded(code)).reason).toBe(reason)
  })

  it.each([
    ['ALLOCATION_ALREADY_CLAIMED', 'already-claimed'],
    ['CAMPAIGN_NOT_OPEN', 'too-late'],
    ['ALLOCATION_NOT_FOUND', 'invalid-plan'],
    ['TREE_OUT_OF_SYNC', 'unavailable'],
    ['UPSTREAM_UNAVAILABLE', 'unavailable'],
    ['NETWORK', 'unavailable'],
    ['BAD_RESPONSE', 'unknown'],
  ])('relayer %s is %s', (code, reason) => {
    expect(classify(new ApiError(code, 409, 'x')).reason).toBe(reason)
  })

  describe('a wallet submit refused for inputs the chain does not have', () => {
    const submitFailed = (cause: unknown) => Object.assign(new Error('x'), { code: 'SUBMIT_FAILED', cause })

    it.each([
      ['a message', new Error('ConwayMempoolFailure "All inputs are spent. Transaction has probably already been included"')],
      ['the CIP-30 info', { code: 2, info: 'All inputs are spent.' }],
      ['a nested cause', new Error('wrapped', { cause: new Error('all inputs are spent') })],
      ['a string', 'All inputs are spent'],
      [
        'the ledger rule, as Lace relayed it (2026-12-11, preprod)',
        { code: 2, info: 'BAD_REQUEST ({"error":"Bad Request","message":"{\\"error\\":[\\"ConwayUtxowFailure (UtxoFailure (BadInputsUTxO (NonEmptySet (fromList [TxIn (TxId {unTxId = SafeHash \\\\\\"00\\\\\\"}) (TxIx {unTxIx = 2})]))))\\"]}"})' },
      ],
    ])('is wallet-out-of-sync, from %s', (_, cause) => {
      const failure = classify(submitFailed(cause))
      expect(failure.reason).toBe('wallet-out-of-sync')
      expect(failure.code).toBeUndefined()
      expect(JSON.stringify(failure)).not.toMatch(/inputs/i)
    })

    it('stays unknown, with its code, for any other cause or none', () => {
      for (const cause of [new Error('timeout'), undefined, null, { info: 'refused' }]) {
        const failure = classify(submitFailed(cause))
        expect(failure.reason).toBe('unknown')
        expect(failure.code).toBe('SUBMIT_FAILED')
      }
    })

    it('does not read the text of an error that is not a failed submit', () => {
      expect(classify(Object.assign(new Error('all inputs are spent'), { code: 'REJECTED' })).reason).toBe('stale-plan')
    })
  })

  it('keeps a ClaimError as it is, hash included', () => {
    const original = new ClaimError('not-confirmed', 'ab')
    expect(classify(original)).toBe(original)
  })

  it('never carries the original message', () => {
    expect(classify(coded('REJECTED')).message).not.toMatch(/secret/)
    expect(classify(new Error('boom')).reason).toBe('unknown')
    expect(classify('text').reason).toBe('unknown')
    expect(classify(null).reason).toBe('unknown')
  })

  it('keeps the code of an unclassified error, only when it looks like a code, never the message', () => {
    const coded = classify(Object.assign(new Error('secret detail 4d3a'), { code: 'OUTPUT_BELOW_MIN_COIN' }))
    expect(coded.reason).toBe('unknown')
    expect(coded.code).toBe('OUTPUT_BELOW_MIN_COIN')
    expect(JSON.stringify(coded)).not.toContain('secret')
    expect(classify(Object.assign(new Error('x'), { code: 'has spaces and \n lines' })).code).toBeUndefined()
    expect(classify(Object.assign(new Error('x'), { code: 'A'.repeat(60) })).code).toBeUndefined()
    expect(classify(new Error('boom')).code).toBeUndefined()
    expect(classify(Object.assign(new Error('x'), { code: 'SIGN_DECLINED' })).code).toBeUndefined()
  })
})
