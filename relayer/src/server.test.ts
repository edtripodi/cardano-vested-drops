import { readFileSync } from "node:fs";
import { type IncomingMessage, type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Config } from "./config.js";
import { parseCampaignFile, storeOf } from "./registry.js";
import { ChainProxy } from "./proxy.js";
import { startServer } from "./server.js";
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
    leaves: [...plan.items, third].map((l: any) => ({ beneficiary: l.beneficiary, bundle: l.bundle })),
  }),
);

const config = (overrides: Partial<Config> = {}): Config => ({
  port: 0,
  host: "127.0.0.1",
  allowedOrigin: "http://localhost:5173",
  campaignsDir: "campaigns",
  rateLimitPerMinute: 3,
  trustedProxy: false,
  provider: { kind: "blockfrost", url: "https://example.invalid" },
  ...overrides,
});

let running: Awaited<ReturnType<typeof startServer>> | undefined;
afterEach(async () => {
  await running?.close();
  running = undefined;
});

const start = async (overrides: Partial<Config> = {}, lines: string[] = [], proxy?: ChainProxy) => {
  const sim = await SimChain.started(file);
  running = await startServer({
    config: config(overrides),
    store: storeOf([file]),
    reader: sim,
    proxy,
    now: () => 1_797_000_000_000,
    log: (line) => lines.push(line),
  });
  return `http://127.0.0.1:${running.port}`;
};

describe("the chain proxy over a real socket", () => {
  let provider: Server | undefined;
  afterEach(async () => {
    await new Promise<void>((done) => {
      if (provider === undefined) return done();
      provider.close(() => done());
      provider.closeAllConnections();
    });
    provider = undefined;
  });

  it("reads the chain for the browser with the key of the relayer, never one the client sent", async () => {
    let seen: IncomingMessage["headers"] = {};
    let url = "";
    provider = createServer((req, res) => {
      seen = req.headers;
      url = req.url ?? "";
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"slot":141247937}');
    });
    await new Promise<void>((ready) => provider!.listen(0, "127.0.0.1", ready));
    const proxy = new ChainProxy({ url: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`, apiKey: "relayer-key-123" });
    const base = await start({}, [], proxy);
    const response = await fetch(`${base}/v1/chain/blocks/latest?page=1`, {
      headers: { "dmtr-api-key": "client-key", authorization: "Bearer client", cookie: "a=b" },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"slot":141247937}');
    expect(url).toBe("/blocks/latest?page=1");
    expect(seen["dmtr-api-key"]).toBe("relayer-key-123");
    expect(seen.authorization).toBeUndefined();
    expect(seen.cookie).toBeUndefined();
  });

  it("answers a route outside the list without asking the provider", async () => {
    const base = await start({}, [], new ChainProxy({ url: "http://127.0.0.1:1", apiKey: "relayer-key-123" }));
    const response = await fetch(`${base}/v1/chain/scripts/abc`);
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("ROUTE_NOT_ALLOWED");
  });
});

describe("startServer", () => {
  it("listens on the configured address and answers the health route like its fixture", async () => {
    const base = await start();
    const response = await fetch(`${base}/v1/health`);
    expect(response.status).toBe(200);
    expect(shapeErrors(await response.json(), fixture("health"))).toEqual([]);
  });

  it("binds the configured host, not every interface", async () => {
    await start();
    expect(running!.address).toBe("127.0.0.1");
  });

  it("lets browsers of the configured origin read it, and no other", async () => {
    const base = await start();
    const ok = await fetch(`${base}/v1/health`, { headers: { origin: "http://localhost:5173" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const other = await fetch(`${base}/v1/health`, { headers: { origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("limits a client by the address of its socket, whatever X-Forwarded-For says", async () => {
    const base = await start({ rateLimitPerMinute: 2 });
    const asking = (n: number) => fetch(`${base}/v1/health`, { headers: { "x-forwarded-for": `9.9.9.${n}` } });
    expect((await asking(1)).status).toBe(200);
    expect((await asking(2)).status).toBe(200);
    const refused = await asking(3);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBeTruthy();
  });

  it("limits by the last X-Forwarded-For value behind a trusted proxy", async () => {
    const base = await start({ rateLimitPerMinute: 1, trustedProxy: true });
    const via = (address: string) => fetch(`${base}/v1/health`, { headers: { "x-forwarded-for": `6.6.6.6, ${address}` } });
    expect((await via("1.1.1.1")).status).toBe(200);
    expect((await via("1.1.1.1")).status).toBe(429);
    expect((await via("2.2.2.2")).status).toBe(200);
  });

  it("serves a campaign over a real socket and logs the request without its query", async () => {
    const lines: string[] = [];
    const base = await start({}, lines);
    const response = await fetch(`${base}/v1/campaigns/${campaign.policyId}/allocations/${third.beneficiary}?x=secret`);
    expect(response.status).toBe(200);
    expect((await response.json()).claimed).toBe(false);
    expect(lines).toContain(`GET /v1/campaigns/${campaign.policyId}/allocations/${third.beneficiary} 200`);
    expect(lines.join("\n")).not.toContain("secret");
  });

  it("answers only to GET", async () => {
    const base = await start();
    expect((await fetch(`${base}/v1/health`, { method: "POST" })).status).toBe(404);
  });
});
