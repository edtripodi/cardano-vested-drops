import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { type Credential } from "cardano-vested-drops-off-chain";

import { ApiError } from "./errors.js";
import { credentialId } from "./credential.js";
import { parseCampaignFile } from "./registry.js";
import { Relayer } from "./service.js";
import { shapeErrors } from "./shape.js";
import { storeOf } from "./registry.js";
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
const [A, B, C] = file.leaves.map((l) => l.beneficiary) as [Credential, Credential, Credential];
const [idA, idB, idC] = [A, B, C].map(credentialId) as [string, string, string];
const settingsUnit = campaign.deps.settingsPolicy + campaign.deps.settingsTokenName;

let sim: SimChain;
let clock: number;
let relayer: Relayer;
const CACHE = 15_000;

beforeEach(async () => {
  sim = await SimChain.started(file, 1_797_785_916_599);
  sim.hold(settingsUnit, plan.settings.utxo);
  sim.plant(plan.scriptUtxo);
  clock = 1_797_000_000_000;
  relayer = new Relayer({ store: storeOf([file]), reader: sim, now: () => clock, cacheMs: CACHE });
});

const fails = async (work: Promise<unknown>, code: string) => {
  const error = await work.then(
    () => null,
    (e) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).code).toBe(code);
  return error as ApiError;
};

describe("health", () => {
  it("has the shape of its fixture", async () => {
    const health = await relayer.health();
    expect(shapeErrors(health, fixture("health"))).toEqual([]);
    expect(health).toMatchObject({ status: "ok", network: "preprod", tipSlot: sim.slot, nowMs: clock });
  });

  it("answers degraded, not an error, when the provider is down", async () => {
    sim.failing = true;
    expect(await relayer.health()).toMatchObject({ status: "degraded", nowMs: clock });
  });

  it("says the browser reads the chain through the relayer's proxy unless told otherwise", async () => {
    expect(await relayer.health()).toMatchObject({ chain: "proxy" });
  });

  it("says when the browser reads the chain directly, also while degraded", async () => {
    const direct = new Relayer({ store: storeOf([file]), reader: sim, now: () => clock, chain: "koios" });
    expect(await direct.health()).toMatchObject({ status: "ok", chain: "koios" });
    sim.failing = true;
    expect(await direct.health()).toMatchObject({ status: "degraded", chain: "koios" });
  });
});

describe("campaigns", () => {
  it("lists a summary with the shape of its fixture", async () => {
    const list = await relayer.campaigns();
    const { campaigns } = list;
    expect(shapeErrors(list, fixture("campaigns"))).toEqual([]);
    expect(campaigns[0]).toMatchObject({
      policyId: file.policyId,
      address: file.address,
      status: "open",
      leavesTotal: 3,
      leavesClaimed: 0,
    });
  });

  it("sums the balance of the campaign output", async () => {
    const { campaigns } = await relayer.campaigns();
    expect(campaigns[0]!.balance).toEqual({ lovelace: "20000000", assets: [] });
  });

  it("shows what was claimed once the cache has expired, and not before", async () => {
    await relayer.campaigns();
    await sim.claim([A]);
    expect((await relayer.campaigns()).campaigns[0]!.leavesClaimed).toBe(0);
    clock += CACHE;
    expect((await relayer.campaigns()).campaigns[0]!.leavesClaimed).toBe(1);
  });

  it("calls a campaign closed from its deadline on", async () => {
    clock = 1_797_785_916_598;
    expect((await relayer.campaigns()).campaigns[0]!.status).toBe("open");
    clock += CACHE + 1;
    expect((await relayer.campaigns()).campaigns[0]!.status).toBe("closed");
  });

  it("calls a campaign nobody holds any more swept, with no balance", async () => {
    await sim.claim([A]);
    sim.sweep();
    const [summary] = (await relayer.campaigns()).campaigns;
    expect(summary).toMatchObject({ status: "swept", leavesClaimed: 1, balance: { lovelace: "0", assets: [] } });
    expect(summary!.claimDeadlineMs).toBe(1_797_785_916_599);
  });

  it("calls a campaign out-of-sync and keeps the leaves it could verify", async () => {
    await sim.claim([A]);
    sim.forceHolder(sim.continuation("dd".repeat(32), "x"));
    const [summary] = (await relayer.campaigns()).campaigns;
    expect(summary).toMatchObject({ status: "out-of-sync", leavesClaimed: 1 });
  });

  it("reports an upstream failure", async () => {
    sim.failing = true;
    await fails(relayer.campaigns(), "UPSTREAM_UNAVAILABLE");
  });
});

