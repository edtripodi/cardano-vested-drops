import { existsSync } from "node:fs";
import { createProvider } from "cardano-vested-drops-off-chain/node";

import { ConfigError, loadConfig } from "./config.js";
import { chainProxyFor } from "./proxy.js";
import { providerReader } from "./reader.js";
import { RegistryError, loadStore } from "./registry.js";
import { loadUploads, withUploads } from "./uploads.js";
import { MAX_UPLOAD_LEAVES } from "./service.js";
import { startServer } from "./server.js";

// The relayer reads its own .env only: the root one can carry the address of a
// local devnet, which must never redirect this service away from preprod.
if (existsSync(".env")) process.loadEnvFile(".env");

try {
  const config = loadConfig(process.env);
  const curated = loadStore(config.campaignsDir);
  const uploads = loadUploads(config.uploadsDir);
  const store = withUploads(curated, uploads);
  // The deployment is the one the curated campaigns were built on; with none, registration is off.
  const first = curated.list()[0];
  const registration = first && { deployment: first.deps, uploads, maxLeaves: MAX_UPLOAD_LEAVES, maxStored: config.maxUploads };
  const reader = providerReader(createProvider(config.provider));
  const proxy = chainProxyFor(config.provider);
  const { port } = await startServer({ config, store, reader, registration, proxy });
  console.log(`relayer listening on http://${config.host}:${port} with ${curated.list().length} campaign(s) and ${uploads.size} registered`);
  if (proxy === undefined) console.log("this provider has no browser proxy: /v1/chain is off, so a browser cannot read the chain through this relayer");
} catch (error) {
  if (error instanceof ConfigError || error instanceof RegistryError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
