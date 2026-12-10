import {
  type Bundle,
  type CampaignDatum,
  type Credential,
  decodeSettingsDatum,
} from "cardano-vested-drops-off-chain";

import { type ChainReader, type ChainUtxo, UpstreamError } from "./chain.js";
import { credentialAddress, credentialId } from "./credential.js";
import { ApiError } from "./errors.js";
import type { CampaignFile, CampaignStore } from "./registry.js";
import { type SyncState, syncCampaign } from "./sync.js";

export type RelayerOptions = {
  store: CampaignStore;
  reader: ChainReader;
  /** Milliseconds since the POSIX epoch. */
  now: () => number;
  /** How long list, detail and allocation answers may reuse a sync. */
  cacheMs?: number;
};

export type Status = "open" | "closed" | "swept" | "out-of-sync";

const MAX_BATCH = 12;
const DEFAULT_CACHE_MS = 15_000;

const assetsApi = (bundle: Bundle) =>
  bundle.map((a) => ({ policy: a.policy, name: a.name, total: a.total.toString() }));

const datumApi = (d: CampaignDatum) => ({
  root: d.root,
  authority: credentialId(d.authority),
  durationMs: d.durationMs,
  graceMs: d.graceMs,
  claimDeadlineMs: d.claimDeadlineMs,
  maxRangeWidthMs: d.maxRangeWidthMs,
  reserve: d.reserve.toString(),
  allocated: assetsApi(d.allocated),
  leaves: d.leaves,
  maxClaimsPerTx: d.maxClaimsPerTx,
});

const depsApi = (file: CampaignFile) => ({
  vestingScriptHash: file.deps.vestingScriptHash,
  settingsPolicy: file.deps.settingsPolicy,
  settingsTokenName: file.deps.settingsTokenName,
  maxCreationFee: file.deps.maxCreationFee.toString(),
  maxClaimFee: file.deps.maxClaimFee.toString(),
});

/** What the campaign output holds besides its thread token. */
function balanceOf(utxo: ChainUtxo | null, file: CampaignFile) {
  let lovelace = 0n;
  const assets: { policy: string; name: string; total: string }[] = [];
  for (const { unit, quantity } of utxo?.output.amount ?? []) {
    if (unit === "lovelace") lovelace += BigInt(quantity);
    else if (!unit.startsWith(file.policyId)) assets.push({ policy: unit.slice(0, 56), name: unit.slice(56), total: quantity });
  }
  return { lovelace: lovelace.toString(), assets: assets.sort((a, b) => (a.policy + a.name < b.policy + b.name ? -1 : 1)) };
}

function statusOf(state: SyncState, now: number): Status {
  if (state.kind === "out-of-sync") return "out-of-sync";
  if (state.utxo === null) return "swept";
  return now >= state.datum.claimDeadlineMs ? "closed" : "open";
}

function parseCredential(text: string): Credential {
  const match = /^(key|script):([0-9a-f]{56})$/.exec(text);
  if (match === null) throw new ApiError("BAD_REQUEST");
  return { kind: match[1] as Credential["kind"], hash: match[2] as string };
}

/** Each campaign has one writer at a time: the tree it syncs and proves with is mutable. */
type Cell = { tail: Promise<unknown>; state?: SyncState; syncedAt: number };

export class Relayer {
  private readonly cells = new Map<string, Cell>();
  private lastSlot = 0;
  private readonly cacheMs: number;

  constructor(private readonly options: RelayerOptions) {
    this.cacheMs = options.cacheMs ?? DEFAULT_CACHE_MS;
  }

  private get reader() {
    return this.options.reader;
  }

  private get now() {
    return this.options.now;
  }