describe("campaign detail", () => {
  it("has the shape of its fixture and recomputes nothing it was not given", async () => {
    const detail = await relayer.campaign(file.policyId);
    expect(shapeErrors(detail, fixture("campaign"))).toEqual([]);
    expect(detail).toMatchObject({
      policyId: file.policyId,
      address: file.address,
      ref: campaign.ref,
      deps: campaign.deps,
      vestingAddress: campaign.vestingAddress,
      scriptRef: campaign.scriptRef,
      settings: campaign.settings.creationFee ? { creationFee: "2000000", claimFee: "500000" } : {},
    });
    expect((detail as any).datum.root).toBe(plan.root);
  });

  it("leaves the datum out once the campaign is swept", async () => {
    sim.sweep();
    expect(await relayer.campaign(file.policyId)).not.toHaveProperty("datum");
  });

  it("answers an unknown campaign", async () => {
    await fails(relayer.campaign("00".repeat(28)), "CAMPAIGN_NOT_FOUND");
  });

  it("does not invent fees when Settings cannot be read", async () => {
    sim.hold(settingsUnit, { ...plan.settings.utxo, output: { ...plan.settings.utxo.output, plutusData: "d87980" } });
    await fails(relayer.campaign(file.policyId), "UPSTREAM_UNAVAILABLE");
  });
});

describe("allocation", () => {
  it("has the shape of its fixture and says it was not claimed", async () => {
    const allocation = await relayer.allocation(file.policyId, idC);
    expect(shapeErrors(allocation, fixture("allocation"))).toEqual([]);
    expect(allocation).toMatchObject({ policyId: file.policyId, beneficiary: idC, claimed: false });
  });

  it("says it was claimed once it was", async () => {
    await sim.claim([C]);
    clock += CACHE;
    const allocation = await relayer.allocation(file.policyId, idC);
    expect(shapeErrors(allocation, fixture("allocation-claimed"))).toEqual([]);
    expect(allocation.claimed).toBe(true);
  });

  it("separates a credential that is not a leaf from one that is malformed", async () => {
    await fails(relayer.allocation(file.policyId, "key:" + "99".repeat(28)), "ALLOCATION_NOT_FOUND");
    await fails(relayer.allocation(file.policyId, "99".repeat(28)), "BAD_REQUEST");
    await fails(relayer.allocation("00".repeat(28), idA), "CAMPAIGN_NOT_FOUND");
  });

  it("serves nothing from a campaign it cannot tie to the chain", async () => {
    sim.forceHolder(sim.continuation("dd".repeat(32), "x"));
    await fails(relayer.allocation(file.policyId, idA), "TREE_OUT_OF_SYNC");
  });
});

