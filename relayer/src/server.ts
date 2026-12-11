import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";

import { createApp } from "./app.js";
import type { ChainReader } from "./chain.js";
import type { Config } from "./config.js";
import type { ChainRead } from "./proxy.js";
import { clientAddress } from "./rate-limit.js";
import type { CampaignStore } from "./registry.js";
import { Relayer, type RelayerOptions } from "./service.js";

export type ServerOptions = {
  config: Config;
  store: CampaignStore;
  reader: ChainReader;
  proxy?: ChainRead;
  /** What may be registered through the API; without it, nothing can. */
  registration?: RelayerOptions["registration"];
  now?: () => number;
  /** Receives one line per request and per unexpected failure. */
  log?: (line: string) => void;
};

/** Start listening. Resolves with the address and port actually bound (the system chooses the port for 0). */
export function startServer({ config, store, reader, proxy, registration, now = Date.now, log = console.log }: ServerOptions) {
  const relayer = new Relayer({ store, reader, now, registration, chain: config.provider.kind === "koios" ? "koios" : "proxy" });
  const app = createApp(relayer, {
    log,
    requestLog: log,
    chainProxy: proxy,
    allowedOrigin: config.allowedOrigin,
    registerPerMinute: config.registerPerMinute,
    limit: {
      perMinute: config.rateLimitPerMinute,
      now,
      addressOf: (c) =>
        clientAddress(getConnInfo(c).remote.address ?? "unknown", c.req.header("x-forwarded-for"), config.trustedProxy),
    },
  });
  return new Promise<{ port: number; address: string; close: () => Promise<void> }>((resolve) => {
    const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) =>
      resolve({
        port: info.port,
        address: info.address,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            if ("closeAllConnections" in server) server.closeAllConnections();
          }),
      }),
    );
  });
}
