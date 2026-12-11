import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CampaignDeps, CampaignRef, Credential, Leaf, VestedAsset } from "cardano-vested-drops-off-chain";

import { campaignScripts } from "./scripts.js";

/** One campaign as its sponsor published it, validated, plus what follows from it. */
export type CampaignFile = {
  policyId: string;
  address: string;
  ref: CampaignRef;
  deps: CampaignDeps;
  /** The output that holds the campaign script as a reference script, if the campaign has one. */
  scriptRef: { txHash: string; outputIndex: number } | null;
  leaves: Leaf[];
};

/** Where the relayer finds its campaigns. Files today; a database or uploads later. */
export interface CampaignStore {
  list(): readonly CampaignFile[];
  get(policyId: string): CampaignFile | undefined;
}

/** A campaign file the relayer refuses. The message names the file and the field, never leaf data. */
export class RegistryError extends Error {
  constructor(where: string, reason: string) {
    super(`${where}: ${reason}`);
    this.name = "RegistryError";
  }
}

class Rejected extends Error {}

const reject = (at: string, why: string): never => {
  throw new Rejected(`${at}: ${why}`);
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An object with exactly these fields (the optional ones may be absent). */
function record(v: unknown, at: string, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!isRecord(v)) return reject(at, "expected an object");
  for (const key of Object.keys(v)) {
    if (!required.includes(key) && !optional.includes(key)) reject(at, `unknown field "${key}"`);
  }
  for (const key of required) if (!(key in v)) reject(at, `missing field "${key}"`);
  return v;
}

function hex(v: unknown, at: string, accepts: (bytes: number) => boolean): string {
  if (typeof v !== "string" || !/^([0-9a-f]{2})*$/.test(v) || !accepts(v.length / 2)) {
    reject(at, "expected lowercase hex of the right length");
  }
  return v as string;
}

const UINT64_MAX = 2n ** 64n - 1n;

function decimal(v: unknown, at: string, minimum: "zero" | "one"): bigint {
  const pattern = minimum === "zero" ? /^(0|[1-9][0-9]*)$/ : /^[1-9][0-9]*$/;
  if (typeof v !== "string" || !pattern.test(v) || BigInt(v) > UINT64_MAX) {
    reject(at, `expected a decimal string${minimum === "one" ? " above zero" : ""} that fits in 64 bits`);
  }
  return BigInt(v as string);
}

function outputIndex(v: unknown, at: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) reject(at, "expected a non-negative integer");
  return v as number;
}

function outRef(v: unknown, at: string): { txHash: string; outputIndex: number } {
  const o = record(v, at, ["txHash", "outputIndex"]);
  return { txHash: hex(o.txHash, `${at}.txHash`, (n) => n === 32), outputIndex: outputIndex(o.outputIndex, `${at}.outputIndex`) };
}

function credential(v: unknown, at: string): Credential {
  const match = typeof v === "string" ? /^(key|script):([0-9a-f]{56})$/.exec(v) : null;
  if (match === null) return reject(at, "expected key:<56 hex> or script:<56 hex>");
  return { kind: match[1] as Credential["kind"], hash: match[2] as string };
}

function bundle(v: unknown, at: string): VestedAsset[] {
  if (!Array.isArray(v) || v.length === 0) return reject(at, "expected a non-empty list");
  let previous = "";
  return v.map((entry, i) => {
    const here = `${at}[${i}]`;
    const o = record(entry, here, ["policy", "name", "total"]);
    const asset = {
      policy: hex(o.policy, `${here}.policy`, (n) => n === 28),
      name: hex(o.name, `${here}.name`, (n) => n <= 32),
      total: decimal(o.total, `${here}.total`, "one"),
    };
    const order = asset.policy + asset.name;
    if (i > 0 && order <= previous) reject(here, "assets must be in strictly ascending order by policy and name");
    previous = order;
    return asset;
  });
}

