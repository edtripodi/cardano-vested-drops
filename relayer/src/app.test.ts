import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "./app.js";
import { ApiError } from "./errors.js";
import { chainRoute } from "./proxy.js";
import { parseCampaignFile, storeOf } from "./registry.js";
import { Relayer } from "./service.js";
import { shapeErrors } from "./shape.js";
import { SimChain } from "../test/sim-chain.js";

const fixture = (name: string): any =>
  JSON.parse(readFileSync(new URL(`../../spec/api-fixtures/${name}.json`, import.meta.url), "utf8"));
const campaign = fixture("campaign");
const plan = fixture("claim-plan");
const third = fixture("allocation");
const file = parseCampaignFile(
  `${campaign.policyId}.json`,
  JSON.stringify({
    ref: campaign.ref,
    deps: campaign.deps,
    scriptRef: campaign.scriptRef,
    leaves: [...plan.items, third].map((l: any) => ({ beneficiary: l.beneficiary, bundle: l.bundle })),
  }),
);
const [A, B] = plan.items.map((i: any) => i.beneficiary) as [string, string];
const settingsUnit = campaign.deps.settingsPolicy + campaign.deps.settingsTokenName;

let sim: SimChain;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  sim = await SimChain.started(file, 1_797_785_916_599);
  sim.hold(settingsUnit, plan.settings.utxo);
  sim.plant(plan.scriptUtxo);
  app = createApp(new Relayer({ store: storeOf([file]), reader: sim, now: () => 1_797_000_000_000 }));
});

const get = async (path: string) => {
  const response = await app.request(path);
  return { status: response.status, type: response.headers.get("content-type"), body: await response.json() };
};

describe("routes", () => {
  it.each([
    ["/v1/health", "health"],
    ["/v1/campaigns", "campaigns"],
    [`/v1/campaigns/${campaign.policyId}`, "campaign"],
    [`/v1/campaigns/${campaign.policyId}/allocations/${third.beneficiary}`, "allocation"],
    [`/v1/campaigns/${campaign.policyId}/claim-plan?beneficiary=${A}&beneficiary=${B}`, "claim-plan"],
  ])("GET %s answers JSON with the shape of %s", async (path, name) => {
    const { status, type, body } = await get(path);
    expect(status).toBe(200);
    expect(type).toContain("application/json");
    expect(shapeErrors(body, fixture(name))).toEqual([]);
  });

  it("serves the proofs of the fixture through the query string", async () => {
    const { body } = await get(`/v1/campaigns/${campaign.policyId}/claim-plan?beneficiary=${A}&beneficiary=${B}`);
    expect(body.items).toEqual(plan.items);
    expect(body.nextRoot).toBe(plan.nextRoot);
  });
});

describe("positions", () => {
  const owner = file.leaves[0]!.beneficiary;

  it("answers JSON with the shape of its fixture, for a beneficiary that claimed", async () => {
    await sim.claim([owner]);
    const { status, type, body } = await get(`/v1/positions/${owner.hash}`);
    expect(status).toBe(200);
    expect(type).toContain("application/json");
    expect(body.positions).toHaveLength(1);
    expect(shapeErrors(body, fixture("positions"))).toEqual([]);
  });

  it("answers an empty list to a hash with no position", async () => {
    expect((await get(`/v1/positions/${"cd".repeat(28)}`)).body).toEqual({ positions: [], total: 0, limit: 50, offset: 0, truncated: false });
  });

  it.each([
    ["a short hash", `/v1/positions/${"ab".repeat(27)}`],
    ["a long hash", `/v1/positions/${"ab".repeat(29)}`],
    ["uppercase", `/v1/positions/${"AB".repeat(28)}`],
    ["not hex", `/v1/positions/${"zz".repeat(28)}`],
    ["a credential instead of a hash", `/v1/positions/key:${"ab".repeat(28)}`],
  ])("refuses %s as BAD_REQUEST without reading the chain", async (_what, path) => {
    const response = await get(path);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("BAD_REQUEST");
    expect(sim.utxosAsked).toEqual([]);
  });

  it("pages with limit and offset and echoes them", async () => {
    await sim.claim([owner]);
    const { status, body } = await get(`/v1/positions/${owner.hash}?limit=1&offset=1`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ positions: [], total: 1, limit: 1, offset: 1 });
  });

  it.each([
    ["a limit of 0", "limit=0"],
    ["a limit over 50", "limit=51"],
    ["an offset over 1000", "offset=1001"],
    ["a negative offset", "offset=-1"],
    ["a limit that is not a number", "limit=ten"],
    ["a repeated limit", "limit=1&limit=2"],
  ])("refuses %s as BAD_REQUEST without reading the chain", async (_what, query) => {
    const response = await get(`/v1/positions/${owner.hash}?${query}`);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("BAD_REQUEST");
    expect(sim.utxosAsked).toEqual([]);
  });

  it("has no route without a hash, nor under one", async () => {
    expect((await get("/v1/positions")).status).toBe(404);
    expect((await get(`/v1/positions/${"ab".repeat(28)}/more`)).status).toBe(404);
  });

  it("answers a provider failure as the other routes do", async () => {
    sim.failing = true;
    const { status, body } = await get(`/v1/positions/${owner.hash}`);
    expect(status).toBe(502);
    expect(body.error.code).toBe("UPSTREAM_UNAVAILABLE");
  });
});

