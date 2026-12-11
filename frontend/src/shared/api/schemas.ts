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
  chain: z.enum(['proxy', 'koios']),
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

export const campaignsSchema = z.object({ campaigns: z.array(summarySchema), totalCampaigns: count, limit: count, offset: count })

const refSchema = z.object({ tokenName: hex, seed: outRef })
const depsSchema = z.object({
  vestingScriptHash: hash,
  settingsPolicy: hash,
  settingsTokenName: hex,
  maxCreationFee: amount,
  maxClaimFee: amount,
})
const datumSchema = z.object({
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
const settingsSchema = z.object({ creationFee: amount, claimFee: amount, feeAddress: address })
const utxoSchema = z.object({
  input: outRef,
  output: z.object({
    address,
    amount: z.array(z.object({ unit: z.string().regex(/^(lovelace|([0-9a-f]{2})+)$/), quantity: amount })),
    plutusData: hex.optional(),
    scriptHash: hex.optional(),
  }),
})
const proofStep = z.discriminatedUnion('type', [
  z.object({ type: z.literal('branch'), skip: count, neighbors: hex }),
  z.object({ type: z.literal('fork'), skip: count, neighbor: z.object({ nibble: count, prefix: hex, root: hex }) }),
  z.object({ type: z.literal('leaf'), skip: count, neighbor: z.object({ key: hex, value: hex }) }),
])

export const campaignSchema = summarySchema.extend({
  ref: refSchema,
  deps: depsSchema,
  datum: datumSchema.optional(),
  settings: settingsSchema,
  vestingAddress: address,
  scriptRef: outRef.nullable(),
})

export const claimPlanSchema = z.object({
  policyId: hash,
  address,
  ref: refSchema,
  deps: depsSchema,
  root: hex,
  nextRoot: hex,
  utxo: utxoSchema,
  datum: datumSchema,
  settings: settingsSchema.extend({ utxo: utxoSchema }),
  scriptUtxo: utxoSchema.nullable(),
  items: z.array(z.object({ beneficiary: credential, bundle: z.array(asset), proof: z.array(proofStep) })),
})

export const deploymentSchema = z.object({
  deps: depsSchema,
  settings: settingsSchema.extend({ utxo: utxoSchema }),
  vestingAddress: address,
  limits: z.object({ maxLeaves: count }),
})

export const allocationSchema = z.object({
  policyId: hash,
  beneficiary: credential,
  bundle: z.array(asset),
  claimed: z.boolean(),
})

const unit = z.string().regex(/^(lovelace|([0-9a-f]{2}){28,})$/)
const holder = z.object({ kind: z.enum(['key', 'script']), hash: hash })

export const positionSchema = z.object({
  utxo: outRef,
  value: z.array(z.object({ unit, quantity: amount })),
  vesting: z.array(z.object({ unit, total: amount })),
  beneficiary: holder,
  locker: holder,
  startMs: count,
  endMs: count,
  recoveryMs: count,
})

export const positionsSchema = z.object({
  positions: z.array(positionSchema),
  total: count,
  limit: count,
  offset: count,
  truncated: z.boolean(),
})

export const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) })

export type Health = z.infer<typeof healthSchema>
export type Status = z.infer<typeof statusSchema>
export type Summary = z.infer<typeof summarySchema>
export type CampaignPage = z.infer<typeof campaignsSchema>
export type Campaign = z.infer<typeof campaignSchema>
export type ClaimPlan = z.infer<typeof claimPlanSchema>
export type Deployment = z.infer<typeof deploymentSchema>
export type Allocation = z.infer<typeof allocationSchema>
export type Position = z.infer<typeof positionSchema>
export type PositionPage = z.infer<typeof positionsSchema>
export type Asset = z.infer<typeof asset>