  private async upstream<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof UpstreamError) throw new ApiError("UPSTREAM_UNAVAILABLE");
      throw error;
    }
  }

  private campaignFile(policyId: string): CampaignFile {
    const file = this.options.store.get(policyId);
    if (file === undefined) throw new ApiError("CAMPAIGN_NOT_FOUND");
    return file;
  }

  /** Run `work` on the synced state of a campaign, alone on that campaign. `maxAgeMs` 0 always reads the chain. */
  private inQueue<T>(file: CampaignFile, maxAgeMs: number, work: (state: SyncState) => Promise<T>): Promise<T> {
    const cell = this.cells.get(file.policyId) ?? { tail: Promise.resolve(), syncedAt: 0 };
    this.cells.set(file.policyId, cell);
    const run = cell.tail.then(async () => {
      const age = this.now() - cell.syncedAt;
      if (cell.state === undefined || age < 0 || age >= maxAgeMs) {
        cell.state = await syncCampaign(file, this.reader, cell.state);
        cell.syncedAt = this.now();
      }
      return work(cell.state);
    });
    cell.tail = run.catch(() => undefined);
    return this.upstream(() => run);
  }

  async health() {
    try {
      this.lastSlot = (await this.reader.tip()).slot;
      return { status: "ok" as const, network: "preprod" as const, tipSlot: this.lastSlot, nowMs: this.now() };
    } catch {
      return { status: "degraded" as const, network: "preprod" as const, tipSlot: this.lastSlot, nowMs: this.now() };
    }
  }

  private summary(file: CampaignFile, state: SyncState) {
    return {
      policyId: file.policyId,
      address: file.address,
      status: statusOf(state, this.now()),
      claimDeadlineMs: state.datum?.claimDeadlineMs ?? 0,
      leavesTotal: file.leaves.length,
      leavesClaimed: state.kind === "synced" ? state.claimed.size : state.verifiedClaimed,
      balance: balanceOf(state.utxo, file),
    };
  }

  async campaigns() {
    const campaigns = await Promise.all(
      this.options.store.list().map((file) => this.inQueue(file, this.cacheMs, async (state) => this.summary(file, state))),
    );
    return { campaigns };
  }

  private async settings(file: CampaignFile) {
    const utxo = await this.reader.utxoHolding(file.deps.settingsPolicy + file.deps.settingsTokenName);
    try {
      if (utxo?.output.plutusData === undefined) throw new Error("no datum");
      const fees = decodeSettingsDatum(utxo.output.plutusData);
      return {
        utxo,
        creationFee: fees.creationFee.toString(),
        claimFee: fees.claimFee.toString(),
        feeAddress: credentialAddress(fees.feeAddress),
      };
    } catch {
      throw new ApiError("UPSTREAM_UNAVAILABLE");
    }
  }

  async campaign(policyId: string) {
    const file = this.campaignFile(policyId);
    const state = await this.inQueue(file, this.cacheMs, async (s) => s);
    const { utxo: _utxo, ...settings } = await this.upstream(() => this.settings(file));
    const swept = state.kind === "synced" && state.utxo === null;
    return {
      ...this.summary(file, state),
      ref: file.ref,
      deps: depsApi(file),
      ...(state.datum !== null && !swept ? { datum: datumApi(state.datum) } : {}),
      settings,
      vestingAddress: credentialAddress({ kind: "script", hash: file.deps.vestingScriptHash }),
      scriptRef: file.scriptRef,
    };
  }

  async allocation(policyId: string, credential: string) {
    const beneficiary = parseCredential(credential);
    const file = this.campaignFile(policyId);
    const id = credentialId(beneficiary);
    const leaf = file.leaves.find((l) => credentialId(l.beneficiary) === id);
    return this.inQueue(file, this.cacheMs, async (state) => {
      if (state.kind === "out-of-sync") throw new ApiError("TREE_OUT_OF_SYNC");
      if (leaf === undefined) throw new ApiError("ALLOCATION_NOT_FOUND");
      return { policyId, beneficiary: id, bundle: assetsApi(leaf.bundle), claimed: state.claimed.has(id) };
    });
  }

  private async scriptUtxo(file: CampaignFile): Promise<ChainUtxo | null> {
    if (file.scriptRef === null) return null;
    const outputs = await this.reader.outputsOf(file.scriptRef.txHash);
    const found = outputs.find((o) => o.input.outputIndex === file.scriptRef?.outputIndex);
    return found?.output.scriptHash === file.policyId ? found : null;
  }

  async claimPlan(policyId: string, beneficiaries: string[]) {
    if (beneficiaries.length === 0 || beneficiaries.length > MAX_BATCH || new Set(beneficiaries).size !== beneficiaries.length) {
      throw new ApiError("BAD_REQUEST");
    }
    const credentials = beneficiaries.map(parseCredential);
    const file = this.campaignFile(policyId);
    const core = await this.inQueue(file, 0, async (state) => {
      const status = statusOf(state, this.now());
      if (status === "swept" || status === "closed") throw new ApiError("CAMPAIGN_NOT_OPEN");
      if (state.kind === "out-of-sync" || state.utxo === null) throw new ApiError("TREE_OUT_OF_SYNC");
      if (credentials.length > state.datum.maxClaimsPerTx) throw new ApiError("BAD_REQUEST");
      const leaves = credentials.map((c) => file.leaves.find((l) => credentialId(l.beneficiary) === credentialId(c)));
      if (leaves.some((l) => l === undefined)) throw new ApiError("ALLOCATION_NOT_FOUND");
      if (credentials.some((c) => state.claimed.has(credentialId(c)))) throw new ApiError("ALLOCATION_ALREADY_CLAIMED");
      const { items, nextRoot } = await state.tree.planClaims(credentials);
      return {
        root: state.datum.root,
        nextRoot,
        utxo: state.utxo,
        datum: datumApi(state.datum),
        items: items.map((item) => ({
          beneficiary: credentialId(item.leaf.beneficiary),
          bundle: assetsApi(item.leaf.bundle),
          proof: item.proof,
        })),
      };
    });
    const [settings, scriptUtxo] = await this.upstream(() => Promise.all([this.settings(file), this.scriptUtxo(file)]));
    return {
      policyId,
      address: file.address,
      ref: file.ref,
      deps: depsApi(file),
      ...core,
      settings,
      scriptUtxo,
    };
  }
}
