import { existsSync } from "node:fs";
import { createProvider } from "cardano-vested-drops-off-chain/node";

import { ConfigError, loadConfig } from "./config.js";
import { ChainProxy } from "./proxy.js";
import { providerReader } from "./reader.js";
import { RegistryError, loadStore } from "./registry.js";
import { startServer } from "./server.js";

// The relayer reads its own .env only: the root one can carry the address of a
// local devnet, which must never redirect this service away from preprod.
if (existsSync(".env")) process.loadEnvFile(".env");

try {
  const config = loadConfig(process.env);
  const store = loadStore(config.campaignsDir);
  const reader = providerReader(createProvider(config.provider));
  const { port } = await startServer({ config, store, reader, proxy: new ChainProxy(config.provider) });
  console.log(`relayer listening on http://${config.host}:${port} with ${store.list().length} campaign(s)`);
} catch (error) {
  if (error instanceof ConfigError || error instanceof RegistryError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
