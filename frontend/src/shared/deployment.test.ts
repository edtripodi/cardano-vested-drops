import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isKnownDeployment, PREPROD_DEPLOYMENT } from './deployment'

// The tests run from `frontend/`.
const read = (path: string) => JSON.parse(readFileSync(resolve(process.cwd(), '..', path), 'utf8'))

describe('the deployment the app trusts', () => {
  it('is the one that was deployed to preprod', () => {
    expect(PREPROD_DEPLOYMENT.settingsPolicy).toBe(read('off-chain/deployment/preprod.json').settings.policyId)
    const demo = read('relayer/campaigns/4bc0771cbe3bd41155a274610acdced5dbfd8cf4ec9b3d00264e7c57.json').deps
    expect(PREPROD_DEPLOYMENT).toEqual(demo)
  })

  it('accepts the same deployment and nothing else, field by field', () => {
    expect(isKnownDeployment({ ...PREPROD_DEPLOYMENT }, PREPROD_DEPLOYMENT)).toBe(true)
    for (const field of Object.keys(PREPROD_DEPLOYMENT) as (keyof typeof PREPROD_DEPLOYMENT)[]) {
      expect(isKnownDeployment({ ...PREPROD_DEPLOYMENT, [field]: '00' }, PREPROD_DEPLOYMENT)).toBe(false)
    }
  })
})
