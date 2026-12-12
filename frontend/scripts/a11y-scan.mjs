// Runs axe-core on every screen of the running app, in a real Chrome, at both sizes and both colour schemes.
// Needs the app (`just frontend`) and a Chrome; the wallets are CIP-30 stand-ins, the only thing faked.
//   node scripts/a11y-scan.mjs [--base=http://localhost:5173] [--relayer=http://127.0.0.1:8787] [--wallet=lace|none] [--only=/wallets] [--positions] [--json]
// Exit code 1 when any screen has a violation. `incomplete` (axe could not decide) is printed, not counted.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { failed, reportLines, screenPaths, summarize } from './a11y-scan-lib.mjs'

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)))
const base = (args.base ?? 'http://localhost:5173').replace(/\/+$/, '')
const relayer = (args.relayer ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const walletMode = args.wallet ?? 'lace'

const chrome = [process.env.E2E_BROWSER, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((path) => path && existsSync(path))
if (!chrome) throw new Error('no Chrome found')
const positionsFixture = fileURLToPath(new URL('../../spec/api-fixtures/positions.json', import.meta.url))
const axeSource = createRequire(import.meta.url).resolve('axe-core')

const SIZES = [
  { name: '420x729', viewport: { width: 420, height: 729 }, mobile: true },
  { name: '1280x800', viewport: { width: 1280, height: 800 }, mobile: false },
]
const SCHEMES = ['light', 'dark']

/** Two CIP-30 wallets in the page; the remembered one makes the session resume, as after a reload. */
function installWallets(remember) {
  const address = '00' + 'ab'.repeat(28) + 'cd'.repeat(28)
  const wallet = (name) => ({
    name,
    icon: 'data:image/svg+xml;base64,PHN2Zy8+',
    apiVersion: '0.1.0',
    isEnabled: async () => false,
    enable: async () => ({
      getNetworkId: async () => 0,
      getChangeAddress: async () => address,
      getUsedAddresses: async () => [address],
      getUnusedAddresses: async () => [],
      getRewardAddresses: async () => [],
      getUtxos: async () => [],
      getBalance: async () => '1a02faf080',
      getCollateral: async () => [],
      getExtensions: async () => [],
    }),
  })
  window.cardano = { lace: wallet('Lace'), eternl: wallet('Eternl') }
  if (remember) localStorage.setItem('vested-drops:wallet', remember)
}

async function scan(browser, path, size, scheme) {
  const context = await browser.newContext({ viewport: size.viewport, isMobile: size.mobile, hasTouch: size.mobile, colorScheme: scheme })
  try {
    const page = await context.newPage()
    await page.addInitScript(installWallets, walletMode === 'none' ? null : walletMode)
    if ('positions' in args) await page.route('**/v1/positions/**', (route) => route.fulfill({ path: positionsFixture }))
    await page.goto(base + path)
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
    await page.locator('main').first().waitFor({ timeout: 10_000 })
    await page.addScriptTag({ path: axeSource })
    const axeRun = () => page.evaluate(() => window.axe.run(document, { resultTypes: ['violations', 'incomplete'] }))
    const result = await axeRun()
    const seen = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(0, 80)
    const base_run = { path, size: size.name, scheme, seen, violations: summarize(result.violations), incomplete: summarize(result.incomplete) }
    const withdraw = page.getByRole('button', { name: /^Withdraw from/ }).first()
    if ('positions' in args && (await withdraw.count()) > 0) {
      await withdraw.click()
      await page.getByRole('dialog').waitFor({ timeout: 5_000 })
      const open = await axeRun()
      const dialogSeen = (await page.getByRole('dialog').innerText()).replace(/\s+/g, ' ').slice(0, 80)
      return [base_run, { path: path + ' (withdraw)', size: size.name, scheme, seen: dialogSeen, violations: summarize(open.violations), incomplete: summarize(open.incomplete) }]
    }
    return [base_run]
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ executablePath: chrome })
const runs = []
try {
  const { campaigns } = await (await fetch(`${relayer}/v1/campaigns?limit=1`)).json()
  for (const path of screenPaths(campaigns, args.only))
    for (const size of SIZES) for (const scheme of SCHEMES) runs.push(...(await scan(browser, path, size, scheme)))
} finally {
  await browser.close()
}

if ('json' in args) console.log(JSON.stringify(runs, null, 2))
else console.log(reportLines(runs).join('\n'))
process.exit(failed(runs) ? 1 : 0)
