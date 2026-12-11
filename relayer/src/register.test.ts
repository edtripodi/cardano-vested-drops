import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "./app.js";
import { parseCampaignFile, storeOf } from "./registry.js";
import { MAX_REGISTER_BYTES, Relayer } from "./service.js";
import { shapeErrors } from "./shape.js";
import { RegistryError } from "./registry.js";
import { loadUploads, withUploads } from "./uploads.js";
import { SimChain } from "../test/sim-chain.js";

const fixture = (name: string): any =>
  JSON.parse(readFileSync(new URL(`../../spec/api-fixtures/${name}.json`, import.meta.url), "utf8"));
const campaign = fixture("campaign");
const plan = fixture("claim-plan");
const third = fixture("allocation");
const body = () =>
  JSON.parse(
    JSON.stringify({
      ref: campaign.ref,
      deps: campaign.deps,
      scriptRef: campaign.scriptRef,
      leaves: [...plan.items, third].map((l: any) => ({ beneficiary: l.beneficiary, bundle: l.bundle })),
    }),
  );
const file = parseCampaignFile(`${campaign.policyId}.json`, JSON.stringify(body()));
const settingsUnit = campaign.deps.settingsPolicy + campaign.deps.settingsTokenName;

let sim: SimChain;
let dir: string;
let relayer: Relayer;
let app: ReturnType<typeof createApp>;

const build = (over: { maxLeaves?: number; maxStored?: number; registerPerMinute?: number } = {}) => {
  const uploads = loadUploads(dir);
  const store = withUploads(storeOf([]), uploads);
  relayer = new Relayer({
    store,
    reader: sim,
    now: () => 1_797_000_000_000,
    registration: { deployment: file.deps, uploads, maxLeaves: over.maxLeaves ?? 20, maxStored: over.maxStored ?? 10 },
  });
  app = createApp(relayer, {
    log: () => {},
    registerPerMinute: over.registerPerMinute,
    limit: { perMinute: 1000, now: () => 0, addressOf: () => "client" },
  });
};

beforeEach(async () => {
  sim = await SimChain.started(file, 1_797_785_916_599);
  sim.hold(settingsUnit, plan.settings.utxo);
  sim.plant(plan.scriptUtxo);
  dir = mkdtempSync(join(tmpdir(), "uploads-"));
  build();
});

const post = async (text: string, headers: Record<string, string> = { "content-type": "application/json" }) => {
  const response = await app.request("/v1/campaigns", { method: "POST", headers, body: text });
  return { status: response.status, body: await response.json() as any };
};
const stored = () => readdirSync(dir).filter((n) => n.endsWith(".json"));

