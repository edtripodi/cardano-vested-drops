// Runs axe-core on every screen of the running app, in a real Chrome, at both sizes and both colour schemes.
// Needs the app (`just frontend`) and a Chrome; the wallets are CIP-30 stand-ins, the only thing faked.
//   node scripts/a11y-scan.mjs [--base=http://localhost:5173] [--relayer=http://127.0.0.1:8787] [--wallet=lace|none] [--only=/wallets] [--json]
// Exit code 1 when any screen has a violation. `incomplete` (axe could not decide) is printed, not counted.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)))
const base = (args.base ?? 'http://localhost:5173').replace(/\/+$/, '')
const relayer = (args.relayer ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const walletMode = args.wallet ?? 'lace'

const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find(existsSync)
if (!chrome) throw new Error('no Chrome found')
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

async function screens() {
  const list = await (await fetch(`${relayer}/v1/campaigns?limit=1`)).json()
  const id = list.campaigns[0]?.policyId
  if (!id) throw new Error('the relayer lists no campaign: the detail and claim screens cannot be scanned')
  const all = ['/', `/c/${id}`, `/c/${id}/claim`, '/sponsor/new', '/me', '/wallets', '/no-such-page']
  return args.only ? all.filter((p) => p.startsWith(args.only)) : all
}

const summary = (list) =>
  list.map((v) => ({
    rule: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => ({
      target: n.target.join(' '),
      html: n.html.slice(0, 140),
      why: (n.any[0] ?? n.all[0] ?? n.none[0] ?? {}).message,
    })),
  }))

async function scan(browser, path, size, scheme) {
  const context = await browser.newContext({ viewport: size.viewport, isMobile: size.mobile, hasTouch: size.mobile, colorScheme: scheme })
  try {
    const page = await context.newPage()
    await page.addInitScript(installWallets, walletMode === 'none' ? null : walletMode)
    await page.goto(base + path)
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
    await page.locator('main').first().waitFor({ timeout: 10_000 })
    await page.addScriptTag({ path: axeSource })
    const result = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations', 'incomplete'] }))
    const seen = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(0, 80)
    return { path, size: size.name, scheme, seen, violations: summary(result.violations), incomplete: summary(result.incomplete) }
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ executablePath: chrome })
const runs = []
try {
  for (const path of await screens())
    for (const size of SIZES) for (const scheme of SCHEMES) runs.push(await scan(browser, path, size, scheme))
} finally {
  await browser.close()
}

if ('json' in args) console.log(JSON.stringify(runs, null, 2))
else
  for (const r of runs) {
    console.log(`${r.path.replace(/[0-9a-f]{56}/, ':id').padEnd(22)} ${r.size.padEnd(9)} ${r.scheme.padEnd(5)} violations ${r.violations.length}  incomplete ${r.incomplete.length}  | ${r.seen}`)
    for (const [label, items] of [['VIOLATION', r.violations], ['incomplete', r.incomplete]])
      for (const v of items) for (const n of v.nodes) console.log(`    ${label} ${v.rule} (${v.impact}) ${n.target}\n      ${n.why ?? ''}`)
  }
process.exit(runs.some((r) => r.violations.length > 0) ? 1 : 0)