describe("claim plan", () => {
  it("has the shape of its fixture, with the proofs and the roots of the fixture", async () => {
    const result = await relayer.claimPlan(file.policyId, [idA, idB]);
    expect(shapeErrors(result, plan)).toEqual([]);
    expect(result.root).toBe(plan.root);
    expect(result.nextRoot).toBe(plan.nextRoot);
    expect(result.items).toEqual(plan.items);
    expect((result.datum as any).root).toBe(result.root);
    expect(result.scriptUtxo).toEqual(plan.scriptUtxo);
    expect(result.settings.utxo).toEqual(plan.settings.utxo);
    expect(result.settings).toMatchObject({ creationFee: "2000000", claimFee: "500000" });
  });

  it("proves in the order asked, each against the root the one before leaves", async () => {
    const forward = await relayer.claimPlan(file.policyId, [idA, idB]);
    const backward = await relayer.claimPlan(file.policyId, [idB, idA]);
    expect(forward.nextRoot).toBe(backward.nextRoot);
    expect(backward.items.map((i: any) => i.beneficiary)).toEqual([idB, idA]);
  });

  it("does not change the tree: asking twice gives the same plan", async () => {
    const first = await relayer.claimPlan(file.policyId, [idA]);
    expect(await relayer.claimPlan(file.policyId, [idA])).toEqual(first);
  });

  it("answers null for the script output when it does not hold this campaign's script", async () => {
    const other = { ...plan.scriptUtxo, output: { ...plan.scriptUtxo.output, scriptHash: "00".repeat(28) } };
    sim.plant({ ...other, input: { txHash: "aa".repeat(32), outputIndex: 0 } });
    const otherFile = parseCampaignFile(
      `${campaign.policyId}.json`,
      JSON.stringify({
        ref: campaign.ref,
        deps: campaign.deps,
        scriptRef: { txHash: "aa".repeat(32), outputIndex: 0 },
        leaves: file.leaves.map((l) => ({
          beneficiary: credentialId(l.beneficiary),
          bundle: l.bundle.map((a) => ({ ...a, total: a.total.toString() })),
        })),
      }),
    );
    const r = new Relayer({ store: storeOf([otherFile]), reader: sim, now: () => clock, cacheMs: CACHE });
    expect((await r.claimPlan(file.policyId, [idA])).scriptUtxo).toBeNull();
  });

  it("is not served from the cache: it sees a claim made a moment ago", async () => {
    await relayer.campaigns();
    await sim.claim([A]);
    await fails(relayer.claimPlan(file.policyId, [idA]), "ALLOCATION_ALREADY_CLAIMED");
    const next = await relayer.claimPlan(file.policyId, [idB]);
    expect(next.root).not.toBe(plan.root);
  });

  it("gives the same correct plan to many requests at once", async () => {
    const plans = await Promise.all(Array.from({ length: 8 }, () => relayer.claimPlan(file.policyId, [idA, idB])));
    for (const p of plans) {
      expect(p.items).toEqual(plan.items);
      expect(p.nextRoot).toBe(plan.nextRoot);
    }
  });

  describe("errors, in this order", () => {
    it("BAD_REQUEST for none, repeated, too many or malformed beneficiaries", async () => {
      await fails(relayer.claimPlan(file.policyId, []), "BAD_REQUEST");
      await fails(relayer.claimPlan(file.policyId, [idA, idA]), "BAD_REQUEST");
      await fails(relayer.claimPlan(file.policyId, Array.from({ length: 13 }, (_, i) => "key:" + i.toString(16).padStart(56, "0"))), "BAD_REQUEST");
      await fails(relayer.claimPlan(file.policyId, ["nope"]), "BAD_REQUEST");
    });

    it("BAD_REQUEST for more leaves than the campaign allows in one transaction", async () => {
      const small = await SimChain.started(file, 1_797_785_916_599, 2);
      small.hold(settingsUnit, plan.settings.utxo);
      const r = new Relayer({ store: storeOf([file]), reader: small, now: () => clock, cacheMs: CACHE });
      expect((await r.claimPlan(file.policyId, [idA, idB])).items).toHaveLength(2);
      await fails(r.claimPlan(file.policyId, [idA, idB, idC]), "BAD_REQUEST");
    });

    it("BAD_REQUEST comes before CAMPAIGN_NOT_FOUND", async () => {
      await fails(relayer.claimPlan("00".repeat(28), []), "BAD_REQUEST");
      await fails(relayer.claimPlan("00".repeat(28), [idA]), "CAMPAIGN_NOT_FOUND");
    });

    it("CAMPAIGN_NOT_OPEN when the deadline passed or the campaign was swept", async () => {
      clock = 1_797_785_916_599;
      await fails(relayer.claimPlan(file.policyId, [idA]), "CAMPAIGN_NOT_OPEN");
      clock = 1_797_000_000_000;
      sim.sweep();
      await fails(relayer.claimPlan(file.policyId, [idA]), "CAMPAIGN_NOT_OPEN");
    });

    it("TREE_OUT_OF_SYNC, never a proof it cannot tie to the chain", async () => {
      sim.forceHolder(sim.continuation("dd".repeat(32), "x"));
      await fails(relayer.claimPlan(file.policyId, [idA]), "TREE_OUT_OF_SYNC");
    });

    it("ALLOCATION_NOT_FOUND before ALLOCATION_ALREADY_CLAIMED, and one bad leaf rejects the batch", async () => {
      await sim.claim([A]);
      await fails(relayer.claimPlan(file.policyId, [idA, "key:" + "99".repeat(28)]), "ALLOCATION_NOT_FOUND");
      await fails(relayer.claimPlan(file.policyId, [idB, idA]), "ALLOCATION_ALREADY_CLAIMED");
    });

    it("UPSTREAM_UNAVAILABLE when the provider fails", async () => {
      sim.failing = true;
      await fails(relayer.claimPlan(file.policyId, [idA]), "UPSTREAM_UNAVAILABLE");
    });

    it("recovers after a provider failure instead of staying broken", async () => {
      await relayer.claimPlan(file.policyId, [idA]);
      sim.failing = true;
      await fails(relayer.claimPlan(file.policyId, [idA]), "UPSTREAM_UNAVAILABLE");
      sim.failing = false;
      expect((await relayer.claimPlan(file.policyId, [idA])).nextRoot).toBeDefined();
    });
  });
});

