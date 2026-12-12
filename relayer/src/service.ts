import {
  type Bundle,
  type CampaignDatum,
  type CampaignDeps,
  type Credential,
  decodeSettingsDatum,
  decodeVestingDatum,
} from "cardano-vested-drops-off-chain";

import { type ChainReader, type ChainUtxo, UpstreamError } from "./chain.js";
import { credentialAddress, credentialId } from "./credential.js";
import { ApiError } from "./errors.js";
import { type CampaignFile, type CampaignStore, RegistryError, parseCampaignText } from "./registry.js";
import { type SyncState, syncCampaign } from "./sync.js";
import type { UploadedStore } from "./uploads.js";

export type RelayerOptions = {
  store: CampaignStore;
  reader: ChainReader;
  /** Milliseconds since the POSIX epoch. */
  now: () => number;
  /** How long list, detail and allocation answers may reuse a sync. */
  cacheMs?: number;
  /** How a browser reads the chain: through this relayer's proxy, or straight from the public Koios API. */
  chain?: "proxy" | "koios";
  /**
   * What sponsors may register: the validator parameters of this deployment (a
   * campaign built on other Settings or another vesting script is not ours to
   * serve) and where the verified ones are kept. Without it there is no
   * `/v1/deployment` and no registration.
   */
  registration?: { deployment: CampaignDeps; uploads: UploadedStore; maxLeaves: number; maxStored: number };
};

export type Status = "open" | "closed" | "swept" | "out-of-sync";

const MAX_BATCH = 12;
/** A campaign file of `maxLeaves` leaves with long asset names is far below this. */
/** Leaves of a campaign registered through the API (the creating form allows fewer). */
export const LIST_LIMITS = { defaultLimit: 20, maxLimit: 50, maxOffset: 1_000_000, maxQuery: 64 };

export type ListQuery = { limit: number; offset: number; q: string };

const searchTexts = new WeakMap<CampaignFile, string>();

/** What a search looks in: the policy ID and the names of the assets the campaign distributes, lowercase. */
function searchText(file: CampaignFile): string {
  let text = searchTexts.get(file);
  if (text === undefined) {
    const names = new Set<string>();
    for (const leaf of file.leaves) {
      for (const asset of leaf.bundle) names.add(Buffer.from(asset.name, "hex").toString("utf8").replace(/[^\x20-\x7e]/g, ""));
    }
    text = [file.policyId, ...names].join("\n").toLowerCase();
    searchTexts.set(file, text);
  }
  return text;
}

/** What `/v1/positions` reads and keeps: spec/api.md §4. */
const POSITIONS = { cacheMs: 10_000, failureMs: 2_000, maxRead: 1_000 };
/** A page of positions is at most `maxLimit`; `maxOffset` is how many outputs of the address are read. */
export const POSITION_LIMITS = { maxLimit: 50, maxOffset: POSITIONS.maxRead };

export type PositionsQuery = { limit: number; offset: number };
const KEY_HASH = /^[0-9a-f]{56}$/;

type PositionsAnswer = { positions: ReturnType<typeof positionApi>[]; total: number; limit: number; offset: number; truncated: boolean };

type Decoded = { utxo: ChainUtxo; datum: ReturnType<typeof decodeVestingDatum> };
/** What the relayer keeps of an address: the positions of its first `maxRead` outputs, and how many outputs it had. */
type Listing = { entries: Decoded[]; total: number };

const byOutput = (a: ChainUtxo, b: ChainUtxo) =>
  a.input.txHash < b.input.txHash ? -1 : a.input.txHash > b.input.txHash ? 1 : a.input.outputIndex - b.input.outputIndex;

function positionApi(utxo: ChainUtxo, datum: ReturnType<typeof decodeVestingDatum>) {
  return {
    utxo: { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex },
    value: utxo.output.amount.map(({ unit, quantity }) => ({ unit, quantity })),
    vesting: datum.vesting.map((a) => ({
      unit: a.policy === "" && a.name === "" ? "lovelace" : a.policy + a.name,
      total: a.total.toString(),
    })),
    beneficiary: { kind: datum.beneficiary.kind, hash: datum.beneficiary.hash },
    locker: { kind: datum.locker.kind, hash: datum.locker.hash },
    startMs: datum.startMs,
    endMs: datum.endMs,
    recoveryMs: datum.recoveryMs,
  };
}

