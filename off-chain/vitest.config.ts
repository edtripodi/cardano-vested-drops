import { defineConfig } from "vitest/config";

// The integration tests share one devnet and its faucet: they run one file at a time.
export default defineConfig({ test: { fileParallelism: false } });
