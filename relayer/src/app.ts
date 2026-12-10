import { Hono } from "hono";

import { ApiError } from "./errors.js";
import type { Relayer } from "./service.js";

const POLICY_ID = /^[0-9a-f]{56}$/;

const policyOf = (value: string): string => {
  if (!POLICY_ID.test(value)) throw new ApiError("BAD_REQUEST");
  return value;
};

/**
 * The HTTP face of the relayer: spec/api.md. The routes only read the request
 * and hand it to `Relayer`; the logic is there. `log` receives the kind of an
 * unexpected failure, never its message, which may carry a provider URL or key.
 */
export function createApp(relayer: Relayer, log: (line: string) => void = console.error): Hono {
  const app = new Hono();

  app.get("/v1/health", async (c) => c.json(await relayer.health()));
  app.get("/v1/campaigns", async (c) => c.json(await relayer.campaigns()));
  app.get("/v1/campaigns/:policyId", async (c) => c.json(await relayer.campaign(policyOf(c.req.param("policyId")))));
  app.get("/v1/campaigns/:policyId/allocations/:credential", async (c) =>
    c.json(await relayer.allocation(policyOf(c.req.param("policyId")), c.req.param("credential"))),
  );
  app.get("/v1/campaigns/:policyId/claim-plan", async (c) =>
    c.json(await relayer.claimPlan(policyOf(c.req.param("policyId")), c.req.queries("beneficiary") ?? [])),
  );

  app.notFound((c) => c.json(new ApiError("NOT_FOUND").body(), 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json(error.body(), error.status as 400);
    log(`unexpected ${error instanceof Error ? error.name : "failure"}`);
    return c.json(new ApiError("INTERNAL_ERROR").body(), 500);
  });

  return app;
}
