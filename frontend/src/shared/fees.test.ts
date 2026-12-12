import { claimFeeLovelace } from 'cardano-vested-drops-off-chain'
import { describe, expect, it } from 'vitest'

import { claimFeeShown } from './fees'

describe('claimFeeShown', () => {
  it('shows what the off-chain builder really pays for one leaf', () => {
    for (const fee of ['0', '500000', '1200000', '2000000']) {
      expect(claimFeeShown(fee)).toBe(claimFeeLovelace(BigInt(fee), 1).toString())
    }
  })
})
