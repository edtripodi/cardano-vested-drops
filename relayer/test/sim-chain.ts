import { serializeData } from "@meshsdk/core";
import {
  type Bundle,
  type CampaignDatum,
  type Credential,
  CampaignTree,
  campaignDatumData,
  vestingDatumData,
} from "cardano-vested-drops-off-chain";

import { type ChainReader, type ChainTxRef, type ChainUtxo, UpstreamError } from "../src/chain.js";
import { credentialAddress, credentialId } from "../src/credential.js";
import type { CampaignFile } from "../src/registry.js";

export const AUTHORITY: Credential = { kind: "key", hash: "ab".repeat(28) };

type SimTx = {
  hash: string;
  slot: number;
  index: number;
  touches: string[];
  outputs: ChainUtxo[];
  claims: Credential[];
};

/**
 * A chain that holds one campaign and plays its life: create, claim in
 * batches, sweep. The tree, the roots and the datums are the real ones; only
 * the provider is simulated.
 */
export class SimChain implements ChainReader {
  readonly txs: SimTx[] = [];
  readonly outputsAsked: string[] = [];
  readonly utxosAsked: string[] = [];
  slot = 5_000_000;
  failing = false;
  private holder: ChainUtxo | null = null;
  private readonly extraHolders = new Map<string, ChainUtxo>();
  private tree!: CampaignTree;
  private claimed = new Set<string>();
  private made = 0;
  private readonly planted = new Map<string, ChainUtxo[]>();

  readonly unit: string;
  readonly vestingAddress: string;

  constructor(
    readonly file: CampaignFile,
    readonly claimDeadlineMs = 4_102_444_800_000,
    readonly maxClaimsPerTx = 12,
  ) {
    this.unit = file.policyId + file.ref.tokenName;
    this.vestingAddress = credentialAddress({ kind: "script", hash: file.deps.vestingScriptHash });
  }

  static async started(file: CampaignFile, claimDeadlineMs?: number, maxClaimsPerTx?: number): Promise<SimChain> {
    const sim = new SimChain(file, claimDeadlineMs, maxClaimsPerTx);
    sim.tree = await CampaignTree.build(file.leaves);
    sim.push([sim.continuation(sim.tree.root, `${sim.txs.length}`)], [file.address]);
    return sim;
  }

  private pending(): Bundle {
    const sums = new Map<string, { policy: string; name: string; total: bigint }>();
    for (const leaf of this.file.leaves) {
      if (this.claimed.has(credentialId(leaf.beneficiary))) continue;
      for (const a of leaf.bundle) {
        const key = a.policy + a.name;
        const seen = sums.get(key);
        sums.set(key, { ...a, total: (seen?.total ?? 0n) + a.total });
      }
    }
    return [...sums.values()].sort((a, b) => (a.policy + a.name < b.policy + b.name ? -1 : 1));
  }

  datum(root: string): CampaignDatum {
    return {
      root,
      authority: AUTHORITY,
      durationMs: 600_000,
      graceMs: 300_000,
      claimDeadlineMs: this.claimDeadlineMs,
      maxRangeWidthMs: 3_600_000,
      reserve: 2_000_000n,
      allocated: this.pending(),
      leaves: this.file.leaves.length,
      maxClaimsPerTx: this.maxClaimsPerTx,
    };
  }

  /** The campaign UTxO a transaction leaves, with `plutusData` overridable to break it. */
  continuation(root: string, txHash: string, plutusData?: string): ChainUtxo {
    return {
      input: { txHash, outputIndex: 0 },
      output: {
        address: this.file.address,
        amount: [
          { unit: "lovelace", quantity: "20000000" },
          { unit: this.unit, quantity: "1" },
        ],
        plutusData: plutusData ?? serializeData(campaignDatumData(this.datum(root))),
      },
    };
  }