describe("POST /v1/campaigns", () => {
  it("keeps a campaign that is on the chain as the file says, and answers its summary", async () => {
    const { status, body: summary } = await post(JSON.stringify(body()));
    expect(status).toBe(200);
    expect(shapeErrors(summary, fixture("campaigns").campaigns[0])).toEqual([]);
    expect(summary.policyId).toBe(campaign.policyId);
    expect(summary.leavesTotal).toBe(3);
    expect(stored()).toEqual([`${campaign.policyId}.json`]);
  });

  it("serves the registered campaign by its policy ID, proofs included, but does not list it", async () => {
    await post(JSON.stringify(body()));
    const [A, B] = plan.items.map((i: any) => i.beneficiary);
    const claim = await app.request(`/v1/campaigns/${campaign.policyId}/claim-plan?beneficiary=${A}&beneficiary=${B}`);
    expect(claim.status).toBe(200);
    expect(((await claim.json()) as any).nextRoot).toBe(plan.nextRoot);
    expect(((await (await app.request("/v1/campaigns")).json()) as any).campaigns).toEqual([]);
  });

  it("is idempotent: a second registration changes nothing", async () => {
    await post(JSON.stringify(body()));
    const again = await post(JSON.stringify(body()));
    expect(again.status).toBe(200);
    expect(stored()).toHaveLength(1);
  });

  it("survives a restart: the kept file loads again", async () => {
    await post(JSON.stringify(body()));
    build();
    const response = await app.request(`/v1/campaigns/${campaign.policyId}`);
    expect(response.status).toBe(200);
  });

  describe("refuses, and keeps nothing", () => {
    const refused = async (text: string, status: number, code: string, headers?: Record<string, string>) => {
      const answer = await post(text, headers);
      expect(answer.status).toBe(status);
      expect(answer.body.error.code).toBe(code);
      expect(stored()).toEqual([]);
      return answer;
    };

    it("leaves that do not give the root the chain holds (VD-14: root of other leaves)", async () => {
      const other = body();
      other.leaves[0]!.bundle[0]!.total = "1";
      const answer = await refused(JSON.stringify(other), 422, "CAMPAIGN_MISMATCH");
      expect(shapeErrors(answer.body, fixture("error-campaign-mismatch"))).toEqual([]);
    });

    it("a leaf missing from the list", async () => {
      const other = body();
      other.leaves.pop();
      await refused(JSON.stringify(other), 422, "CAMPAIGN_MISMATCH");
    });

    it("a campaign that is not on the chain", async () => {
      const other = body();
      other.ref = { ...other.ref, tokenName: "00" };
      await refused(JSON.stringify(other), 422, "CAMPAIGN_MISMATCH");
    });

    it("a campaign built on other Settings, without reading the chain", async () => {
      const other = body();
      other.deps = { ...other.deps, settingsTokenName: "ff" };
      await refused(JSON.stringify(other), 422, "CAMPAIGN_MISMATCH");
      expect(sim.outputsAsked).toEqual([]);
    });

    it("a campaign built on another vesting script", async () => {
      const other = body();
      other.deps = { ...other.deps, vestingScriptHash: "00".repeat(28) };
      await refused(JSON.stringify(other), 422, "CAMPAIGN_MISMATCH");
    });

    it("more leaves than allowed, before reading the chain", async () => {
      build({ maxLeaves: 2 });
      await refused(JSON.stringify(body()), 400, "BAD_REQUEST");
      expect(sim.outputsAsked).toEqual([]);
    });

    it.each([
      ["not JSON", "{"],
      ["an array", "[]"],
      ["an unknown field", JSON.stringify({ ...body(), extra: 1 })],
      ["no leaves", JSON.stringify({ ...body(), leaves: [] })],
      ["a repeated beneficiary", JSON.stringify({ ...body(), leaves: [body().leaves[0], body().leaves[0]] })],
    ])("%s", async (_what, text) => {
      await refused(text, 400, "BAD_REQUEST");
    });

    it("a body over the limit", async () => {
      await refused(" ".repeat(MAX_REGISTER_BYTES + 1), 413, "PAYLOAD_TOO_LARGE");
    });

    it("a body that is not declared as JSON", async () => {
      await refused(JSON.stringify(body()), 400, "BAD_REQUEST", { "content-type": "text/plain" });
    });

    it("a full registry, before reading the chain", async () => {
      build({ maxStored: 0 });
      await refused(JSON.stringify(body()), 503, "REGISTRY_FULL");
      expect(sim.outputsAsked).toEqual([]);
    });

    it("a provider that fails, without telling who", async () => {
      sim.failing = true;
      const answer = await refused(JSON.stringify(body()), 502, "UPSTREAM_UNAVAILABLE");
      expect(JSON.stringify(answer.body)).not.toMatch(/http|key/i);
    });

    it("a campaign whose chain root moved on past the file's leaves", async () => {
      await sim.claim([file.leaves[0]!.beneficiary]);
      sim.forceHolder(sim.continuation("dd".repeat(32), "x"));
      await refused(JSON.stringify(body()), 422, "CAMPAIGN_MISMATCH");
    });
  });

  it("limits registrations per client more tightly than reads", async () => {
    build({ registerPerMinute: 2 });
    expect((await post("{")).status).toBe(400);
    expect((await post("{")).status).toBe(400);
    const third = await post("{");
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("RATE_LIMITED");
    expect((await app.request("/v1/health")).status).toBe(200);
  });
});

describe("GET /v1/deployment", () => {
  it("answers the validator parameters and the Settings UTxO like the fixture", async () => {
    const response = await app.request("/v1/deployment");
    expect(response.status).toBe(200);
    expect(shapeErrors(await response.json(), fixture("deployment"))).toEqual([]);
  });

  it("does not exist, nor does the registration, when it is off", async () => {
    const off = createApp(new Relayer({ store: storeOf([]), reader: sim, now: () => 0 }), { log: () => {} });
    expect((await off.request("/v1/deployment")).status).toBe(404);
    const post = await off.request("/v1/campaigns", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(post.status).toBe(404);
  });
});

describe("the preflight of a browser on the allowed origin", () => {
  it("allows POST and its content type for that origin only", async () => {
    const withOrigin = createApp(relayer, { log: () => {}, allowedOrigin: "https://app.example" });
    const ok = await withOrigin.request("/v1/campaigns", { method: "OPTIONS", headers: { origin: "https://app.example" } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-methods")).toContain("POST");
    const other = await withOrigin.request("/v1/campaigns", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("loadUploads", () => {
  it("stops on a file that is not valid, like the curated directory", () => {
    writeFileSync(join(dir, `${campaign.policyId}.json`), "{}");
    expect(() => loadUploads(dir)).toThrow(RegistryError);
  });

  it("writes the canonical file and leaves no staging file", async () => {
    await post(JSON.stringify(body()));
    expect(readdirSync(dir)).toEqual([`${campaign.policyId}.json`]);
    const text = readFileSync(join(dir, `${campaign.policyId}.json`), "utf8");
    expect(parseCampaignFile(`${campaign.policyId}.json`, text).leaves).toEqual(file.leaves);
  });
});
