// Size and execution budget of `Claim` on a real devnet, over a 1 000-leaf
// campaign: batches of growing size, each submitted before the next is built.
// It prints a table; the assertions only pin what the project relies on.

import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { type CampaignDatum, type Credential, type Leaf, CampaignTree } from "./campaign-data.js";
import {
  type Built,
  canRunDevnetTests,
  keyCredential,
  largestUtxo,
  poll,
  send,
  setupDevnet,
} from "../test-support/devnet.js";

const LEAVES = 1000;
const BATCHES = [1, 4, 8, 12];
const TX_SIZE_LIMIT = 16_384;

const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x));

(canRunDevnetTests ? describe : describe.skip)("claim budget on a Yaci devnet", () => {
  it("claims growing batches over 1 000 leaves", async () => {
    const { provider, network, address, authorityHash, policyId, tokenName, settings, contract, nowSlot } =
      await setupDevnet();

    const leaves: Leaf[] = Array.from({ length: LEAVES }, (_, i) => ({
      beneficiary: keyCredential(randomBytes(28).toString("hex")),
      bundle: [{ policy: policyId, name: tokenName, total: BigInt(1000 + i) }],
    }));
    const tree = await CampaignTree.build(leaves);
    const allocated = leaves.reduce((sum, l) => sum + l.bundle[0]!.total, 0n);

    let datum: CampaignDatum = {
      root: tree.root,
      authority: keyCredential(authorityHash),
      durationMs: 60_000,
      graceMs: 60_000,
      claimDeadlineMs: Date.now() + 900_000,
      maxRangeWidthMs: 300_000,
      reserve: 2_000_000n,
      allocated: [{ policy: policyId, name: tokenName, total: allocated }],
      leaves: LEAVES,
      maxClaimsPerTx: 12,
    };
    const seed = await largestUtxo(provider, address);
    const created = await contract.create({
      tokenName: "vested-drop",
      seed,
      datum,
      settings,
      window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 },
    });
    const createHash = await send(provider, created.tx as unknown as Built);
    const scripts = contract.getScripts(created.ref);
    const find = async (txHash: string) =>
      (
        await poll(
          () => provider.fetchAddressUTxOs(scripts.address),
          (u) => u.some((x) => x.input.txHash === txHash),
        )
      ).find((x) => x.input.txHash === txHash)!;
    let utxo = await find(createHash);
    const deployHash = await send(provider, (await contract.deployScript(created.ref)) as unknown as Built);
    const scriptUtxo = (await provider.fetchUTxOs(deployHash)).find((u) => u.output.scriptRef !== undefined)!;

    const rows: string[] = [];
    let next = 0;
    let largest = 0;
    for (const k of BATCHES) {
      const batch: Credential[] = leaves.slice(next, next + k).map((l) => l.beneficiary);
      const plan = await tree.planClaims(batch);
      const args = {
        ref: created.ref,
        utxo,
        datum,
        items: plan.items,
        nextRoot: plan.nextRoot,
        settings,
        window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 },
      };
      const attached = await contract
        .claim(args)
        .then((t) => `${t.tx.length / 2} B`)
        .catch(() => "does not fit");
      const claim = await contract.claim({ ...args, scriptUtxo });
      const size = claim.tx.length / 2;
      rows.push(
        `k=${String(k).padStart(2)}  attached=${attached}  reference=${size} B (${((100 * size) / TX_SIZE_LIMIT).toFixed(0)}%)  fee=${claim.fee}  exUnits=${show(claim.exUnits)}`,
      );
      const hash = await send(provider, claim as unknown as Built);
      await tree.markClaimed(batch);
      datum = { ...datum, root: plan.nextRoot };
      utxo = await find(hash);
      next += k;
      largest = k;
    }
    console.log("\n" + rows.join("\n"));
    expect(largest).toBeGreaterThanOrEqual(4);
  }, 600_000);
});
