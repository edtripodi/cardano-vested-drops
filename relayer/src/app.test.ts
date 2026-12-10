import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "./app.js";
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
      (line) => lines.push(line),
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
