// What a beneficiary does with a vesting position, on a real Yaci devnet: take
// what has unlocked while the schedule runs, fail as anyone else, and take
// everything once it has ended. Runs only when a devnet is live (INDEXER_URL).

import { MeshWallet, UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { CampaignTree, decodeVestingDatum, type CampaignDatum, type Leaf } from "./campaign-data.js";
import { withdrawable, withdrawFromPosition, type Value } from "./vesting.js";
import {
  type Built,
  canRunDevnetTests,
  keyCredential,
  poll,
  send,
  setupDevnet,
  largestUtxo,
} from "../test-support/devnet.js";

const valueOf = (u: UTxO): Value => Object.fromEntries(u.output.amount.map((a) => [a.unit, BigInt(a.quantity)]));

const newWallet = (provider: Parameters<typeof withdrawFromPosition>[0]["provider"]) => {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  return new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
};

(canRunDevnetTests ? describe : describe.skip)("withdrawing from a vesting position on a Yaci devnet", () => {
  it("takes the unlocked part, refuses anyone else, and takes the rest after the end", async () => {
    const { provider, network, wallet, address, authorityHash, policyId, tokenName, settings, contract, vestingAddress, nowSlot } =
      await setupDevnet();
    const unit = `${policyId}${tokenName}`;

    const leaves: Leaf[] = [
      { beneficiary: keyCredential(authorityHash), bundle: [{ policy: policyId, name: tokenName, total: 1_000n }] },
    ];
    const tree = await CampaignTree.build(leaves);
    const datum: CampaignDatum = {
      root: tree.root,
      authority: keyCredential(authorityHash),
      durationMs: 60_000,
      graceMs: 60_000,
      claimDeadlineMs: Date.now() + 600_000,
      maxRangeWidthMs: 300_000,
      reserve: 2_000_000n,
      allocated: [{ policy: policyId, name: tokenName, total: 1_000n }],
      leaves: 1,
      maxClaimsPerTx: 1,
    };
    const created = await contract.create({
      tokenName: "vested-drop",
      seed: await largestUtxo(provider, address),
      datum,
      settings,
      window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 },
    });
    const createHash = await send(provider, created.tx as unknown as Built);
    const scripts = contract.getScripts(created.ref);
    const campaign = (
      await poll(() => provider.fetchAddressUTxOs(scripts.address), (u) => u.some((x) => x.input.txHash === createHash))
    ).find((x) => x.input.txHash === createHash)!;

    const batch = await tree.planClaims([leaves[0]!.beneficiary]);
    const claim = await contract.claim({
      ref: created.ref,
      utxo: campaign,
      datum,
      items: batch.items,
      nextRoot: batch.nextRoot,
      settings,
      window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 30 },
    });
    const claimHash = await send(provider, claim as unknown as Built);

    const positionAt = async (txHash: string): Promise<UTxO | undefined> =>
      (await provider.fetchAddressUTxOs(vestingAddress)).find((u) => u.input.txHash === txHash);
    const position = (await poll(() => positionAt(claimHash), (u) => u !== undefined))!;
    const terms = decodeVestingDatum(position.output.plutusData!);
    expect(terms.beneficiary).toEqual(keyCredential(authorityHash));

    // Part way through: some has unlocked and the rest stays locked, ada included.
    await poll(async () => Date.now(), (t) => t > terms.startMs + 20_000, 200, 1000);
    const midAt = Date.now() - 2_000;
    const free = withdrawable(valueOf(position), terms, midAt);
    expect(free[unit]).toBeGreaterThan(0n);
    expect(free[unit]).toBeLessThan(1_000n);
    expect(free.lovelace).toBeUndefined();

    // Someone else cannot take it: the beneficiary's signature is missing.
    const stranger = newWallet(provider);
    await stranger.init();
    const strangerAddress = await stranger.getChangeAddress();
    await provider.addressTopup(strangerAddress, "20");
    await poll(() => provider.fetchAddressUTxOs(strangerAddress), (u) => u.length > 0);
    const theft = await withdrawFromPosition({ provider, network, wallet: stranger, utxo: position, position: terms, atMs: midAt });
    const signedByStranger = await stranger.signTx(theft.tx, true);
    const refusal = await provider.submitTx(signedByStranger).then(
      () => "accepted",
      (e: unknown) => (e instanceof Error ? e.message : JSON.stringify(e)),
    );
    expect(refusal).toMatch(/MissingVKeyWitnessesUTXOW/);

    // The beneficiary takes the unlocked part; the position that stays holds exactly the rest, with the same terms.
    const partial = await withdrawFromPosition({ provider, network, wallet, utxo: position, position: terms, atMs: midAt });
    const partialHash = await send(provider, partial as unknown as Built);
    const stays = (await poll(() => positionAt(partialHash), (u) => u !== undefined))!;
    expect(decodeVestingDatum(stays.output.plutusData!)).toEqual(terms);
    const kept = valueOf(stays);
    expect(kept[unit]).toBe(1_000n - free[unit]!);
    expect(kept.lovelace).toBe(valueOf(position).lovelace);

    // After the end everything is free, and nothing stays at the script.
    await poll(async () => Date.now(), (t) => t > terms.endMs + 3_000, 400, 1000);
    const endAt = Date.now() - 2_000;
    expect(withdrawable(kept, terms, endAt)).toEqual(kept);
    const rest = await withdrawFromPosition({ provider, network, wallet, utxo: stays, position: terms, atMs: endAt });
    const restHash = await send(provider, rest as unknown as Built);
    const outputs = await provider.fetchUTxOs(restHash);
    expect(outputs.some((o) => o.output.address === vestingAddress)).toBe(false);
  }, 420_000);
});
