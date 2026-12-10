import { randomBytes } from "node:crypto";
import { output, TxBuilder } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { campaignDatumData, vestingDatumData, type Leaf } from "./campaign-data.js";
import { canRunDevnetTests, keyCredential, setupDevnet } from "../test-support/devnet.js";

const asset = (total: bigint) => ({ policy: randomBytes(28).toString("hex"), name: randomBytes(32).toString("hex"), total });

/** The ledger minimum for an output, as the builder reports it for an output holding 1 lovelace. */
async function minimumOf(builder: TxBuilder, wallet: never, o: ReturnType<typeof output>): Promise<bigint> {
  const message = await builder.build([o], { payer: wallet }).then(
    () => "",
    (e: unknown) => String(e instanceof Error ? e.message : e),
  );
  const found = /less than the (\d+) it needs/.exec(message);
  if (!found) throw new Error(`the builder did not report a minimum: ${message}`);
  return BigInt(found[1]!);
}

// The validator's floors, from the spec (§10); the ledger minimum must stay under them.
const MIN_RESERVE = 2_000_000n;
const MIN_CAMPAIGN_EXTRA = 5_000_000n;
const MAX_ASSETS_PER_LEAF = 4;
const MAX_CAMPAIGN_ASSETS = 4;

(canRunDevnetTests ? describe : describe.skip)("ledger minimum of the campaign outputs", () => {
  it("the validator floors cover the smallest position and the largest campaign output", async () => {
    const d = await setupDevnet();
    const builder = new TxBuilder({ network: d.network, provider: d.provider });
    const wallet = d.wallet as never;
    const position = (n: number) => {
      const leaf: Leaf = {
        beneficiary: keyCredential(randomBytes(28).toString("hex")),
        bundle: Array.from({ length: n }, () => asset(10n ** 15n)),
      };
      const value: Record<string, bigint> = { lovelace: 1n };
      for (const a of leaf.bundle) value[a.policy + a.name] = a.total;
      return output({
        address: d.vestingAddress,
        value,
        datum: {
          type: "inline",
          data: vestingDatumData(leaf, keyCredential(d.authorityHash), 1_800_000_000_000, 31_536_000_000, 7_776_000_000),
        },
      });
    };
    const minOne = await minimumOf(builder, wallet, position(1));
    const minMax = await minimumOf(builder, wallet, position(MAX_ASSETS_PER_LEAF));
    console.log(`position: 1 asset ${minOne}, ${MAX_ASSETS_PER_LEAF} assets ${minMax}`);
    expect(minOne).toBeLessThanOrEqual(MIN_RESERVE);
    expect(minMax).toBeGreaterThan(MIN_RESERVE);

    const scripts = d.contract.getScripts({ tokenName: "aa", seed: { txHash: "00".repeat(32), outputIndex: 0 } });
    const allocated = Array.from({ length: MAX_CAMPAIGN_ASSETS }, () => asset(10n ** 18n));
    const value: Record<string, bigint> = { lovelace: 1n, [scripts.unit]: 1n };
    for (const a of allocated) value[a.policy + a.name] = a.total;
    const datum = {
      root: "00".repeat(32),
      authority: keyCredential(d.authorityHash),
      durationMs: 31_536_000_000,
      graceMs: 7_776_000_000,
      claimDeadlineMs: 1_800_000_000_000,
      maxRangeWidthMs: 3_600_000,
      reserve: MIN_RESERVE,
      allocated,
      leaves: 1_000_000,
      maxClaimsPerTx: 12,
    };
    const campaign = await minimumOf(
      builder,
      wallet,
      output({ address: scripts.address, value, datum: { type: "inline", data: campaignDatumData(datum) } }),
    );
    console.log(`campaign with ${MAX_CAMPAIGN_ASSETS} assets: ${campaign}`);
    expect(campaign).toBeLessThanOrEqual(MIN_CAMPAIGN_EXTRA);
  }, 120_000);
});
