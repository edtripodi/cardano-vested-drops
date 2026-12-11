import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { serializeData } from "@meshsdk/core";
import { type Credential, CampaignTree, campaignDatumData } from "cardano-vested-drops-off-chain";

import { UpstreamError } from "./chain.js";
import { parseCampaignFile } from "./registry.js";
import { credentialId } from "./credential.js";
import { syncCampaign } from "./sync.js";
import { AUTHORITY, SimChain } from "../test/sim-chain.js";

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
const cred = (id: string): Credential => ({ kind: "key", hash: id.slice(4) });
const [A, B, C] = file.leaves.map((l) => l.beneficiary);
const stranger: Credential = { kind: "key", hash: "99".repeat(28) };

const rootWith = async (...claimed: Credential[]) => {
  const tree = await CampaignTree.build(file.leaves);
  await tree.markClaimed(claimed);
  return tree.root;
};

let sim: SimChain;
beforeEach(async () => {
  sim = await SimChain.started(file);
});

describe("syncCampaign", () => {
  it("reads a campaign nobody has claimed from", async () => {
    const state = await syncCampaign(file, sim);
    expect(state.kind).toBe("synced");
    if (state.kind !== "synced") return;
    expect(state.claimed.size).toBe(0);
    expect(state.tree.root).toBe(plan.root);
    expect(state.datum?.root).toBe(plan.root);
    expect(state.utxo?.output.address).toBe(file.address);
  });

  it("finds out which leaves were claimed from the vesting outputs of each batch", async () => {
    await sim.claim([A!, B!]);
    await sim.claim([C!]);
    const state = await syncCampaign(file, sim);
    expect(state.kind).toBe("synced");
    if (state.kind !== "synced") return;
    expect([...state.claimed].sort()).toEqual([A!, B!, C!].map(credentialId).sort());
    expect(state.datum?.root).toBe(state.tree.root);
    expect(state.processed).toHaveLength(3);
  });

  it("does not depend on the order the provider lists the transactions in", async () => {
    await sim.claim([A!]);
    await sim.claim([B!]);
    const state = await syncCampaign(file, sim);
    expect(state.kind).toBe("synced");
  });

  it("asks only for the transactions it has not seen when it syncs again", async () => {
    await sim.claim([A!]);
    const first = await syncCampaign(file, sim);
    await sim.claim([B!]);
    sim.outputsAsked.length = 0;
    const second = await syncCampaign(file, sim, first);
    expect(sim.outputsAsked).toHaveLength(1);
    expect(second.kind).toBe("synced");
    if (second.kind === "synced") expect(second.claimed.size).toBe(2);
  });

  it("gives the same result whether it syncs once or in steps", async () => {
    await sim.claim([A!]);
    await sim.claim([B!]);
    const once = await syncCampaign(file, sim);
    const again = await syncCampaign(file, sim, once);
    expect(again.kind === "synced" && once.kind === "synced" && again.tree.root === once.tree.root).toBe(true);
    expect(again.kind === "synced" && again.claimed.size).toBe(2);
  });

  it("rebuilds from the registry when the chain no longer continues what it had seen", async () => {
    await sim.claim([A!]);
    await sim.claim([B!]);
    const before = await syncCampaign(file, sim);
    await sim.rollback();
    await sim.claim([C!]);
    const after = await syncCampaign(file, sim, before);
    expect(after.kind).toBe("synced");
    if (after.kind === "synced") expect([...after.claimed].sort()).toEqual([A!, C!].map(credentialId).sort());
  });

  it("reports a swept campaign: nobody holds the thread token any more", async () => {
    await sim.claim([A!, B!]);
    sim.sweep();
    const state = await syncCampaign(file, sim);
    expect(state.kind).toBe("synced");
    if (state.kind !== "synced") return;
    expect(state.utxo).toBeNull();
    expect(state.datum.claimDeadlineMs).toBe(sim.claimDeadlineMs);
    expect(state.claimed.size).toBe(2);
  });

  it("does not call a campaign that was never created swept", async () => {
    const empty = new SimChain(file);
    expect(await syncCampaign(file, empty)).toMatchObject({ kind: "out-of-sync", reason: "the campaign is not on the chain" });
  });

  it("ignores a vesting output locked by someone else", async () => {
    sim.raw([
      sim.continuation(plan.root, "x"),
      sim.vestingOutput(stranger, { kind: "key", hash: "77".repeat(28) }),
    ]);
    const state = await syncCampaign(file, sim);
    expect(state.kind).toBe("synced");
  });

  describe("counts as claimed only what the root of the transaction accounts for", () => {
    const rootWith = async (...claimed: Credential[]) => {
      const tree = await CampaignTree.build(file.leaves);
      await tree.markClaimed(claimed);
      return tree.root;
    };
    const claimedIn = async () => {
      const state = await syncCampaign(file, sim);
      return state.kind === "synced" ? [...state.claimed].sort() : state.kind;
    };

    it("ignores an extra vesting output for another leaf that a claim of one leaf carries", async () => {
      sim.raw([sim.continuation(await rootWith(A!), "x"), sim.vestingOutput(A!, AUTHORITY, 1), sim.vestingOutput(B!, AUTHORITY, 2)]);
      expect(await claimedIn()).toEqual([credentialId(A!)]);
    });

    it("ignores an extra vesting output whose datum cannot be read", async () => {
      const junk = sim.vestingOutput(B!);
      junk.output.plutusData = "d87980";
      sim.raw([sim.continuation(await rootWith(A!), "x"), sim.vestingOutput(A!, AUTHORITY, 1), junk]);
      expect(await claimedIn()).toEqual([credentialId(A!)]);
    });

    it("counts a leaf once when a transaction repeats it", async () => {
      sim.raw([sim.continuation(await rootWith(A!), "x"), sim.vestingOutput(A!, AUTHORITY, 1), sim.vestingOutput(A!, AUTHORITY, 2)]);
      expect(await claimedIn()).toEqual([credentialId(A!)]);
    });

    it("does not count a leaf that was already claimed again", async () => {
      await sim.claim([A!]);
      sim.raw([sim.continuation(await rootWith(A!), "x"), sim.vestingOutput(A!)]);
      expect(await claimedIn()).toEqual([credentialId(A!)]);
    });

    it("stops at the first output that cannot be a claim: what follows is not positional", async () => {
      const junk = sim.vestingOutput(B!);
      junk.output.plutusData = "d87980";
      sim.raw([sim.continuation(await rootWith(A!, B!), "x"), sim.vestingOutput(A!, AUTHORITY, 1), junk, sim.vestingOutput(B!, AUTHORITY, 3)]);
      expect(await claimedIn()).toBe("out-of-sync");
    });

    it("does not count a leaf placed after an output that is not a vesting output", async () => {
      const foreign = sim.vestingOutput(B!);
      foreign.output.address = file.address.replace(/.$/, "x");
      sim.raw([
        sim.continuation(await rootWith(A!, B!), "x"),
        sim.vestingOutput(A!, AUTHORITY, 1),
        foreign,
        sim.vestingOutput(B!, AUTHORITY, 3),
      ]);
      expect(await claimedIn()).toBe("out-of-sync");
    });

    it("does not count a leaf locked by someone else, nor what follows it", async () => {
      sim.raw([
        sim.continuation(await rootWith(A!, B!), "x"),
        sim.vestingOutput(A!, AUTHORITY, 1),
        sim.vestingOutput(B!, { kind: "key", hash: "77".repeat(28) }, 2),
      ]);
      expect(await claimedIn()).toBe("out-of-sync");
    });

    it("does not count a leaf that was already claimed, nor what follows it", async () => {
      await sim.claim([A!]);
      sim.raw([sim.continuation(await rootWith(A!, B!), "x"), sim.vestingOutput(A!, AUTHORITY, 1), sim.vestingOutput(B!, AUTHORITY, 2)]);
      expect(await claimedIn()).toBe("out-of-sync");
    });

    it("does not count a leaf a transaction repeats, nor what follows it", async () => {
      sim.raw([
        sim.continuation(await rootWith(A!, B!), "x"),
        sim.vestingOutput(A!, AUTHORITY, 1),
        sim.vestingOutput(A!, AUTHORITY, 2),
        sim.vestingOutput(B!, AUTHORITY, 3),
      ]);
      expect(await claimedIn()).toBe("out-of-sync");
    });

    it("goes out of sync at a transaction whose root its claims do not give, even if a later one is right", async () => {
      sim.raw([sim.continuation("dd".repeat(32), "x")]);
      sim.raw([sim.continuation(await rootWith(A!, B!), "x"), sim.vestingOutput(A!, AUTHORITY, 1), sim.vestingOutput(B!, AUTHORITY, 2)]);
      const state = await syncCampaign(file, sim);
      expect(state).toMatchObject({ kind: "out-of-sync", verifiedClaimed: 0 });
    });

    it("takes the vesting outputs after the continuation, wherever the continuation is", async () => {
      sim.raw([sim.vestingOutput(B!, AUTHORITY, 0), sim.continuation(await rootWith(A!), "x"), sim.vestingOutput(A!, AUTHORITY, 2)]);
      expect(await claimedIn()).toEqual([credentialId(A!)]);
    });
  });

  describe("goes out of sync, never serving a state it cannot tie to the chain", () => {
    it("when a claim names a leaf the registry does not have", async () => {
      await sim.claim([A!]);
      sim.raw([sim.continuation(plan.root, "x"), sim.vestingOutput(stranger)]);
      const state = await syncCampaign(file, sim);
      expect(state).toMatchObject({ kind: "out-of-sync", verifiedClaimed: 1 });
    });

    it("when the root a transaction leaves is not the one the claims give", async () => {
      await sim.claim([A!]);
      sim.raw([sim.continuation("ee".repeat(32), "x"), sim.vestingOutput(B!)]);
      expect(await syncCampaign(file, sim)).toMatchObject({ kind: "out-of-sync", verifiedClaimed: 1 });
    });

    it("when the datum of the campaign output cannot be read", async () => {
      sim.raw([sim.continuation(plan.root, "x", "d87980")]);
      expect(await syncCampaign(file, sim)).toMatchObject({ kind: "out-of-sync", verifiedClaimed: 0 });
    });

    it("when the campaign says it has another number of leaves than the registry", async () => {
      const lying = serializeData(campaignDatumData({ ...sim.datum(plan.root), leaves: 99 }));
      sim.raw([sim.continuation(plan.root, "x", lying)]);
      expect(await syncCampaign(file, sim)).toMatchObject({ kind: "out-of-sync", verifiedClaimed: 0 });
    });

    it("when the campaign UTxO the provider reports has another root than the history gives", async () => {
      await sim.claim([A!]);
      sim.forceHolder(sim.continuation("dd".repeat(32), "x"));
      expect(await syncCampaign(file, sim)).toMatchObject({ kind: "out-of-sync", verifiedClaimed: 1 });
    });

    it("keeps the datum the chain holds, so the campaign can still be shown", async () => {
      await sim.claim([A!]);
      sim.forceHolder(sim.continuation("dd".repeat(32), "x"));
      const state = await syncCampaign(file, sim);
      expect(state.kind === "out-of-sync" && state.datum?.root).toBe("dd".repeat(32));
    });
  });

  it("lets a provider failure through as an upstream error instead of calling it out of sync", async () => {
    sim.failing = true;
    await expect(syncCampaign(file, sim)).rejects.toBeInstanceOf(UpstreamError);
  });
});
