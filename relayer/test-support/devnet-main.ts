// The relayer over a local Yaci devnet, for the browser E2E of the frontend.
// It is not the service: that one reads preprod only and never takes its
// provider from the environment. This one reads the devnet's indexer and has no
// chain proxy (the E2E's dev server maps /chain to the indexer itself).
//
//   INDEXER_URL=http://localhost:18080/api/v1/ CAMPAIGNS_DIR=… UPLOADS_DIR=… PORT=0 npx tsx test-support/devnet-main.ts
//
// Prints `RELAYER_PORT <n>` once it listens.
import { createProvider } from "cardano-vested-drops-off-chain/node";

import type { Config } from "../src/config.js";
import { providerReader } from "../src/reader.js";
import { loadStore } from "../src/registry.js";
import { startServer } from "../src/server.js";
import { MAX_UPLOAD_LEAVES } from "../src/service.js";
import { loadUploads, withUploads } from "../src/uploads.js";

const url = (process.env.INDEXER_URL ?? "").trim();
const campaignsDir = process.env.CAMPAIGNS_DIR ?? "";
const uploadsDir = process.env.UPLOADS_DIR ?? "";
if (!url || !campaignsDir || !uploadsDir) throw new Error("INDEXER_URL, CAMPAIGNS_DIR and UPLOADS_DIR are required");

const config: Config = {
  port: Number(process.env.PORT ?? 0),
  host: "127.0.0.1",
  allowedOrigin: null,
  campaignsDir,
  uploadsDir,
  maxUploads: 50,
  registerPerMinute: 1_000_000,
  rateLimitPerMinute: 1_000_000,
  trustedProxy: false,
  provider: { kind: "blockfrost", url },
};
const curated = loadStore(campaignsDir);
const uploads = loadUploads(uploadsDir);
const store = withUploads(curated, uploads);
// The deployment is the one the curated campaign was built on, as in the service.
const first = curated.list()[0]!;
const registration = { deployment: first.deps, uploads, maxLeaves: MAX_UPLOAD_LEAVES, maxStored: config.maxUploads };
const provider = createProvider({ kind: "yaci", url });
// Yaci Store counts pages from 0 and Blockfrost from 1, so the `page=1` Mesh asks for is the
// second page, and it is empty. The holder of a thread token fits in the first one.
provider.fetchAssetAddresses = async (asset: string) => {
  const response = await fetch(`${url.replace(/\/+$/, "")}/assets/${asset}/addresses`);
  return response.ok ? ((await response.json()) as { address: string; quantity: string }[]) : [];
};
const reader = providerReader(provider);
const { port } = await startServer({ config, store, reader, registration });
console.log(`RELAYER_PORT ${port}`);
