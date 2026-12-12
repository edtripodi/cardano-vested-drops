import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { ApiError } from "./errors.js";
import type { ChainRead } from "./proxy.js";
import { RateLimiter } from "./rate-limit.js";
import { LIST_LIMITS, type ListQuery, MAX_REGISTER_BYTES, POSITION_LIMITS, type PositionsQuery, type Relayer } from "./service.js";

const POLICY_ID = /^[0-9a-f]{56}$/;

const policyOf = (value: string): string => {
  if (!POLICY_ID.test(value)) throw new ApiError("BAD_REQUEST");
  return value;
};

/** A query parameter given at most once; a repeated one is refused, never guessed. */
function oneParam(c: Context, name: string): string | undefined {
  const values = c.req.queries(name);
  if (values === undefined) return undefined;
  if (values.length !== 1) throw new ApiError("BAD_REQUEST");
  return values[0];
}

function integerParam(c: Context, name: string, min: number, max: number): number | undefined {
  const raw = oneParam(c, name);
  if (raw === undefined) return undefined;
  if (!/^[0-9]{1,7}$/.test(raw)) throw new ApiError("BAD_REQUEST");
  const n = Number(raw);
  if (n < min || n > max) throw new ApiError("BAD_REQUEST");
  return n;
}

/** `limit`, `offset` and `q` of the list, each at most once; anything else is refused, never guessed. */
function listQueryOf(c: Context): Partial<ListQuery> {
  const out: Partial<ListQuery> = {};
  const limit = integerParam(c, "limit", 1, LIST_LIMITS.maxLimit);
  const offset = integerParam(c, "offset", 0, LIST_LIMITS.maxOffset);
  const q = oneParam(c, "q");
  if (limit !== undefined) out.limit = limit;
  if (offset !== undefined) out.offset = offset;
  if (q !== undefined) {
    if (q.length > LIST_LIMITS.maxQuery || !/^[\x20-\x7e]*$/.test(q)) throw new ApiError("BAD_REQUEST");
    out.q = q;
  }
  return out;
}

/** `limit` and `offset` of a page of positions. */
function pageQueryOf(c: Context): Partial<PositionsQuery> {
  const out: Partial<PositionsQuery> = {};
  const limit = integerParam(c, "limit", 1, POSITION_LIMITS.maxLimit);
  const offset = integerParam(c, "offset", 0, POSITION_LIMITS.maxOffset);
  if (limit !== undefined) out.limit = limit;
  if (offset !== undefined) out.offset = offset;
  return out;
}

export type AppOptions = {
  /** Receives the kind of an unexpected failure, never its message, which may carry a provider URL or key. */
  log?: (line: string) => void;
  /** Receives `METHOD /path status` of each request: no query, no headers, no body. */
  requestLog?: (line: string) => void;
  /** The one origin whose browsers may read the API. */
  allowedOrigin?: string | null;
  /** Reads of the chain for the browser; without it `/v1/chain` does not exist. */
  chainProxy?: ChainRead;
  limit?: { perMinute: number; now: () => number; addressOf: (c: Context) => string; maxClients?: number };
  /** Registrations per client per minute: each one costs reads of the chain, so it has its own, lower limit. */
  registerPerMinute?: number;
};

const MAX_CLIENTS = 10_000;
/** The biggest request a browser sends the chain: a hash or an address with a few flags. */
const MAX_CHAIN_BODY_BYTES = 1024;

/**
 * The HTTP face of the relayer: spec/api.md. The routes only read the request
 * and hand it to `Relayer`; the logic is there.
 */
export function createApp(relayer: Relayer, options: AppOptions = {}): Hono {
  const { log = console.error, requestLog, allowedOrigin = null, limit, chainProxy, registerPerMinute } = options;
  const limiter = limit && new RateLimiter(limit.perMinute, limit.now, limit.maxClients ?? MAX_CLIENTS);
  const registerLimiter =
    limit && registerPerMinute !== undefined && new RateLimiter(registerPerMinute, limit.now, limit.maxClients ?? MAX_CLIENTS);
  const app = new Hono();

  app.use("*", async (c, next) => {
    await next();
    requestLog?.(`${c.req.method} ${c.req.path} ${c.res.status}`);
  });
  app.use("*", async (c, next) => {
    if (allowedOrigin !== null) {
      c.header("Vary", "Origin");
      if (c.req.header("origin") === allowedOrigin) {
        c.header("Access-Control-Allow-Origin", allowedOrigin);
        if (c.req.method === "OPTIONS") {
          c.header("Access-Control-Allow-Methods", "GET, POST");
          c.header("Access-Control-Allow-Headers", "Content-Type");
          c.header("Access-Control-Max-Age", "600");
          return c.body(null, 204);
        }
      }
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
  app.get("/v1/campaigns", async (c) => c.json(await relayer.campaigns(listQueryOf(c))));
  app.get("/v1/campaigns/:policyId", async (c) => c.json(await relayer.campaign(policyOf(c.req.param("policyId")))));
  app.get("/v1/campaigns/:policyId/allocations/:credential", async (c) =>
    c.json(await relayer.allocation(policyOf(c.req.param("policyId")), c.req.param("credential"))),
  );
  app.get("/v1/positions/:beneficiary", async (c) => c.json(await relayer.positions(c.req.param("beneficiary"), pageQueryOf(c))));
  app.get("/v1/campaigns/:policyId/claim-plan", async (c) =>
    c.json(await relayer.claimPlan(policyOf(c.req.param("policyId")), c.req.queries("beneficiary") ?? [])),
  );

  if (relayer.registrationOn) {
    app.get("/v1/deployment", async (c) => c.json(await relayer.deployment()));
    app.post(
      "/v1/campaigns",
      async (c, next) => {
        const verdict = registerLimiter ? registerLimiter.check(limit!.addressOf(c)) : undefined;
        if (verdict !== undefined && !verdict.allowed) {
          c.header("Retry-After", String(verdict.retryAfterSeconds));
          return c.json(new ApiError("RATE_LIMITED").body(), 429);
        }
        await next();
      },
      bodyLimit({ maxSize: MAX_REGISTER_BYTES, onError: (c) => c.json(new ApiError("PAYLOAD_TOO_LARGE").body(), 413) }),
      async (c) => {
        if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) throw new ApiError("BAD_REQUEST");
        return c.json(await relayer.register(await c.req.text()));
      },
    );
  }

  if (chainProxy !== undefined) {
    const read = async (c: Context) => {
      if (c.req.method !== "GET") throw new ApiError("ROUTE_NOT_ALLOWED");
      const { status, body } = await chainProxy.get(c.req.path.slice("/v1/chain/".length), new URL(c.req.url).searchParams);
      return c.body(body, status, { "Content-Type": "application/json" });
    };
    if (chainProxy.post !== undefined) {
      const send = chainProxy.post.bind(chainProxy);
      app.post(
        "/v1/chain/*",
        bodyLimit({ maxSize: MAX_CHAIN_BODY_BYTES, onError: (c) => c.json(new ApiError("PAYLOAD_TOO_LARGE").body(), 413) }),
        async (c) => {
          if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) throw new ApiError("BAD_REQUEST");
          const { status, body } = await send(c.req.path.slice("/v1/chain/".length), new URL(c.req.url).searchParams, await c.req.text());
          return c.body(body, status, { "Content-Type": "application/json" });
        },
      );
    }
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
