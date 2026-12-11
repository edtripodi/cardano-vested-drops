import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { defineConfig } from 'vitest/config'

// In dev the relayer is reached through this proxy, so the browser makes
// same-origin requests and the relayer needs no CORS origin.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Mesh and the MPF library import Node modules. Globals are set by src/polyfill.ts.
    nodePolyfills({ include: ['buffer', 'crypto', 'stream', 'util', 'assert', 'events', 'process'], globals: { Buffer: false, process: false, global: false } }),
  ],
  resolve: { dedupe: ['@meshsdk/core', '@meshsdk/common', '@meshsdk/core-cst', '@meshsdk/transaction', '@meshsdk/wallet', '@meshsdk/provider'] },
  build: { target: 'es2022', sourcemap: false },
  server: { port: 5173, proxy: { '/v1': 'http://127.0.0.1:8787' } },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test-setup.ts'], include: ['src/**/*.test.{ts,tsx}'] },
})