export const MAX_UPLOAD_LEAVES = 20;
export const MAX_REGISTER_BYTES = 64 * 1024;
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
    const chain = this.options.chain ?? "proxy";
    try {
      this.lastSlot = (await this.reader.tip()).slot;
      return { status: "ok" as const, network: "preprod" as const, chain, tipSlot: this.lastSlot, nowMs: this.now() };
    } catch {
      return { status: "degraded" as const, network: "preprod" as const, chain, tipSlot: this.lastSlot, nowMs: this.now() };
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

  /**
   * One page of the curated campaigns, in policy ID order, filtered by `q`. Only the page is read from
   * the chain; the filter and the order come from the files.
   */
  async campaigns(query: Partial<ListQuery> = {}) {
    const { limit = LIST_LIMITS.defaultLimit, offset = 0, q = "" } = query;
    const wanted = q.trim().toLowerCase();
    const matching = this.options.store
      .list()
      .filter((file) => wanted === "" || searchText(file).includes(wanted))
      .sort((a, b) => (a.policyId < b.policyId ? -1 : a.policyId > b.policyId ? 1 : 0));
    const page = matching.slice(offset, offset + limit);
    const campaigns = await Promise.all(page.map((file) => this.inQueue(file, this.cacheMs, async (state) => this.summary(file, state))));
    return { campaigns, totalCampaigns: matching.length, limit, offset };
  }

  private async settings(deps: CampaignDeps) {
    const utxo = await this.reader.utxoHolding(deps.settingsPolicy + deps.settingsTokenName);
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

  private readonly settingsCache = new Map<string, { at: number; value: ReturnType<Relayer["settings"]> }>();

  /** The Settings of the campaign page: read again only after `cacheMs`, a failure is not kept. A claim plan reads them fresh. */
  private recentSettings(deps: CampaignDeps) {
    const key = deps.settingsPolicy + deps.settingsTokenName;
    const kept = this.settingsCache.get(key);
    if (kept !== undefined && this.now() - kept.at < this.cacheMs) return kept.value;
    const entry = { at: this.now(), value: this.settings(deps) };
    this.settingsCache.set(key, entry);
    entry.value.catch(() => {
      if (this.settingsCache.get(key) === entry) this.settingsCache.delete(key);
    });
    return entry.value;
  }

  async campaign(policyId: string) {
    const file = this.campaignFile(policyId);
    const state = await this.inQueue(file, this.cacheMs, async (s) => s);
    const { utxo: _utxo, ...settings } = await this.upstream(() => this.recentSettings(file.deps));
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
    // The registry knows the leaves: whoever is not in it costs no read of the chain.
    if (credentials.some((c) => !file.leaves.some((l) => credentialId(l.beneficiary) === credentialId(c)))) throw new ApiError("ALLOCATION_NOT_FOUND");
    const core = await this.inQueue(file, 0, async (state) => {
      const status = statusOf(state, this.now());
      if (status === "swept" || status === "closed") throw new ApiError("CAMPAIGN_NOT_OPEN");
      if (state.kind === "out-of-sync" || state.utxo === null) throw new ApiError("TREE_OUT_OF_SYNC");
      if (credentials.length > state.datum.maxClaimsPerTx) throw new ApiError("BAD_REQUEST");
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
    const [settings, scriptUtxo] = await this.upstream(() => Promise.all([this.settings(file.deps), this.scriptUtxo(file)]));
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

  private readonly listings = new Map<string, { at: number; ttl: number; value: Promise<Listing> }>();

  /**
   * The positions at a vesting address, read at most once in `POSITIONS.cacheMs` whoever asks. A failure is
   * kept for `POSITIONS.failureMs`: the read it replaces may still be running, and each new request must
   * not start another. Only what was decoded is kept, never the raw list, which anyone can make long.
   */
  private listing(address: string): Promise<Listing> {
    const now = this.now();
    const kept = this.listings.get(address);
    if (kept !== undefined && now - kept.at >= 0 && now - kept.at < kept.ttl) return kept.value;
    const entry = {
      at: now,
      ttl: POSITIONS.cacheMs,
      value: this.reader.utxosAt(address).then((utxos): Listing => {
        const entries: Decoded[] = [];
        for (const utxo of utxos.sort(byOutput).slice(0, POSITIONS.maxRead)) {
          if (utxo.output.plutusData === undefined) continue;
          try {
            entries.push({ utxo, datum: decodeVestingDatum(utxo.output.plutusData) });
          } catch {
            // Anyone may send an output with any datum to the script address: what is not a position is not listed.
          }
        }
        return { entries, total: utxos.length };
      }),
    };
    this.listings.set(address, entry);
    entry.value.catch(() => {
      entry.at = this.now();
      entry.ttl = POSITIONS.failureMs;
    });
    return entry.value;
  }

  /**
   * One page of the vesting positions of a payment-key hash, most urgent first. The chain is read at most once in
   * `POSITIONS.cacheMs` per vesting address, so a position already withdrawn may show for that long.
   */
  async positions(beneficiary: string, query: Partial<PositionsQuery> = {}): Promise<PositionsAnswer> {
    if (!KEY_HASH.test(beneficiary)) throw new ApiError("BAD_REQUEST");
    const { limit = POSITION_LIMITS.maxLimit, offset = 0 } = query;
    return this.upstream(() => this.readPositions(beneficiary, limit, offset));
  }

  private async readPositions(beneficiary: string, limit: number, offset: number): Promise<PositionsAnswer> {
    const hashes = new Set(this.options.store.list().map((file) => file.deps.vestingScriptHash));
    const listings = await Promise.all([...hashes].map((hash) => this.listing(credentialAddress({ kind: "script", hash }))));
    const own = listings.flatMap((l) => l.entries).filter((e) => e.datum.beneficiary.hash === beneficiary);
    own.sort((a, b) => a.datum.recoveryMs - b.datum.recoveryMs || byOutput(a.utxo, b.utxo));
    return {
      positions: own.slice(offset, offset + limit).map(({ utxo, datum }) => positionApi(utxo, datum)),
      total: own.length,
      limit,
      offset,
      // A provider that cuts its list at the limit looks like one that has exactly that many.
      truncated: listings.some((l) => l.total >= POSITIONS.maxRead),
    };
  }

  /** Whether this relayer takes registrations and says what a sponsor needs to create a campaign. */
  get registrationOn(): boolean {
    return this.options.registration !== undefined;
  }

  private get registration() {
    const registration = this.options.registration;
    if (registration === undefined) throw new ApiError("NOT_FOUND");
    return registration;
  }

  /** What a client needs to build a campaign of this deployment: the validator parameters and the Settings UTxO. */
  async deployment() {
    const { deployment, maxLeaves } = this.registration;
    const settings = await this.upstream(() => this.settings(deployment));
    return {
      deps: {
        vestingScriptHash: deployment.vestingScriptHash,
        settingsPolicy: deployment.settingsPolicy,
        settingsTokenName: deployment.settingsTokenName,
        maxCreationFee: deployment.maxCreationFee.toString(),
        maxClaimFee: deployment.maxClaimFee.toString(),
      },
      settings,
      vestingAddress: credentialAddress({ kind: "script", hash: deployment.vestingScriptHash }),
      limits: { maxLeaves },
    };
  }

  /**
   * Keep the leaves of a campaign a sponsor created. The file is not trusted: it
   * is kept only if the campaign is on the chain, built on this deployment, and
   * the chain's root is the root of these leaves, so a registered campaign gives
   * nobody more than the chain already does.
   */
  async register(text: string) {
    const { deployment, uploads, maxLeaves, maxStored } = this.registration;
    if (text.length > MAX_REGISTER_BYTES) throw new ApiError("PAYLOAD_TOO_LARGE");
    let file: CampaignFile;
    try {
      file = parseCampaignText(text);
    } catch (error) {
      if (error instanceof RegistryError) throw new ApiError("BAD_REQUEST");
      throw error;
    }
    if (file.leaves.length > maxLeaves) throw new ApiError("BAD_REQUEST");
    const same = (Object.keys(deployment) as (keyof CampaignDeps)[]).every((k) => file.deps[k] === deployment[k]);
    if (!same) throw new ApiError("CAMPAIGN_MISMATCH");

    const known = this.options.store.get(file.policyId);
    if (known === undefined && uploads.size >= maxStored) throw new ApiError("REGISTRY_FULL");
    const verified = known ?? file;
    const state = await this.readNow(verified);
    if (state.kind !== "synced" || state.utxo === null) throw new ApiError("CAMPAIGN_MISMATCH");

    if (known === undefined) {
      // No await between the check and the write: two registrations cannot both take the last place.
      if (uploads.size >= maxStored) throw new ApiError("REGISTRY_FULL");
      uploads.add(file);
    }
    return this.summary(verified, state);
  }

  /** The state of a campaign read from the chain now, whether or not the store holds it yet. */
  private readNow(file: CampaignFile): Promise<SyncState> {
    return this.upstream(() => syncCampaign(file, this.reader));
  }
}
