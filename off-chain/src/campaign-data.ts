import { Trie } from "@aiken-lang/merkle-patricia-forestry";
import { deserializeDatum, hexToBytes, mConStr0, mConStr1, mConStr2 } from "@meshsdk/core";
import blake2b from "blake2b";

// Data shapes shared with the on-chain `campaign` validator (see spec/vested-drops.md).
// Pure: no network, no wallet. Everything here is checked against the Aiken
// side in campaign-data.test.ts.

export type Credential = { kind: "key" | "script"; hash: string };

/** One asset of a bundle. `policy` and `name` are hex; `total` is the quantity. */
export type VestedAsset = { policy: string; name: string; total: bigint };

/** What a leaf allocates: non-empty, ascending by (policy, name), no ada. */
export type Bundle = VestedAsset[];

export type Leaf = { beneficiary: Credential; bundle: Bundle };

export type CampaignDatum = {
  root: string;
  authority: Credential;
  durationMs: number;
  graceMs: number;
  claimDeadlineMs: number;
  maxRangeWidthMs: number;
  reserve: bigint;
  allocated: Bundle;
  leaves: number;
  maxClaimsPerTx: number;
};

/** The marker a claimed leaf holds; no 32-byte hash equals it. */
export const CLAIMED_MARKER = "00";

// ----- Plutus data CBOR, byte for byte as Aiken's `cbor.serialise` writes it -----

function cborHead(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  throw new Error("Value too large for this encoder");
}

function cborBytes(hex: string): number[] {
  const bytes = Array.from(hexToBytes(hex));
  if (bytes.length > 64) throw new Error("Byte strings over 64 bytes are not used in a bundle");
  return [...cborHead(2, bytes.length), ...bytes];
}

