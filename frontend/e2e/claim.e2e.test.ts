// The claim in a real browser, on a real devnet: the page, the relayer, the
// chain and the signature are the real ones. Only the browser extension is
// replaced, by a wallet that signs with a MeshWallet (see test-wallet.ts).
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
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
// E2E_BROWSER picks the browser (Brave, for one); without it the first Chrome or Chromium found is used.
const chrome = [process.env.E2E_BROWSER, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((path) => path && existsSync(path))
const axeSource = createRequire(import.meta.url).resolve('axe-core')

;(indexerUrl && chrome ? describe : describe.skip)('claim in the browser on a devnet', () => {
  const stops: (() => Promise<void>)[] = []
  let browser: Browser
  let provider: YaciProvider
  let wallet: MeshWallet
  let address: string
  let appUrl: string
  let deployment: unknown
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
    deployment = ((await (await fetch(`${relayerUrl}/v1/deployment`)).json()) as { deps: unknown }).deps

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
    await page.addInitScript((deps) => ((window as unknown as { __E2E_DEPLOYMENT__: unknown }).__E2E_DEPLOYMENT__ = deps), deployment)
    await installTestWallet(page, wallet)
    await page.goto(`${appUrl}${path}`)
    return { page, requests }
  }

  // axe in this real browser, contrast included, on each dialog the flow opens. The verdict is read in the last test,
  // so a finding does not cut the flow short: its steps depend on one another.
  const a11y: string[] = []
  async function checkA11y(page: Page, label: string) {
    if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: axeSource })
    const found = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run: (root: Element) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } }).axe
      const result = await axe.run(document.querySelector('dialog[open]')!)
      return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`))
    })
    a11y.push(...found.map((f) => `${label}: ${f}`))
  }

  // On a phone the page does not draw the campaign ID, so the name of the link is where it lives: two campaigns of one
  // token would otherwise read the same.
  it('keeps the campaign ID in the name of its link where the page does not draw it', async () => {
    const { page } = await open('/')
    await page.setViewportSize({ width: 420, height: 729 })
    const id = new RegExp(`${result.policyId.slice(0, 10)}…${result.policyId.slice(-6)}`)
    const link = page.getByRole('link', { name: id })
    await link.waitFor()
    const hidden = (await link.locator('.sr-narrow').boundingBox())!
    expect(hidden.width).toBeLessThanOrEqual(1)
    expect(hidden.height).toBeLessThanOrEqual(1)
    // The check can fail: with the ID taken out of the page as before, the link no longer carries it.
    await page.addStyleTag({ content: '.card.link .sr-narrow { display: none }' })
    expect(await page.getByRole('link', { name: id }).count()).toBe(0)
  })

  // The Wallets page with the real wallet: what it shows is what the wallet answered (network and address), and
  // the page fits both reference viewports without scrolling (the footer is structure and is left out).
  it('lists the wallet, connects and disconnects it, and fits a phone and a desktop without vertical scroll', async () => {
    const { page } = await open('/wallets')
    const main = page.getByRole('main')
    const contentBottom = () => page.evaluate(() => document.querySelector('main')!.getBoundingClientRect().bottom)
    const horizontalOverflow = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    const row = main.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Lace' }) })

    await row.getByText('Available').waitFor()
    expect(await main.getByRole('link', { name: /get lace/i }).count()).toBe(0)
    expect(await main.getByRole('link', { name: /get eternl/i }).count()).toBe(1)
    expect(await contentBottom()).toBeLessThanOrEqual(800)

    await row.getByRole('button', { name: 'Connect' }).click()
    await page.getByRole('dialog', { name: /connect lace\?/i }).getByRole('button', { name: /^connect lace$/i }).click()
    await row.getByText(/connected · preprod/i).waitFor()
    // The address on the page is the one the wallet itself holds.
    expect(await row.innerText()).toContain(`${address.slice(0, 12)}…${address.slice(-6)}`)
    expect(await contentBottom()).toBeLessThanOrEqual(800)

    // A phone: the session resumes after the reload; name and button share one line, and nothing scrolls.
    await page.setViewportSize({ width: 420, height: 729 })
    await page.reload()
    await row.getByText(/connected · preprod/i).waitFor()
    expect(await contentBottom()).toBeLessThanOrEqual(729)
    expect(await horizontalOverflow()).toBe(false)
    const name = (await row.getByRole('heading', { name: 'Lace' }).boundingBox())!
    const action = (await row.getByRole('button', { name: 'Disconnect' }).boundingBox())!
    expect(Math.abs(name.y + name.height / 2 - (action.y + action.height / 2))).toBeLessThan(action.height / 2)
    expect(name.height).toBeLessThan(30)

    await row.getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('dialog', { name: /disconnect wallet\?/i }).getByRole('button', { name: /^disconnect$/i }).click()
    await row.getByText('Available').waitFor()
    expect(await row.getByRole('button', { name: 'Connect' }).isEnabled()).toBe(true)
  })

  it('connects a wallet, claims its leaf with a real signature, and the chain shows the vesting position', async () => {
    const { page, requests } = await open(`/c/${result.policyId}`)

    await page.getByRole('button', { name: /account menu/i }).click()
    await page.getByRole('menuitem', { name: /connect lace/i }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^connect lace$/i }).click()
    await page.getByRole('link', { name: /review claim/i }).click()

    const dialog = page.getByRole('dialog', { name: /claim your allocation/i })
    await dialog.getByRole('button', { name: /^claim 1,200 drop$/i }).waitFor()
    await checkA11y(page, 'claim dialog')
    await dialog.getByRole('button', { name: /^claim 1,200 drop$/i }).click()
    await dialog.getByText(/claim confirmed/i).waitFor({ timeout: 180_000 }).catch(async (error: unknown) => {
      throw new Error(`the claim did not confirm; the dialog says:\n${await dialog.innerText().catch(() => '(no dialog)')}\n${String(error)}`)
    })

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

  // The schedule of the E2E campaign lasts a minute and a withdrawal is worked out a minute behind the clock
  // (WITHDRAW_LEAD_MS), so a position can be taken from about a minute after its claim: first a part, then, a
  // minute later, all of it. What the page promises is checked on the chain, never on the page.
  async function connectLace(page: Page) {
    await page.getByRole('button', { name: /account menu/i }).click()
    await page.getByRole('menuitem', { name: /connect lace/i }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^connect lace$/i }).click()
  }

  /** Reloads `/me` until a row satisfies `ready`, up to `withinMs`; the page works out what is withdrawable only when it renders. */
  async function waitForWithdrawable(page: Page, ready: (rowText: string) => boolean, withinMs = 420_000) {
    const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /withdraw from/i }) }).first()
    for (const until = Date.now() + withinMs; Date.now() < until; ) {
      // Give the page time to reconnect the wallet and read the list before looking, then reload to work the amounts out again.
      await new Promise((r) => setTimeout(r, 6000))
      if ((await row.count()) > 0 && ready(await row.innerText())) return row
      await page.reload()
    }
    const hash = deserializeAddress(address).pubKeyHash
    const listed = await (await fetch(`${relayerUrl}/v1/positions/${hash}`)).text()
    throw new Error(`nothing became withdrawable in time\npage:\n${await page.locator('main').innerText()}\nrelayer: ${listed.slice(0, 1500)}\nnow: ${new Date().toISOString()}`)
  }

  const unitOf = () => result.tokenPolicy + result.tokenName
  const quantityIn = async (address: string, unit: string) =>
    (await provider.fetchAddressUTxOs(address)).flatMap((u) => u.output.amount).filter((a) => a.unit === unit).reduce((sum, a) => sum + BigInt(a.quantity), 0n)
  async function eventually<T>(read: () => Promise<T>, ok: (value: T) => boolean, withinMs = 60_000): Promise<T> {
    for (const until = Date.now() + withinMs; ; ) {
      const value = await read()
      if (ok(value) || Date.now() > until) return value
      await new Promise((r) => setTimeout(r, 2000))
    }
  }

  let taken = 0n

  it('withdraws what has unlocked of the claimed position, and the chain shows exactly that', async () => {
    const { page, requests } = await open('/me')
    await connectLace(page)
    const row = await waitForWithdrawable(page, (text) => /withdrawable\s+[\d,]+ drop/i.test(text))
    await row.getByRole('button', { name: /withdraw from/i }).click()

    const dialog = page.getByRole('dialog', { name: /withdraw from your position/i })
    taken = BigInt((await dialog.locator('.amount').innerText()).match(/^([\d,]+) /)![1]!.replace(/,/g, ''))
    expect(taken).toBeGreaterThan(0n)
    expect(taken).toBeLessThan(1200n)
    await checkA11y(page, 'withdraw dialog')
    await dialog.getByRole('button', { name: /^withdraw [\d,]+ drop$/i }).click()
    await dialog.getByText(/withdrawal confirmed/i).waitFor({ timeout: 240_000 })

    // The wallet holds what was shown, the position holds the rest, and the position keeps its terms.
    const mine = await eventually(async () => (await wallet.getBalance()).filter((a) => a.unit === unitOf()).reduce((n, a) => n + BigInt(a.quantity), 0n), (n) => n === taken)
    expect(mine).toBe(taken)
    const detail = (await (await fetch(`${relayerUrl}/v1/campaigns/${result.policyId}`)).json()) as { vestingAddress: string }
    expect(await quantityIn(detail.vestingAddress, unitOf())).toBe(1200n - taken)

    await dialog.getByRole('button', { name: /^done$/i }).click()
    await page.getByRole('listitem').getByText(/withdrawable/i).first().waitFor()
    // Reading is GET only; the browser asks nothing of the relayer but the list and the health.
    expect(requests.filter((r) => r.startsWith('POST '))).toEqual([])
    expect(requests.filter((r) => r.includes(' /chain')).every((r) => r.startsWith('GET '))).toBe(true)
  })

  it('takes the rest once the schedule has ended, ada included, and the position is gone', async () => {
    const { page } = await open('/me')
    await connectLace(page)
    const row = await waitForWithdrawable(page, (text) => /withdrawable\s+.*ADA/i.test(text))
    await row.getByRole('button', { name: /withdraw from/i }).click()

    const dialog = page.getByRole('dialog', { name: /withdraw from your position/i })
    await dialog.getByRole('button', { name: /^withdraw .*ADA/i }).click()
    await dialog.getByText(/withdrawal confirmed/i).waitFor({ timeout: 240_000 })

    const mine = await eventually(async () => (await wallet.getBalance()).filter((a) => a.unit === unitOf()).reduce((n, a) => n + BigInt(a.quantity), 0n), (n) => n === 1200n)
    expect(mine).toBe(1200n)
    const detail = (await (await fetch(`${relayerUrl}/v1/campaigns/${result.policyId}`)).json()) as { vestingAddress: string }
    expect(await quantityIn(detail.vestingAddress, unitOf())).toBe(0n)

    await dialog.getByRole('button', { name: /^done$/i }).click()
    await page.getByText(/no vesting positions/i).waitFor()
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
    await checkA11y(page, 'test-campaign dialog')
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

  it('found no accessibility violation in the dialogs it opened', () => {
    expect(a11y).toEqual([])
  })
})
