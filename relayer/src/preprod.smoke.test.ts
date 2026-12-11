import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { readFileSync } from "node:fs";
import { createProvider } from "cardano-vested-drops-off-chain/node";
import { describe, expect, it } from "vitest";

import { credentialId } from "./credential.js";
import { ChainProxy } from "./proxy.js";
import { providerReader } from "./reader.js";
import { parseCampaignFile, storeOf } from "./registry.js";
import { Relayer } from "./service.js";
import { syncCampaign } from "./sync.js";

// Against the real preprod demo campaign, built from the committed registry file
// (the amounts the chain's root was computed from), never from amounts typed here.
// The chain test runs only with DEMETER_API_KEY set; the key is read from the
// environment and goes nowhere but into the provider, which keeps it out of every error.
// The Koios test needs no key; it runs with KOIOS_SMOKE=1 so that `just test` stays off the network.

const KEY = process.env.DEMETER_API_KEY;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const deployed = read("../../off-chain/deployment/preprod.json");
const campaign = deployed.campaign;
const fileName = `${campaign.policyId}.json`;
const fileText = readFileSync(new URL(`../campaigns/${fileName}`, import.meta.url), "utf8");

describe("the demo campaign's registry file", () => {
  it("gives each beneficiary the total the deployment recorded, in the same order", () => {
    const file = parseCampaignFile(fileName, fileText);
    const fromFile = file.leaves.map((l) => [credentialId(l.beneficiary), l.bundle.map((a) => a.total.toString())]);
    const recorded = campaign.beneficiaries.map((hash: string, i: number) => [`key:${hash}`, [campaign.totals[i]]]);
    expect(fromFile).toEqual(recorded);
  });
});

describe.skipIf(KEY === undefined || KEY === "")("the demo campaign on preprod", () => {
  const file = parseCampaignFile(fileName, fileText);
  const reader = providerReader(
    createProvider({ kind: "blockfrost", url: "https://cardano-preprod.blockfrost-m1.dmtr.host", apiKey: KEY }),
    30_000,
  );

  it("derives its claimed leaves and a root that matches the chain", async () => {
    const state = await syncCampaign(file, reader);
    expect(state.kind).toBe("synced");
    if (state.kind === "synced") {
      expect(state.claimed.size).toBeLessThanOrEqual(file.leaves.length);
      expect(state.datum.root).toBe(state.tree.root);
    } else {
      throw new Error(`out of sync: ${state.reason}`);
    }
  }, 120_000);

  it("serves its summary, detail and Settings through the relayer", async () => {
    const relayer = new Relayer({ store: storeOf([file]), reader, now: () => Date.now() });
    const state = await syncCampaign(file, reader);
    const [summary] = (await relayer.campaigns()).campaigns;
    expect(summary).toMatchObject({ status: "open", leavesTotal: file.leaves.length, leavesClaimed: state.kind === "synced" ? state.claimed.size : -1 });
    const detail = await relayer.campaign(file.policyId);
    expect(detail.settings.feeAddress).toMatch(/^addr_test1/);
  }, 120_000);

  it("lists the positions the claims created, with their datum, and nothing for a hash that has none", async () => {
    const relayer = new Relayer({ store: storeOf([file]), reader, now: () => Date.now() });
    const [first] = campaign.beneficiaries as string[];
    const { positions, truncated } = await relayer.positions(first!);
    expect(truncated).toBe(false);
    expect(positions.length).toBeGreaterThan(0);
    for (const p of positions) {
      expect(p.beneficiary).toEqual({ kind: "key", hash: first });
      expect(p.vesting.length).toBeGreaterThan(0);
      expect(p.startMs).toBeLessThan(p.endMs);
      expect(p.endMs).toBeLessThan(p.recoveryMs);
      expect(p.value.some((a) => a.unit === "lovelace")).toBe(true);
    }
    expect(await relayer.positions("00".repeat(28))).toEqual({ positions: [], total: 0, limit: 50, offset: 0, truncated: false });
  }, 120_000);

  it("reads the chain through the proxy: a block, the campaign output, and an address with nothing", async () => {
    const proxy = new ChainProxy({ url: "https://cardano-preprod.blockfrost-m1.dmtr.host", apiKey: KEY }, { timeoutMs: 30_000 });
    const none = new URLSearchParams();
    const block = await proxy.get("blocks/latest", none);
    expect(block.status).toBe(200);
    expect(Number(JSON.parse(block.body).slot)).toBeGreaterThan(0);
    const outputs = await proxy.get(`addresses/${file.address}/utxos`, new URLSearchParams("count=5"));
    expect(outputs.status).toBe(200);
    expect(JSON.parse(outputs.body).length).toBeGreaterThan(0);
    const unused = serializeAddressObj(pubKeyAddress("00".repeat(28)), 0);
    const empty = await proxy.get(`addresses/${unused}/utxos`, none);
    expect([200, 404]).toContain(empty.status);
  }, 120_000);
});

describe.skipIf(process.env.KOIOS_SMOKE !== "1")("the positions read through Koios on preprod", () => {
  const file = parseCampaignFile(fileName, fileText);
  const reader = providerReader(createProvider({ kind: "koios", url: "https://preprod.koios.rest/api/v1" }), 30_000);

  it("lists the outputs at the campaign address with their inline datum", async () => {
    const outputs = await reader.utxosAt(file.address);
    expect(outputs.length).toBeGreaterThan(0);
    expect(outputs.some((o) => o.output.plutusData !== undefined)).toBe(true);
  }, 120_000);

  it("lists the positions the claims created, and nothing for a hash that has none", async () => {
    const relayer = new Relayer({ store: storeOf([file]), reader, now: () => Date.now() });
    const [first] = campaign.beneficiaries as string[];
    const { positions, truncated } = await relayer.positions(first!);
    expect(truncated).toBe(false);
    expect(positions.length).toBeGreaterThan(0);
    for (const p of positions) {
      expect(p.beneficiary).toEqual({ kind: "key", hash: first });
      expect(p.startMs).toBeLessThan(p.endMs);
      expect(p.value.some((a) => a.unit === "lovelace")).toBe(true);
    }
    expect(await relayer.positions("00".repeat(28))).toEqual({ positions: [], total: 0, limit: 50, offset: 0, truncated: false });
  }, 120_000);
});