function cborUint(n: bigint): number[] {
  if (n < 0n) throw new Error("Negative amounts are not allowed in a bundle");
  if (n < 0x10000n) return cborHead(0, Number(n));
  if (n <= 0xffffffffn) {
    const v = Number(n);
    return [0x1a, (v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  }
  if (n <= 0xffffffffffffffffn) {
    const out = [0x1b];
    for (let shift = 56n; shift >= 0n; shift -= 8n) out.push(Number((n >> shift) & 0xffn));
    return out;
  }
  throw new Error("Amount does not fit in 64 bits");
}

/** CBOR of the bundle as a Plutus list of `VestedAsset` constructors. */
export function bundleCbor(bundle: Bundle): Uint8Array {
  const out: number[] = [0x9f];
  for (const asset of bundle) {
    out.push(0xd8, 0x79, 0x9f, ...cborBytes(asset.policy), ...cborBytes(asset.name), ...cborUint(asset.total), 0xff);
  }
  out.push(0xff);
  return Uint8Array.from(out);
}

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

function blake2b256(bytes: Uint8Array): Uint8Array {
  return blake2b(32).update(bytes).digest();
}

/** The value a leaf commits to: `blake2b_256(serialise(bundle))`, hex. */
export function leafValue(bundle: Bundle): string {
  return toHex(blake2b256(bundleCbor(bundle)));
}

/** Leaf key: one byte for the credential kind, then its 28-byte hash, hex. */
export function leafKey(credential: Credential): string {
  return (credential.kind === "key" ? "00" : "01") + credential.hash;
}

// ----- Mesh Data of the on-chain types -----

export const credentialData = (c: Credential) =>
  c.kind === "key" ? mConStr0([c.hash]) : mConStr1([c.hash]);

export const bundleData = (bundle: Bundle) =>
  bundle.map((a) => mConStr0([a.policy, a.name, a.total]));

const none = () => mConStr1([]);

export const campaignDatumData = (d: CampaignDatum) =>
  mConStr0([
    d.root,
    credentialData(d.authority),
    d.durationMs,
    d.graceMs,
    d.claimDeadlineMs,
    d.maxRangeWidthMs,
    d.reserve,
    bundleData(d.allocated),
    d.leaves,
    d.maxClaimsPerTx,
  ]);

/** A proof as `Proof.toJSON()` of the MPF library returns it. */
export type ProofStepJson =
  | { type: "branch"; skip: number; neighbors: string }
  | { type: "fork"; skip: number; neighbor: { nibble: number; prefix: string; root: string } }
  | { type: "leaf"; skip: number; neighbor: { key: string; value: string } };

export type ClaimItemInput = { leaf: Leaf; proof: ProofStepJson[] };

export const proofData = (proof: ProofStepJson[]) =>
  proof.map((step) =>
    step.type === "branch"
      ? mConStr0([step.skip, step.neighbors])
      : step.type === "fork"
        ? mConStr1([step.skip, mConStr0([step.neighbor.nibble, step.neighbor.prefix, step.neighbor.root])])
        : mConStr2([step.skip, step.neighbor.key, step.neighbor.value]),
  );

export const claimData = (items: ClaimItemInput[]) =>
  mConStr0([
    items.map((i) =>
      mConStr0([
        credentialData(i.leaf.beneficiary),
        bundleData(i.leaf.bundle),
        proofData(i.proof),
      ]),
    ),
  ]);

export const sweepData = () => mConStr1([]);
export const createData = () => mConStr0([]);
export const closeData = () => mConStr1([]);

/** Inline datum of every fee output: the campaign is its policy id. */
export const feeTagData = (policyId: string) => mConStr0([policyId]);

/** The `VestingDatum` a claim must create for a leaf. */
export const vestingDatumData = (
  leaf: Leaf,
  locker: Credential,
  startMs: number,
  durationMs: number,
  graceMs: number,
) =>
  mConStr0([
    credentialData(leaf.beneficiary),
    credentialData(locker),
    bundleData(leaf.bundle),
    startMs,
    startMs + durationMs,
    startMs + durationMs + graceMs,
  ]);

export type FeeSettingsInput = {
  creationFee: bigint;
  claimFee: bigint;
  feeAddress: Credential;
};

/** `FeeSettings { creation_fee, claim_fee, fee_address }`: the `current` value of the Settings datum. */
export const feeSettingsData = (s: FeeSettingsInput) =>
  mConStr0([s.creationFee, s.claimFee, mConStr0([credentialData(s.feeAddress), none()])]);

/** `SettingsDatum { current: FeeSettings, next: None, next_apply: None }`. */
export const settingsDatumData = (s: FeeSettingsInput) => mConStr0([feeSettingsData(s), none(), none()]);

// ----- Reading datums back -----

export class DatumDecodeError extends Error {
  constructor(what: string) {
    super(`Malformed datum: ${what}`);
    this.name = "DatumDecodeError";
  }
}

type Node = Record<string, unknown>;

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null;

/** The constructor index Mesh puts under `constructor`, which a `Record` types as `Function`. */
const alternativeOf = (v: unknown): unknown => (isNode(v) ? (v as { constructor: unknown }).constructor : undefined);

function bad(what: string): never {
  throw new DatumDecodeError(what);
}

function parseDatum(cbor: string): unknown {
  try {
    return deserializeDatum(cbor);
  } catch {
    return bad("not a Plutus datum");
  }
}

/** The fields of a constructor with this alternative and exactly this many fields. */
function constr(v: unknown, alternative: number, size: number, what: string): unknown[] {
  if (alternativeOf(v) !== BigInt(alternative) || !isNode(v) || !Array.isArray(v.fields) || v.fields.length !== size) {
    bad(what);
  }
  return (v as Node).fields as unknown[];
}

function bytes(v: unknown, what: string, accepts: (length: number) => boolean = () => true): string {
  if (!isNode(v) || typeof v.bytes !== "string" || !/^([0-9a-f]{2})*$/.test(v.bytes) || !accepts(v.bytes.length / 2)) {
    bad(what);
  }
  return (v as { bytes: string }).bytes;
}

function int(v: unknown, what: string): bigint {
  if (!isNode(v) || typeof v.int !== "bigint" || v.int < 0n) bad(what);
  return (v as { int: bigint }).int;
}

/** A non-negative integer that a JavaScript number holds exactly. */
function safeInt(v: unknown, what: string): number {
  const n = int(v, what);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) bad(what);
  return Number(n);
}

function credential(v: unknown, what: string): Credential {
  const alternative = alternativeOf(v);
  if (alternative !== 0n && alternative !== 1n) bad(what);
  const [hash] = constr(v, Number(alternative), 1, what);
  return { kind: alternative === 0n ? "key" : "script", hash: bytes(hash, what, (n) => n === 28) };
}

function bundle(v: unknown, what: string): Bundle {
  if (!isNode(v) || !Array.isArray(v.list)) bad(what);
  return ((v as { list: unknown[] }).list).map((entry) => {
    const [policy, name, total] = constr(entry, 0, 3, what);
    return {
      policy: bytes(policy, what, (n) => n === 0 || n === 28),
      name: bytes(name, what, (n) => n <= 32),
      total: int(total, what),
    };
  });
}

/** The campaign datum a `campaignDatumData` call wrote; anything else throws `DatumDecodeError`. */
export function decodeCampaignDatum(cbor: string): CampaignDatum {
  const f = constr(parseDatum(cbor), 0, 10, "campaign datum");
  return {
    root: bytes(f[0], "root", (n) => n === 32),
    authority: credential(f[1], "authority"),
    durationMs: safeInt(f[2], "duration"),
    graceMs: safeInt(f[3], "grace"),
    claimDeadlineMs: safeInt(f[4], "claim deadline"),
    maxRangeWidthMs: safeInt(f[5], "range width"),
    reserve: int(f[6], "reserve"),
    allocated: bundle(f[7], "allocated"),
    leaves: safeInt(f[8], "leaves"),
    maxClaimsPerTx: safeInt(f[9], "claims per transaction"),
  };
}

export type VestingPosition = {
  beneficiary: Credential;
  locker: Credential;
  vesting: Bundle;
  startMs: number;
  endMs: number;
  recoveryMs: number;
};

/** A vesting position's datum: who it belongs to, who locked it, what it vests and when (POSIX ms). */
export function decodeVestingDatum(cbor: string): VestingPosition {
  const f = constr(parseDatum(cbor), 0, 6, "vesting datum");
  return {
    beneficiary: credential(f[0], "beneficiary"),
    locker: credential(f[1], "locker"),
    vesting: bundle(f[2], "vesting bundle"),
    startMs: safeInt(f[3], "start"),
    endMs: safeInt(f[4], "end"),
    recoveryMs: safeInt(f[5], "recovery"),
  };
}

/**
 * The `current` fees of a Settings datum and the credential that receives them.
 * The fee address must have no stake part: that is the only address the
 * campaign validator pays to.
 */
export function decodeSettingsDatum(cbor: string): FeeSettingsInput {
  const [current] = constr(parseDatum(cbor), 0, 3, "settings datum");
  const [creationFee, claimFee, address] = constr(current, 0, 3, "settings fees");
  const [payment, stake] = constr(address, 0, 2, "fee address");
  constr(stake, 1, 0, "fee address stake part");
  return {
    creationFee: int(creationFee, "creation fee"),
    claimFee: int(claimFee, "claim fee"),
    feeAddress: credential(payment, "fee address"),
  };
}

// ----- The allocation tree -----

/**
 * The Merkle Patricia Forestry of a campaign, as the sponsor and the relayer
 * keep it. `planClaims` proves leaves in order, each against the root the
 * previous claim leaves, and does not change the tree; `markClaimed` does,
 * once the transaction is confirmed.
 */
export class CampaignTree {
  private readonly claimed = new Set<string>();

  private constructor(
    private readonly trie: Trie,
    private readonly leaves: Map<string, Leaf>,
  ) {}

  static async build(leaves: Leaf[]): Promise<CampaignTree> {
    const byKey = new Map<string, Leaf>();
    for (const leaf of leaves) {
      const key = leafKey(leaf.beneficiary);
      if (byKey.has(key)) throw new Error("A beneficiary appears once per campaign");
      byKey.set(key, leaf);
    }
    const trie = await Trie.fromList(
      leaves.map((l) => ({
        key: Buffer.from(hexToBytes(leafKey(l.beneficiary))),
        value: Buffer.from(hexToBytes(leafValue(l.bundle))),
      })),
    );
    return new CampaignTree(trie, byKey);
  }

  get root(): string {
    return this.trie.hash.toString("hex");
  }

  get size(): number {
    return this.leaves.size;
  }

  private leafFor(credential: Credential): Leaf {
    const leaf = this.leaves.get(leafKey(credential));
    if (leaf === undefined) throw new Error("Not a leaf of this campaign");
    return leaf;
  }

  /** Proofs for claiming `credentials` in one transaction, and the root after them. */
  async planClaims(
    credentials: Credential[],
  ): Promise<{ items: ClaimItemInput[]; nextRoot: string }> {
    const items: ClaimItemInput[] = [];
    const done: Credential[] = [];
    try {
      for (const credential of credentials) {
        const leaf = this.leafFor(credential);
        items.push({ leaf, proof: (await this.trie.prove(this.keyBuffer(credential))).toJSON() as ProofStepJson[] });
        await this.setClaimed(credential, true);
        done.push(credential);
      }
      return { items, nextRoot: this.root };
    } finally {
      for (const credential of done.reverse()) await this.setClaimed(credential, false);
    }
  }

  /** Record that these leaves were claimed on-chain. */
  async markClaimed(credentials: Credential[]): Promise<void> {
    for (const credential of credentials) await this.setClaimed(credential, true);
  }

  async unmarkClaimed(credential: Credential): Promise<void> {
    await this.setClaimed(credential, false);
  }

  private keyBuffer(credential: Credential): Buffer {
    return Buffer.from(hexToBytes(leafKey(credential)));
  }

  private async setClaimed(credential: Credential, claimed: boolean): Promise<void> {
    const key = leafKey(credential);
    const isClaimed = this.claimed.has(key);
    if (isClaimed === claimed) return;
    const leaf = this.leafFor(credential);
    await this.trie.delete(this.keyBuffer(credential));
    await this.trie.insert(
      this.keyBuffer(credential),
      Buffer.from(hexToBytes(claimed ? CLAIMED_MARKER : leafValue(leaf.bundle))),
    );
    if (claimed) this.claimed.add(key);
    else this.claimed.delete(key);
  }
}

const MAX_LEAVES_TO_SEARCH = 16;

/**
 * Which leaves a campaign root has claimed. The root depends only on the set
 * of claimed leaves, not on their order, so every subset is tried; meant for a
 * small campaign whose claims were not all recorded (the demo's).
 */
export async function claimedAtRoot(leaves: Leaf[], root: string): Promise<Credential[]> {
  if (leaves.length > MAX_LEAVES_TO_SEARCH) throw new Error("Too many leaves to search for the claimed ones");
  const tree = await CampaignTree.build(leaves);
  for (let mask = 0; mask < 1 << leaves.length; mask++) {
    const claimed = leaves.filter((_, i) => mask & (1 << i)).map((l) => l.beneficiary);
    await tree.markClaimed(claimed);
    if (tree.root === root) return claimed;
    for (const credential of claimed) await tree.unmarkClaimed(credential);
  }
  throw new Error("The root on the chain is reached by no set of claims of these leaves");
}