function leaves(v: unknown, at: string): Leaf[] {
  if (!Array.isArray(v) || v.length === 0) return reject(at, "expected a non-empty list");
  const seen = new Set<string>();
  return v.map((entry, i) => {
    const here = `${at}[${i}]`;
    const o = record(entry, here, ["beneficiary", "bundle"]);
    const beneficiary = credential(o.beneficiary, `${here}.beneficiary`);
    const id = beneficiary.kind + beneficiary.hash;
    if (seen.has(id)) reject(`${here}.beneficiary`, "appears more than once in the campaign");
    seen.add(id);
    return { beneficiary, bundle: bundle(o.bundle, `${here}.bundle`) };
  });
}

function readFields(v: unknown) {
  const file = record(v, "file", ["ref", "deps", "leaves"], ["scriptRef"]);
  const ref = record(file.ref, "ref", ["tokenName", "seed"]);
  const seed = outRef(ref.seed, "ref.seed");
  const deps = record(file.deps, "deps", [
    "vestingScriptHash",
    "settingsPolicy",
    "settingsTokenName",
    "maxCreationFee",
    "maxClaimFee",
  ]);
  return {
    ref: {
      tokenName: hex(ref.tokenName, "ref.tokenName", (n) => n <= 32),
      seed: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    },
    deps: {
      vestingScriptHash: hex(deps.vestingScriptHash, "deps.vestingScriptHash", (n) => n === 28),
      settingsPolicy: hex(deps.settingsPolicy, "deps.settingsPolicy", (n) => n === 28),
      settingsTokenName: hex(deps.settingsTokenName, "deps.settingsTokenName", (n) => n <= 32),
      maxCreationFee: decimal(deps.maxCreationFee, "deps.maxCreationFee", "zero"),
      maxClaimFee: decimal(deps.maxClaimFee, "deps.maxClaimFee", "zero"),
    },
    scriptRef: file.scriptRef === undefined ? null : outRef(file.scriptRef, "scriptRef"),
    leaves: leaves(file.leaves, "leaves"),
  };
}

/**
 * Parse and validate one campaign file. `fileName` is `<policy id>.json`: the
 * script is recomputed from `ref` and `deps`, and its policy ID must be the
 * name, so a file cannot describe a campaign other than the one it is named for.
 */
export function parseCampaignFile(fileName: string, text: string): CampaignFile {
  return parse(fileName, text, fileName.endsWith(".json") ? fileName.slice(0, -5) : fileName);
}

/** Parse and validate a campaign that has no file name yet: its policy ID is the one its `ref` and `deps` give. */
export function parseCampaignText(text: string): CampaignFile {
  return parse("campaign", text, null);
}

function parse(label: string, text: string, expectedPolicy: string | null): CampaignFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RegistryError(label, "not valid JSON");
  }
  try {
    const fields = readFields(parsed);
    const scripts = campaignScripts(fields.ref, fields.deps);
    if (expectedPolicy !== null && scripts.policyId !== expectedPolicy) {
      reject("file", "its ref and deps give another policy ID than the file name");
    }
    return { policyId: scripts.policyId, address: scripts.address, ...fields };
  } catch (e) {
    if (e instanceof Rejected) throw new RegistryError(label, e.message);
    throw e;
  }
}

/** A store over campaigns already validated. A policy ID may appear once. */
export function storeOf(files: readonly CampaignFile[]): CampaignStore {
  const byPolicy = new Map<string, CampaignFile>();
  for (const file of files) {
    if (byPolicy.has(file.policyId)) throw new RegistryError(file.policyId, "duplicate policy ID");
    byPolicy.set(file.policyId, file);
  }
  const sorted = [...byPolicy.values()].sort((a, b) => (a.policyId < b.policyId ? -1 : 1));
  return { list: () => sorted, get: (policyId) => byPolicy.get(policyId) };
}

/** Every `<policy id>.json` of a directory. One invalid file stops the load: nothing is skipped silently. */
export function loadStore(dir: string): CampaignStore {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    throw new RegistryError(dir, "the campaigns directory cannot be read");
  }
  const files = names
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => {
      let text: string;
      try {
        text = readFileSync(join(dir, name), "utf8");
      } catch {
        throw new RegistryError(name, "the file cannot be read");
      }
      return parseCampaignFile(name, text);
    });
  return storeOf(files);
}
