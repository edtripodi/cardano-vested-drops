// The first load of every screen is the entry chunk. Mesh and the off-chain package weigh several
// megabytes and only the claim, sponsor, withdraw and wallet flows need them, so they must stay out of it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'

const ENTRY_GZIP_LIMIT = 600 * 1024

test('the entry chunk does not carry Mesh or the off-chain package', () => {
  const out = mkdtempSync(join(tmpdir(), 'vd-bundle-'))
  try {
    execFileSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'silent'], { stdio: 'inherit' })
    const entries = readdirSync(join(out, 'assets')).filter((f) => /^index-.*\.js$/.test(f))
    assert.equal(entries.length, 1, `one entry chunk expected, found ${entries}`)
    const size = gzipSync(readFileSync(join(out, 'assets', entries[0]))).length
    assert.ok(size < ENTRY_GZIP_LIMIT, `the entry chunk is ${Math.round(size / 1024)} KiB gzipped; the limit is ${ENTRY_GZIP_LIMIT / 1024}`)
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