  vestingOutput(beneficiary: Credential, locker: Credential = AUTHORITY, index = 1): ChainUtxo {
    const leaf = this.file.leaves.find((l) => credentialId(l.beneficiary) === credentialId(beneficiary));
    return {
      input: { txHash: "pending", outputIndex: index },
      output: {
        address: this.vestingAddress,
        amount: [{ unit: "lovelace", quantity: "4000000" }],
        plutusData: serializeData(
          vestingDatumData(leaf ?? { beneficiary, bundle: [] }, locker, 1_000, 600_000, 300_000),
        ),
      },
    };
  }

  private push(outputs: ChainUtxo[], touches: string[], claims: Credential[] = []): string {
    const hash = (++this.made).toString(16).padStart(64, "0");
    const fixed = outputs.map((o, i) => ({ ...o, input: { txHash: hash, outputIndex: i } }));
    this.txs.push({ hash, slot: 100 + this.txs.length, index: 0, touches, outputs: fixed, claims });
    this.holder = fixed.find((o) => o.output.address === this.file.address) ?? null;
    return hash;
  }

  /** A claim of these leaves, with the on-chain root the honest validator leaves. */
  async claim(beneficiaries: Credential[]): Promise<string> {
    await this.tree.markClaimed(beneficiaries);
    for (const b of beneficiaries) this.claimed.add(credentialId(b));
    return this.push(
      [this.continuation(this.tree.root, "x"), ...beneficiaries.map((b, i) => this.vestingOutput(b, AUTHORITY, i + 1))],
      [this.file.address],
      beneficiaries,
    );
  }

  /** A transaction that lets anything through: for tests that break the chain on purpose. */
  raw(outputs: ChainUtxo[]): string {
    return this.push(outputs, [this.file.address]);
  }

  sweep(): string {
    return this.push([], [this.file.address]);
  }

  /** The chain forgets its last transaction, as a rollback does. */
  async rollback(): Promise<void> {
    this.txs.pop();
    this.tree = await CampaignTree.build(this.file.leaves);
    this.claimed = new Set();
    for (const credential of this.txs.flatMap((t) => t.claims)) {
      await this.tree.markClaimed([credential]);
      this.claimed.add(credentialId(credential));
    }
    const last = [...this.txs].reverse().find((t) => t.outputs.some((o) => o.output.address === this.file.address));
    this.holder = last?.outputs.find((o) => o.output.address === this.file.address) ?? null;
  }

  /** Make `unit` held by this output (the Settings token, for instance). */
  hold(unit: string, utxo: ChainUtxo): void {
    this.extraHolders.set(unit, utxo);
  }

  /** An output that exists on the chain apart from the campaign's history (a reference script, say). */
  plant(utxo: ChainUtxo): void {
    this.planted.set(utxo.input.txHash, [...(this.planted.get(utxo.input.txHash) ?? []), utxo]);
  }

  /** The campaign UTxO as the provider reports it, whatever the history says. */
  forceHolder(utxo: ChainUtxo | null): void {
    this.holder = utxo;
  }

  private check(): void {
    if (this.failing) throw new UpstreamError();
  }

  async tip() {
    this.check();
    return { slot: this.slot };
  }

  async utxoHolding(unit: string) {
    this.check();
    return unit === this.unit ? this.holder : (this.extraHolders.get(unit) ?? null);
  }

  async utxosAt(address: string) {
    this.check();
    this.utxosAsked.push(address);
    return [...this.txs.flatMap((t) => t.outputs), ...[...this.planted.values()].flat()].filter(
      (o) => o.output.address === address,
    );
  }

  async txsAt(address: string): Promise<ChainTxRef[]> {
    this.check();
    return this.txs
      .filter((t) => t.touches.includes(address))
      .map(({ hash, slot, index }) => ({ hash, slot, index }))
      .reverse();
  }

  async outputsOf(hash: string) {
    this.check();
    this.outputsAsked.push(hash);
    return this.planted.get(hash) ?? this.txs.find((t) => t.hash === hash)?.outputs ?? [];
  }
}
