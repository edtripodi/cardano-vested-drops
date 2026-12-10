import { type Context, Hono } from "hono";

import { ApiError } from "./errors.js";
import type { ChainProxy } from "./proxy.js";
import { RateLimiter } from "./rate-limit.js";
import type { Relayer } from "./service.js";

const POLICY_ID = /^[0-9a-f]{56}$/;

const policyOf = (value: string): string => {
  if (!POLICY_ID.test(value)) throw new ApiError("BAD_REQUEST");
  return value;
};

export type AppOptions = {
  /** Receives the kind of an unexpected failure, never its message, which may carry a provider URL or key. */
  log?: (line: string) => void;
  /** Receives `METHOD /path status` of each request: no query, no headers, no body. */
  requestLog?: (line: string) => void;
  /** The one origin whose browsers may read the API. */
  allowedOrigin?: string | null;
  /** Reads of the chain for the browser; without it `/v1/chain` does not exist. */
  chainProxy?: ChainProxy;
  limit?: { perMinute: number; now: () => number; addressOf: (c: Context) => string; maxClients?: number };
};

const MAX_CLIENTS = 10_000;

/**
 * The HTTP face of the relayer: spec/api.md. The routes only read the request
 * and hand it to `Relayer`; the logic is there.
 */
export function createApp(relayer: Relayer, options: AppOptions = {}): Hono {
  const { log = console.error, requestLog, allowedOrigin = null, limit, chainProxy } = options;
  const limiter = limit && new RateLimiter(limit.perMinute, limit.now, limit.maxClients ?? MAX_CLIENTS);
  const app = new Hono();

  app.use("*", async (c, next) => {
    await next();
    requestLog?.(`${c.req.method} ${c.req.path} ${c.res.status}`);
  });
  app.use("*", async (c, next) => {
    if (allowedOrigin !== null) {
      c.header("Vary", "Origin");
      if (c.req.header("origin") === allowedOrigin) c.header("Access-Control-Allow-Origin", allowedOrigin);
    }
    await next();
  });
  app.use("*", async (c, next) => {
    const verdict = limiter?.check(limit!.addressOf(c));
    if (verdict !== undefined && !verdict.allowed) {
      c.header("Retry-After", String(verdict.retryAfterSeconds));
      return c.json(new ApiError("RATE_LIMITED").body(), 429);
    }
    await next();
  });

  app.get("/v1/health", async (c) => c.json(await relayer.health()));
  app.get("/v1/campaigns", async (c) => c.json(await relayer.campaigns()));
  app.get("/v1/campaigns/:policyId", async (c) => c.json(await relayer.campaign(policyOf(c.req.param("policyId")))));
  app.get("/v1/campaigns/:policyId/allocations/:credential", async (c) =>
    c.json(await relayer.allocation(policyOf(c.req.param("policyId")), c.req.param("credential"))),
  );
  app.get("/v1/campaigns/:policyId/claim-plan", async (c) =>
    c.json(await relayer.claimPlan(policyOf(c.req.param("policyId")), c.req.queries("beneficiary") ?? [])),
  );

  if (chainProxy !== undefined) {
    const read = async (c: Context) => {
      if (c.req.method !== "GET") throw new ApiError("ROUTE_NOT_ALLOWED");
      const { status, body } = await chainProxy.get(c.req.path.slice("/v1/chain/".length), new URL(c.req.url).searchParams);
      return c.body(body, status, { "Content-Type": "application/json" });
    };
    app.all("/v1/chain/*", read);
  }

  app.notFound((c) => c.json(new ApiError("NOT_FOUND").body(), 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json(error.body(), error.status as 400);
    log(`unexpected ${error instanceof Error ? error.name : "failure"}`);
    return c.json(new ApiError("INTERNAL_ERROR").body(), 500);
  });

  return app;
}