describe("campaigns: pages and search", () => {
  const clones = (n: number, name = "56445f"): CampaignFileLike[] =>
    Array.from({ length: n }, (_, i) => ({
      ...file,
      policyId: (i + 1).toString(16).padStart(2, "0").repeat(28),
      leaves: file.leaves.map((l) => ({ ...l, bundle: l.bundle.map((a) => ({ ...a, name })) })),
    }));
  type CampaignFileLike = typeof file;
  const many = (files: CampaignFileLike[]) => new Relayer({ store: storeOf(files), reader: sim, now: () => clock, cacheMs: CACHE });

  it("answers one page in policy ID order, with the total and where it started", async () => {
    const r = many(clones(9).reverse());
    const first = await r.campaigns({ limit: 4 });
    expect(first.campaigns.map((c) => c.policyId.slice(0, 2))).toEqual(["01", "02", "03", "04"]);
    expect(first).toMatchObject({ totalCampaigns: 9, limit: 4, offset: 0 });
    const last = await r.campaigns({ limit: 4, offset: 8 });
    expect(last.campaigns.map((c) => c.policyId.slice(0, 2))).toEqual(["09"]);
    expect(await r.campaigns({ limit: 4, offset: 40 })).toMatchObject({ campaigns: [], totalCampaigns: 9 });
  });

  it("reads from the chain only the page it answers", async () => {
    const r = many(clones(9));
    let reads = 0;
    const real = sim.utxoHolding.bind(sim);
    sim.utxoHolding = async (unit: string) => (reads++, real(unit));
    await r.campaigns({ limit: 2 });
    const small = reads;
    reads = 0;
    await many(clones(9)).campaigns({ limit: 9 });
    expect(small).toBeLessThan(reads);
  });

  it("searches the policy ID and the asset name, ignoring case and blanks around it", async () => {
    const r = many([...clones(3, "56445f"), ...clones(2, "5a4f4f").map((f, i) => ({ ...f, policyId: "f" + i + "e".repeat(54) }))]);
    expect((await r.campaigns({ q: "  vd_" })).totalCampaigns).toBe(3);
    expect((await r.campaigns({ q: "ZOO" })).totalCampaigns).toBe(2);
    expect((await r.campaigns({ q: "02020202" })).campaigns.map((c) => c.policyId.slice(0, 2))).toEqual(["02"]);
    expect(await r.campaigns({ q: "nothing like it" })).toMatchObject({ campaigns: [], totalCampaigns: 0 });
    expect((await r.campaigns({ q: "" })).totalCampaigns).toBe(5);
  });

  it("a search counts and pages only what it found", async () => {
    const r = many(clones(9));
    const page = await r.campaigns({ q: "0", limit: 2, offset: 1 });
    expect(page.totalCampaigns).toBeGreaterThan(2);
    expect(page.campaigns).toHaveLength(2);
  });
});

describe("campaign page: settings are read once per cache window", () => {
  const counting = () => {
    let reads = 0;
    const real = sim.utxoHolding.bind(sim);
    sim.utxoHolding = async (unit: string) => (reads++, real(unit));
    return () => reads;
  };

  it("does not ask the provider for the Settings again within the cache time, and does after it", async () => {
    const reads = counting();
    await relayer.campaign(file.policyId);
    const first = reads();
    await relayer.campaign(file.policyId);
    expect(reads()).toBe(first);
    clock += CACHE;
    await relayer.campaign(file.policyId);
    expect(reads()).toBeGreaterThan(first);
  });

  it("reads the Settings fresh for a claim plan, whatever the page has cached", async () => {
    await relayer.campaign(file.policyId);
    const reads = counting();
    await relayer.claimPlan(file.policyId, [idA]);
    expect(reads()).toBeGreaterThan(0);
  });

  it("does not keep a failure", async () => {
    sim.failing = true;
    await fails(relayer.campaign(file.policyId), "UPSTREAM_UNAVAILABLE");
    sim.failing = false;
    expect((await relayer.campaign(file.policyId)).policyId).toBe(file.policyId);
  });
});
