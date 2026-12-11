// A whole campaign on a real Yaci devnet: create, claim in a batch, a replayed
// claim and a premature sweep that must be rejected by the validator, and the
// final sweep. Runs only when a devnet is live (INDEXER_URL) and the blueprint
// is bundled.

import { randomBytes } from "node:crypto";

import { slotAt, UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  type CampaignDatum,
  type Leaf,
  CampaignTree,
} from "./campaign-data.js";
import {
  type Built,
  canRunDevnetTests,
  keyCredential,
  largestUtxo,
  poll,
  send,
  setupDevnet,
} from "../test-support/devnet.js";

(canRunDevnetTests ? describe : describe.skip)("campaign on a Yaci devnet", () => {
  it("creates, claims in a batch, rejects a replay and a premature sweep, then sweeps", async () => {
    const { provider, network, address, authorityHash, policyId, tokenName, settings, contract, vestingAddress, nowSlot } =
      await setupDevnet();

    // Three leaves.
    const hashes = [0, 1, 2].map(() => randomBytes(28).toString("hex"));
    const totals = [500n, 2500n, 1200n];
    const leaves: Leaf[] = hashes.map((h, i) => ({
      beneficiary: keyCredential(h),
      bundle: [{ policy: policyId, name: tokenName, total: totals[i]! }],
    }));
    const tree = await CampaignTree.build(leaves);

    const createdAt = Date.now();
    const deadlineMs = createdAt + 150_000;
    let datum: CampaignDatum = {
      root: tree.root,
      authority: keyCredential(authorityHash),
      durationMs: 60_000,
      graceMs: 60_000,
      claimDeadlineMs: deadlineMs,
      maxRangeWidthMs: 300_000,
      reserve: 2_000_000n,
      allocated: [{ policy: policyId, name: tokenName, total: 4200n }],
      leaves: 3,
      maxClaimsPerTx: 3,
    };

    const seed = await largestUtxo(provider, address);
    const created = await contract.create({
      tokenName: "vested-drop",
      seed,
      datum,
      settings,
      window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 },
    });
    console.log(`create tx: ${created.tx.tx.length / 2} bytes`);
    const createHash = await send(provider, created.tx as unknown as Built);
    const scripts = contract.getScripts(created.ref);

    const campaignUtxo = async (txHash: string): Promise<UTxO> =>
      (
        await poll(
          () => provider.fetchAddressUTxOs(scripts.address),
          (u) => u.some((x) => x.input.txHash === txHash),
        )
      ).find((x) => x.input.txHash === txHash)!;
    let utxo = await campaignUtxo(createHash);
    expect(utxo.output.amount.find((a) => a.unit === scripts.unit)?.quantity).toBe("1");

    const window = () => ({ fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 });

    // A batch of two.
    const batch = await tree.planClaims([leaves[0]!.beneficiary, leaves[1]!.beneficiary]);
    const claim2 = await contract.claim({
      ref: created.ref,
      utxo,
      datum,
      items: batch.items,
      nextRoot: batch.nextRoot,
      settings,
      window: window(),
    });
    console.log(`claim x2: ${claim2.tx.length / 2} bytes`);
    const claim2Hash = await send(provider, claim2 as unknown as Built);
    await tree.markClaimed([leaves[0]!.beneficiary, leaves[1]!.beneficiary]);
    datum = { ...datum, root: batch.nextRoot };
    utxo = await campaignUtxo(claim2Hash);
    const positions = (await provider.fetchAddressUTxOs(vestingAddress)).filter((u) => u.input.txHash === claim2Hash);
    expect(positions).toHaveLength(2);

    // Replaying a claimed leaf must fail: the tree an attacker keeps still has it unclaimed.
    const stale = await CampaignTree.build(leaves);
    const replay = await stale.planClaims([leaves[0]!.beneficiary]);
    const replayError = await contract
      .claim({
        ref: created.ref,
        utxo,
        datum,
        items: replay.items,
        nextRoot: replay.nextRoot,
        settings,
        window: window(),
      })
      .then(
        () => "",
        (e: unknown) => String(e instanceof Error ? e.message : e),
      );
    console.log(`replay rejected with: ${replayError.slice(0, 300)}`);
    expect(replayError).toMatch(/script evaluation failed/);

    // Sweeping before the deadline must fail.
    const sweepError = await contract
      .sweep({ ref: created.ref, utxo, datum, window: window() })
      .then(
        () => "",
        (e: unknown) => String(e instanceof Error ? e.message : e),
      );
    console.log(`early sweep rejected with: ${sweepError.slice(0, 300)}`);
    expect(sweepError).toMatch(/script evaluation failed/);

    // The last leaf alone.
    const last = await tree.planClaims([leaves[2]!.beneficiary]);
    const claim1 = await contract.claim({
      ref: created.ref,
      utxo,
      datum,
      items: last.items,
      nextRoot: last.nextRoot,
      settings,
      window: window(),
    });
    console.log(`claim x1: ${claim1.tx.length / 2} bytes`);
    const claim1Hash = await send(provider, claim1 as unknown as Built);
    datum = { ...datum, root: last.nextRoot };
    utxo = await campaignUtxo(claim1Hash);

    // After the deadline the authority sweeps what is left and burns the thread token.
    await poll(async () => Date.now(), (t) => t > deadlineMs + 3_000, 200, 1000);
    const sweepFrom = slotAt(network, deadlineMs + 1, "up");
    const sweep = await contract.sweep({
      ref: created.ref,
      utxo,
      datum,
      window: { fromSlot: sweepFrom, untilSlot: sweepFrom + 120 },
    });
    const sweepHash = await send(provider, sweep as unknown as Built);
    expect(sweepHash).toMatch(/^[0-9a-f]{64}$/);
    const left = await provider.fetchAddressUTxOs(scripts.address);
    expect(left.filter((u) => u.output.amount.some((a) => a.unit === scripts.unit))).toHaveLength(0);
  }, 420_000);

  // The preprod demo's claim fee (0.5 ada) is below the minimum of the fee output: a claim of one
  // leaf has to top the output up, and the validator accepts it (it asks for "at least").
  it("claims one leaf when the claim fee is below the minimum of an output", async () => {
    const { provider, address, authorityHash, policyId, tokenName, settings, contract, nowSlot } = await setupDevnet({
      claimFee: 500_000n,
    });
    const hashes = [0, 1].map(() => randomBytes(28).toString("hex"));
    const leaves: Leaf[] = hashes.map((h) => ({
      beneficiary: keyCredential(h),
      bundle: [{ policy: policyId, name: tokenName, total: 100n }],
    }));
    const tree = await CampaignTree.build(leaves);
    const datum: CampaignDatum = {
      root: tree.root,
      authority: keyCredential(authorityHash),
      durationMs: 60_000,
      graceMs: 60_000,
      claimDeadlineMs: Date.now() + 600_000,
      maxRangeWidthMs: 300_000,
      reserve: 2_000_000n,
      allocated: [{ policy: policyId, name: tokenName, total: 200n }],
      leaves: 2,
      maxClaimsPerTx: 3,
    };
    const created = await contract.create({
      tokenName: "vested-drop-low-fee",
      seed: await largestUtxo(provider, address),
      datum,
      settings,
      window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 },
    });
    const createHash = await send(provider, created.tx as unknown as Built);
    const scripts = contract.getScripts(created.ref);
    const utxo = (
      await poll(
        () => provider.fetchAddressUTxOs(scripts.address),
        (u) => u.some((x) => x.input.txHash === createHash),
      )
    ).find((x) => x.input.txHash === createHash)!;

    const plan = await tree.planClaims([leaves[0]!.beneficiary]);
    const claim = await contract.claim({
      ref: created.ref,
      utxo,
      datum,
      items: plan.items,
      nextRoot: plan.nextRoot,
      settings,
      window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 },
    });
    expect(await send(provider, claim as unknown as Built)).toMatch(/^[0-9a-f]{64}$/);
  }, 240_000);
});
