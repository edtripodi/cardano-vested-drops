import { defineConfig } from 'vitest/config'

// The browser E2E needs a live devnet (INDEXER_URL) and Chrome. `just -f devnet/Justfile test` runs it.
export default defineConfig({
  test: { environment: 'node', include: ['e2e/**/*.e2e.test.ts'], testTimeout: 600_000, hookTimeout: 600_000, fileParallelism: false },
})
