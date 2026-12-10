import { z } from 'zod'

// The contract is spec/api.md. Unknown fields are ignored; wrong shapes are rejected at the border.
const hex = z.string().regex(/^([0-9a-f]{2})*$/)
const hash = z.string().regex(/^[0-9a-f]{56}$/)
const amount = z.string().regex(/^\d+$/)
const count = z.number().int().nonnegative()
const credential = z.string().regex(/^(key|script):[0-9a-f]{56}$/)
const address = z.string().regex(/^addr_test1[0-9a-z]+$/)

const asset = z.object({ policy: hex, name: hex, total: amount })
const balance = z.object({ lovelace: amount, assets: z.array(asset) })
const outRef = z.object({ txHash: z.string().regex(/^[0-9a-f]{64}$/), outputIndex: count })

export const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  network: z.literal('preprod'),
  tipSlot: count,
  nowMs: count,
})

export const statusSchema = z.enum(['open', 'closed', 'swept', 'out-of-sync'])

export const summarySchema = z.object({
  policyId: hash,
  address,
  status: statusSchema,
  claimDeadlineMs: count,
  leavesTotal: count,
  leavesClaimed: count,
  balance,
})

export const campaignsSchema = z.object({ campaigns: z.array(summarySchema) })

export const campaignSchema = summarySchema.extend({
  ref: z.object({ tokenName: hex, seed: outRef }),
  deps: z.object({
    vestingScriptHash: hash,
    settingsPolicy: hash,
    settingsTokenName: hex,
    maxCreationFee: amount,
    maxClaimFee: amount,
  }),
  datum: z
    .object({
      root: hex,
      authority: credential,
      durationMs: count,
      graceMs: count,
      claimDeadlineMs: count,
      maxRangeWidthMs: count,
      reserve: amount,
      allocated: z.array(asset),
      leaves: count,
      maxClaimsPerTx: count,
    })
    .optional(),
  settings: z.object({ creationFee: amount, claimFee: amount, feeAddress: address }),
  vestingAddress: address,
  scriptRef: outRef.nullable(),
})

export const allocationSchema = z.object({
  policyId: hash,
  beneficiary: credential,
  bundle: z.array(asset),
  claimed: z.boolean(),
})

export const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) })

export type Health = z.infer<typeof healthSchema>
export type Status = z.infer<typeof statusSchema>
export type Summary = z.infer<typeof summarySchema>
export type Campaign = z.infer<typeof campaignSchema>
export type Allocation = z.infer<typeof allocationSchema>
export type Asset = z.infer<typeof asset>
