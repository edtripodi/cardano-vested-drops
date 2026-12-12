/** What a campaign's scripts are parameterised with: the vesting script, the Settings thread and the fee ceilings. */
export type Deployment = {
  vestingScriptHash: string
  settingsPolicy: string
  settingsTokenName: string
  maxCreationFee: string
  maxClaimFee: string
}

/**
 * The deployment on preprod, from `off-chain/deployment/preprod.json`. The relayer is not trusted: a claim or a
 * campaign is built only for these scripts, so a relayer that serves others cannot make a wallet sign for them.
 */
export const PREPROD_DEPLOYMENT: Deployment = {
  vestingScriptHash: '22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1',
  settingsPolicy: '2a8520c91f4b12cd7338c79404afde150bcdfabb6b8703d9fd7abbaa',
  settingsTokenName: '73657474696e6773',
  maxCreationFee: '10000000',
  maxClaimFee: '2000000',
}

export const isKnownDeployment = (deps: Deployment, known: Deployment) =>
  (Object.keys(known) as (keyof Deployment)[]).every((field) => deps[field] === known[field])