describe("errors", () => {
  it("answers an unknown campaign like the fixture", async () => {
    const { status, body } = await get(`/v1/campaigns/${"00".repeat(28)}`);
    expect(status).toBe(404);
    expect(shapeErrors(body, fixture("error-not-found"))).toEqual([]);
    expect(body.error.code).toBe("CAMPAIGN_NOT_FOUND");
  });

  it("answers an out-of-sync campaign like the fixture", async () => {
    sim.forceHolder(sim.continuation("dd".repeat(32), "x"));
    const { status, body } = await get(`/v1/campaigns/${campaign.policyId}/claim-plan?beneficiary=${A}`);
    expect(status).toBe(503);
    expect(shapeErrors(body, fixture("error-out-of-sync"))).toEqual([]);
  });

  it.each([
    ["a malformed policy ID", "/v1/campaigns/abc", 400, "BAD_REQUEST"],
    ["no beneficiary", `/v1/campaigns/${campaign.policyId}/claim-plan`, 400, "BAD_REQUEST"],
    ["a malformed credential", `/v1/campaigns/${campaign.policyId}/allocations/nope`, 400, "BAD_REQUEST"],
    ["an unknown route", "/v1/nothing", 404, "NOT_FOUND"],
    ["a path outside /v1", "/campaigns", 404, "NOT_FOUND"],
  ])("answers %s", async (_what, path, status, code) => {
    const response = await get(path);
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(code);
  });

  it("answers a method other than GET as an unknown route", async () => {
    const response = await app.request("/v1/campaigns", { method: "POST" });
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe("NOT_FOUND");
  });

  it("answers a provider failure without saying anything about the provider", async () => {
    sim.failing = true;
    const { status, body } = await get("/v1/campaigns");
    expect(status).toBe(502);
    expect(body.error.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(JSON.stringify(body)).not.toMatch(/http|key|stack/i);
  });

  it("answers an unexpected failure with a generic body, not its message", async () => {
    const lines: string[] = [];
    const broken = createApp(
      {
        health: async () => {
          throw new Error("secret detail at https://provider.example/KEY123");
        },
      } as never,
      { log: (line) => lines.push(line) },
    );
    const response = await broken.request("/v1/health");
    const text = await response.text();
    expect(response.status).toBe(500);
    expect(JSON.parse(text).error.code).toBe("INTERNAL_ERROR");
    expect(text).not.toContain("KEY123");
    expect(text).not.toContain("provider.example");
    expect(lines).toEqual(["unexpected Error"]);
  });
});

describe("rate limit", () => {
  const limited = (perMinute: number, clock = { now: 0 }) =>
    createApp(new Relayer({ store: storeOf([file]), reader: sim, now: () => 1_797_000_000_000 }), {
      limit: { perMinute, now: () => clock.now, addressOf: (c) => c.req.header("x-test-client") ?? "anonymous" },
    });
  const from = (client: string) => ({ headers: { "x-test-client": client } });

  it("answers the request after the quota with RATE_LIMITED and Retry-After", async () => {
    const guarded = limited(2);
    expect((await guarded.request("/v1/health", from("a"))).status).toBe(200);
    expect((await guarded.request("/v1/health", from("a"))).status).toBe(200);
    const refused = await guarded.request("/v1/health", from("a"));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(await refused.json()).toEqual({ error: { code: "RATE_LIMITED", message: "Too many requests. Try again shortly." } });
  });

  it("counts every route, an unknown one included", async () => {
    const guarded = limited(2);
    await guarded.request("/v1/nothing", from("a"));
    await guarded.request("/nothing", from("a"));
    expect((await guarded.request("/v1/health", from("a"))).status).toBe(429);
  });

  it("keeps clients apart and lets one back in when the minute is over", async () => {
    const clock = { now: 0 };
    const guarded = limited(1, clock);
    await guarded.request("/v1/health", from("a"));
    expect((await guarded.request("/v1/health", from("a"))).status).toBe(429);
    expect((await guarded.request("/v1/health", from("b"))).status).toBe(200);
    clock.now = 60_000;
    expect((await guarded.request("/v1/health", from("a"))).status).toBe(200);
  });
});

describe("cross-origin reads", () => {
  const withOrigin = (allowedOrigin: string | null) =>
    createApp(new Relayer({ store: storeOf([file]), reader: sim, now: () => 1_797_000_000_000 }), { allowedOrigin });

  it("allows the configured origin and no other", async () => {
    const guarded = withOrigin("http://localhost:5173");
    const ok = await guarded.request("/v1/health", { headers: { origin: "http://localhost:5173" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const other = await guarded.request("/v1/health", { headers: { origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    expect(other.headers.get("vary")).toBe("Origin");
  });

  it("allows nobody when no origin is configured", async () => {
    const response = await withOrigin(null).request("/v1/health", { headers: { origin: "http://localhost:5173" } });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("lets an error answer be read cross-origin too", async () => {
    const guarded = withOrigin("http://localhost:5173");
    const response = await guarded.request("/v1/nothing", { headers: { origin: "http://localhost:5173" } });
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  });
});

describe("request log", () => {
  it("writes method, path and status, and nothing of the query or the headers", async () => {
    const lines: string[] = [];
    const logged = createApp(new Relayer({ store: storeOf([file]), reader: sim, now: () => 1_797_000_000_000 }), {
      requestLog: (line) => lines.push(line),
    });
    await logged.request(`/v1/campaigns/${campaign.policyId}/claim-plan?beneficiary=${A}`, { headers: { authorization: "Bearer SECRET" } });
    await logged.request("/v1/nothing");
    expect(lines).toEqual([`GET /v1/campaigns/${campaign.policyId}/claim-plan 200`, "GET /v1/nothing 404"]);
  });
});

const BROKEN = `txs/${"b".repeat(64)}`;
const EMPTY = `addresses/addr_test1${"q".repeat(30)}/utxos`;

describe("chain proxy route", () => {
  const seen: { path: string; query: string }[] = [];
  const proxy = {
    get: async (path: string, query: URLSearchParams) => {
      chainRoute(path, query);
      seen.push({ path, query: query.toString() });
      if (path === BROKEN) throw new ApiError("UPSTREAM_UNAVAILABLE");
      if (path === EMPTY) return { status: 404 as const, body: '{"status_code":404}' };
      return { status: 200 as const, body: '{"slot": 7}' };
    },
  };
  const proxied = (extra: object = {}) =>
    createApp(new Relayer({ store: storeOf([file]), reader: sim, now: () => 1_797_000_000_000 }), { chainProxy: proxy as never, ...extra });

  beforeEach(() => {
    seen.length = 0;
  });

  it("hands the path and the query after /v1/chain/ to the proxy and returns what it gives, as JSON", async () => {
    const response = await proxied().request("/v1/chain/blocks/latest?page=2");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).toBe('{"slot": 7}');
    expect(seen).toEqual([{ path: "blocks/latest", query: "page=2" }]);
  });

  it("passes the 404 of the provider on", async () => {
    const response = await proxied().request(`/v1/chain/${EMPTY}`);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('{"status_code":404}');
  });

  it("answers with the error of the proxy, in the format of the API", async () => {
    const response = await proxied().request(`/v1/chain/${BROKEN}`);
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  it.each(["POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"])("refuses %s with ROUTE_NOT_ALLOWED", async (method) => {
    const response = await proxied().request("/v1/chain/blocks/latest", { method });
    expect(response.status).toBe(403);
    if (method !== "HEAD") expect((await response.json()).error.code).toBe("ROUTE_NOT_ALLOWED");
    expect(seen).toEqual([]);
  });

  it("refuses the bare route", async () => {
    for (const path of ["/v1/chain", "/v1/chain/"]) {
      const response = await proxied().request(path);
      expect(response.status).toBe(403);
    }
    expect(seen).toEqual([]);
  });

  it("does not forward anything the client sent in its headers", async () => {
    await proxied().request("/v1/chain/blocks/latest", { headers: { authorization: "Bearer X", cookie: "a=b", "dmtr-api-key": "mine" } });
    expect(seen).toHaveLength(1);
  });

  it("is limited like every other route", async () => {
    const limited = proxied({ limit: { perMinute: 1, now: () => 0, addressOf: () => "a" } });
    expect((await limited.request("/v1/chain/blocks/latest")).status).toBe(200);
    expect((await limited.request("/v1/chain/blocks/latest")).status).toBe(429);
  });

  it("does not exist when no proxy is configured", async () => {
    const response = await createApp(new Relayer({ store: storeOf([file]), reader: sim, now: () => 0 })).request("/v1/chain/blocks/latest");
    expect(response.status).toBe(404);
  });
});

describe("GET /v1/campaigns query", () => {
  it.each([
    "limit=0",
    "limit=51",
    "limit=-1",
    "limit=abc",
    "limit=1.5",
    "limit=1&limit=2",
    "offset=-1",
    "offset=1000001",
    "offset=1e3",
    "q=" + "a".repeat(65),
    "q=a&q=b",
    "q=%00",
    "q=%E2%82%AC",
  ])("refuses %s", async (query) => {
    const response = await app.request(`/v1/campaigns?${query}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
  });

  it("answers the page fields for a valid query", async () => {
    const response = await app.request("/v1/campaigns?limit=5&offset=0&q=%20");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ totalCampaigns: 1, limit: 5, offset: 0 });
  });
});
