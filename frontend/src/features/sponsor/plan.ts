import { z } from 'zod'

/** What a sponsor may choose; everything else of the test campaign is fixed here. */
export const LIMITS = {
  tokens: { min: 1, max: 1_000_000, default: 1000 },
  durationMinutes: { min: 1, max: 1440, default: 10 },
  windowDays: { min: 1, max: 30, default: 7 },
} as const

/** The validator's floors (spec/vested-drops.md §3.2) and the test campaign's fixed choices. */
export const FIXED = {
  /** Recovery period after the vesting ends. */
  graceMs: 600_000,
  /** The widest validity range a claim may use; a claim needs about 150 s. */
  maxRangeWidthMs: 600_000,
  /** ADA each claim leaves locked in its position (the validator's `min_reserve`). */
  reserveLovelace: 2_000_000n,
  /** ADA the campaign UTxO keeps on top of the reserves (`min_campaign_lovelace`). */
  minCampaignLovelace: 5_000_000n,
  /** The minted tokens' output and the transaction fees of the two signatures, rounded up. */
  marginLovelace: 3_000_000n,
  /** What claiming the allocation costs the wallet (the claim fee and the network fee), rounded up. */
  claimLovelace: 2_000_000n,
  maxClaimsPerTx: 12,
} as const

export type Params = { tokens: number; durationMinutes: number; windowDays: number }

export type FormField = keyof Params
export type FormErrors = Partial<Record<FormField, string>>

const integer = (text: string): number | null => (/^[0-9]{1,9}$/.test(text.trim()) ? Number(text.trim()) : null)

const LABELS: Record<FormField, string> = { tokens: 'Amount', durationMinutes: 'Vesting time', windowDays: 'Claim window' }

/** The form as the user typed it; a field is valid when it is a whole number inside its limits. */
export function validateForm(raw: Record<FormField, string>): { ok: true; params: Params } | { ok: false; errors: FormErrors } {
  const errors: FormErrors = {}
  const value = {} as Params
  for (const field of Object.keys(LIMITS) as FormField[]) {
    const { min, max } = LIMITS[field]
    const n = integer(raw[field])
    if (n === null || n < min || n > max) errors[field] = `${LABELS[field]}: a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`
    else value[field] = n
  }
  return Object.keys(errors).length === 0 ? { ok: true, params: value } : { ok: false, errors }
}

export const defaultForm = (): Record<FormField, string> => ({
  tokens: String(LIMITS.tokens.default),
  durationMinutes: String(LIMITS.durationMinutes.default),
  windowDays: String(LIMITS.windowDays.default),
})

/**
 * About how much ADA the wallet needs to create the campaign and claim it: the campaign's funds, its
 * reserve, the creation fee, the claim and a margin. Measured on a devnet: 9.75 ADA to mint and create and
 * 1.80 ADA to claim, with a creation fee of 2 ADA.
 */
export function estimateLovelace(creationFee: bigint): bigint {
  return FIXED.minCampaignLovelace + FIXED.reserveLovelace + creationFee + FIXED.marginLovelace + FIXED.claimLovelace
}

const hex = z.string().regex(/^([0-9a-f]{2})*$/)

/** One run of the assistant, kept in the browser so a reload resumes it. Public data only. */
export const runSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{12}$/),
  /** Payment key hash of the wallet that sponsors and receives. */
  beneficiary: z.string().regex(/^[0-9a-f]{56}$/),
  params: z.object({ tokens: z.number().int(), durationMinutes: z.number().int(), windowDays: z.number().int() }),
  /** Text of the campaign's thread token name. */
  thread: z.string().regex(/^vd-[0-9a-f]{6}$/),
  /** Hex name of the test token. */
  assetName: hex,
  token: z.object({ policyId: z.string().regex(/^[0-9a-f]{56}$/), txHash: z.string().regex(/^[0-9a-f]{64}$/) }).optional(),
  campaign: z
    .object({
      txHash: z.string().regex(/^[0-9a-f]{64}$/),
      policyId: z.string().regex(/^[0-9a-f]{56}$/),
      claimDeadlineMs: z.number().int(),
      /** The file the relayer takes (spec/api.md, `POST /v1/campaigns`). */
      file: z.unknown(),
    })
    .optional(),
  registered: z.boolean().optional(),
  createdMs: z.number().int(),
})

export type Run = z.infer<typeof runSchema>

export const STEPS = [
  { id: 'mint', label: 'Mint your test tokens' },
  { id: 'create', label: 'Create the campaign' },
  { id: 'register', label: 'Register it with the relayer' },
] as const
export type StepId = (typeof STEPS)[number]['id']

/** The first step the run has not done; null when all are. */
export function nextStep(run: Run): StepId | null {
  if (!run.token) return 'mint'
  if (!run.campaign) return 'create'
  if (!run.registered) return 'register'
  return null
}

const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

/** A new run for a wallet. The token is named `VD` and the thread `vd-<6 hex>`, so runs never share a campaign. */
export function newRun(beneficiary: string, params: Params, nowMs: number): Run {
  return {
    id: randomHex(6),
    beneficiary,
    params,
    thread: `vd-${randomHex(3)}`,
    assetName: '5644', // "VD"
    createdMs: nowMs,
  }
}
