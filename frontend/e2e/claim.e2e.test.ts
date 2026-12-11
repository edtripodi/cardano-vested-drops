// The claim in a real browser, on a real devnet: the page, the relayer, the
// chain and the signature are the real ones. Only the browser extension is
// replaced, by a wallet that signs with a MeshWallet (see test-wallet.ts).
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { MeshWallet, YaciProvider, deserializeAddress, resolveNativeScriptHash } from '@meshsdk/core'
import { chromium, type Browser, type Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { estimateLovelace } from '../src/features/sponsor/plan'
import { start, type Spawned } from './processes'
import { installTestWallet } from './test-wallet'

const root = resolve(import.meta.dirname, '../..')
const indexerUrl = (process.env.INDEXER_URL ?? '').trim()
const adminUrl = (process.env.YACI_ADMIN_URL ?? 'http://localhost:10000').trim()
const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find(existsSync)

;(indexerUrl && chrome ? describe : describe.skip)('claim in the browser on a devnet', () => {
  const stops: (() => Promise<void>)[] = []
  let browser: Browser
  let provider: YaciProvider
  let wallet: MeshWallet
  let address: string
  let appUrl: string
  let relayerUrl: string
  let result: { policyId: string; tokenPolicy: string; tokenName: string; network: unknown }
  let uploads: string

  beforeAll(async () => {
    provider = new YaciProvider(indexerUrl, adminUrl)
    const brewed = MeshWallet.brew()
    wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: 'mnemonic', words: Array.isArray(brewed) ? brewed : String(brewed).split(' ') },
    })
    await wallet.init()
    address = await wallet.getChangeAddress()
    await provider.addressTopup(address, '100')
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(address)).length === 0; i++) await new Promise((r) => setTimeout(r, 1000))

    // 1. A campaign whose first leaf is this wallet (the off-chain component's command).
    const campaigns = mkdtempSync(resolve(tmpdir(), 'vd-e2e-'))
    stops.push(async () => rmSync(campaigns, { recursive: true, force: true }))
    uploads = mkdtempSync(resolve(tmpdir(), 'vd-e2e-uploads-'))
    stops.push(async () => rmSync(uploads, { recursive: true, force: true }))
    const made = await start('npx', ['tsx', 'test-support/e2e-campaign.ts'], {
      cwd: resolve(root, 'off-chain'),
      env: { INDEXER_URL: indexerUrl, YACI_ADMIN_URL: adminUrl, E2E_BENEFICIARY_ADDRESS: address, E2E_CAMPAIGNS_DIR: campaigns },
      ready: /E2E_RESULT (.+)/,
      timeoutMs: 300_000,
    })
    result = JSON.parse(made.match[1]!)
    await made.stop()

    // 2. The relayer over that devnet.
    const relayer = await start('npx', ['tsx', 'test-support/devnet-main.ts'], {
      cwd: resolve(root, 'relayer'),
      env: { INDEXER_URL: indexerUrl, CAMPAIGNS_DIR: campaigns, UPLOADS_DIR: uploads, PORT: '0' },
      ready: /RELAYER_PORT (\d+)/,
      timeoutMs: 60_000,
    })
    stops.push(relayer.stop)
    relayerUrl = `http://127.0.0.1:${relayer.match[1]}`

    // 3. The page: this app on that devnet, through the same-origin paths it uses.
    const vite: ViteDevServer = await createServer({
      configFile: resolve(import.meta.dirname, '../vite.config.ts'),
      root: resolve(import.meta.dirname, 'page'),
      // Its own dependency cache: sharing the dev server's would reoptimize it under the feet of a browser tab.
      cacheDir: resolve(root, 'node_modules/.vite-e2e'),
      logLevel: 'error',
      server: {
        port: 0,
        fs: { allow: [root] },
        proxy: {
          '/v1': relayerUrl,
          '/chain': { target: new URL(indexerUrl).origin, changeOrigin: true, rewrite: (path) => path.replace(/^\/chain/, new URL(indexerUrl).pathname.replace(/\/$/, '')) },
        },
      },
    })
    await vite.listen()
    stops.push(() => vite.close())
    appUrl = vite.resolvedUrls!.local[0]!.replace(/\/$/, '')

    browser = await chromium.launch({ executablePath: chrome })
    stops.push(() => browser.close())
  })

  afterAll(async () => {
    for (const stop of stops.reverse()) await stop().catch(() => {})
  })

  async function open(path: string): Promise<{ page: Page; requests: string[] }> {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    const requests: string[] = []
    page.on('request', (r) => {
      const { pathname } = new URL(r.url())
      if (pathname.startsWith('/v1') || pathname.startsWith('/chain')) requests.push(`${r.method()} ${pathname}`)
    })
    await page.addInitScript((network) => ((window as unknown as { __E2E_NETWORK__: unknown }).__E2E_NETWORK__ = network), result.network)
    await installTestWallet(page, wallet)
    await page.goto(`${appUrl}${path}`)
    return { page, requests }
  }

  it('connects a wallet, claims its leaf with a real signature, and the chain shows the vesting position', async () => {
    const { page, requests } = await open(`/c/${result.policyId}`)

    await page.getByRole('button', { name: /account menu/i }).click()
    await page.getByRole('menuitem', { name: /connect lace/i }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^connect lace$/i }).click()
    await page.getByRole('link', { name: /review claim/i }).click()

    const dialog = page.getByRole('dialog', { name: /claim your allocation/i })
    await dialog.getByRole('button', { name: /^claim 1,200 drop$/i }).click()
    await dialog.getByText(/claim confirmed/i).waitFor({ timeout: 180_000 })

    // The chain, not the page, is the proof: the position is at the vesting address with the amount of the leaf.
    const detail = (await (await fetch(`${relayerUrl}/v1/campaigns/${result.policyId}`)).json()) as { vestingAddress: string }
    const unit = result.tokenPolicy + result.tokenName
    const positions = (await provider.fetchAddressUTxOs(detail.vestingAddress)).filter((u) =>
      u.output.amount.some((a) => a.unit === unit && a.quantity === '1200'),
    )
    expect(positions).toHaveLength(1)

    await dialog.getByRole('button', { name: /^done$/i }).click()
    await page.getByText(/already claimed/i).waitFor()

    // What one claim asked of the network. Each chain request must be a GET: the relayer's proxy is GET-only.
    const chain = requests.filter((r) => r.includes(' /chain'))
    expect(chain.every((r) => r.startsWith('GET '))).toBe(true)
    const shape = (r: string) => r.replace(/[0-9a-f]{56,}/g, '<hex>').replace(/addr_test1\w+/g, '<addr>')
    const counts = new Map<string, number>()
    for (const r of requests) counts.set(shape(r), (counts.get(shape(r)) ?? 0) + 1)
    console.log(`requests of one claim (${requests.length}):\n${[...counts].map(([r, n]) => `  ${n} × ${r}`).join('\n')}`)
  })

  it('the leaf stays claimed after a reload: the relayer sees it and the app offers nothing more', async () => {
    const { page } = await open(`/c/${result.policyId}`)
    await page.getByRole('button', { name: /account menu/i }).click()
    await page.getByRole('menuitem', { name: /connect lace/i }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^connect lace$/i }).click()
    await page.getByText(/already claimed/i).waitFor()
    expect(await page.getByRole('link', { name: /review claim/i }).count()).toBe(0)
  })

  it('creates a test campaign with the connected wallet, registers it, and claims it', async () => {
    const { page, requests } = await open('/')

    await page.getByRole('button', { name: /account menu/i }).click()
    await page.getByRole('menuitem', { name: /connect lace/i }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^connect lace$/i }).click()
    await page.getByRole('link', { name: /try it with your wallet/i }).click()
    await page.getByRole('dialog', { name: /try it with your wallet/i }).getByLabel(/amount/i).waitFor()
    const lovelace = async () => BigInt((await wallet.getBalance()).find((a) => a.unit === 'lovelace')?.quantity ?? '0')
    const before = await lovelace()
    await page.getByLabel(/amount/i).fill('777')
    await page.getByRole('button', { name: /create test campaign/i }).click()

    // Two real signatures (mint, create) and the relayer taking the leaves.
    await page.getByText(/your test campaign is ready/i).waitFor({ timeout: 300_000 })
    const created = await lovelace()
    await page.getByRole('link', { name: /claim your allocation/i }).click()

    const dialog = page.getByRole('dialog', { name: /claim your allocation/i })
    await dialog.getByRole('button', { name: /^claim 777 vd$/i }).click()
    await dialog.getByText(/claim confirmed/i).waitFor({ timeout: 180_000 })
    const claimed = await lovelace()
    // What the form tells a sponsor to have must cover what the whole flow cost this wallet.
    const { settings } = (await (await fetch(`${relayerUrl}/v1/deployment`)).json()) as { settings: { creationFee: string } }
    expect(before - claimed).toBeLessThanOrEqual(estimateLovelace(BigInt(settings.creationFee)))

    // The chain is the proof: the position holds 777 of the token the wallet itself minted.
    const registered = new URL(page.url()).pathname.split('/')[2]!
    const detail = (await (await fetch(`${relayerUrl}/v1/campaigns/${registered}`)).json()) as { vestingAddress: string }
    const unit = resolveNativeScriptHash({ type: 'sig', keyHash: deserializeAddress(address).pubKeyHash }) + '5644'
    const positions = (await provider.fetchAddressUTxOs(detail.vestingAddress)).filter((u) =>
      u.output.amount.some((a) => a.unit === unit && a.quantity === '777'),
    )
    expect(positions).toHaveLength(1)

    // The registration is the only write the app asks of the relayer; every chain request stays a GET.
    expect(requests.filter((r) => r.startsWith('POST '))).toEqual(['POST /v1/campaigns'])
    expect(requests.filter((r) => r.includes(' /chain')).every((r) => r.startsWith('GET '))).toBe(true)

    // The campaign is reachable by its ID but is not in the curated list.
    const listed = (await (await fetch(`${relayerUrl}/v1/campaigns`)).json()) as { campaigns: { policyId: string }[] }
    expect(listed.campaigns.map((c) => c.policyId)).not.toContain(registered)
  })
})
