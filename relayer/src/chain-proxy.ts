import type { RemoteProvider } from "cardano-vested-drops-off-chain/node";

import { KoiosProxy } from "./koios-proxy.js";
import { ChainProxy, type ChainRead } from "./proxy.js";

/** The browser's way to read the chain, shaped to the routes of the relayer's provider. */
export function chainProxyFor(provider: RemoteProvider): ChainRead {
  return provider.kind === "koios" ? new KoiosProxy(provider) : new ChainProxy(provider);
}
