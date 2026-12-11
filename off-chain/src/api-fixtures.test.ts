import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Proof } from "@aiken-lang/merkle-patricia-forestry";
import { deserializeDatum } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { CampaignContract } from "./campaign.js";
import { CLAIMED_MARKER, leafKey, leafValue } from "./campaign-data.js";

// The fixtures in spec/api-fixtures are the contract between the relayer and the
// frontend (spec/api.md). Both sides test against them, so they have to be
// right: these tests check the conventions of the spec on every fixture, and
// that the claim plan is cryptographically coherent with the chain data it
// carries, using this package as the reference implementation.

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "spec", "api-fixtures");
const REQUIRED = [
  "health",
  "campaigns",
  "campaign",
  "allocation",
  "allocation-claimed",
  "claim-plan",
  "positions",
  "deployment",
  "error-not-found",
  "error-out-of-sync",
  "error-campaign-mismatch",
];

const load = (name: string): any => JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
const names = () => readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));

const AMOUNT_KEYS = new Set(["quantity", "total", "lovelace", "reserve", "creationFee", "claimFee", "maxCreationFee", "maxClaimFee"]);
const INTEGER_KEYS = new Set([
  "claimDeadlineMs", "durationMs", "graceMs", "maxRangeWidthMs", "nowMs", "tipSlot",
  "leaves", "leavesTotal", "leavesClaimed", "maxClaimsPerTx", "maxLeaves", "totalCampaigns", "limit", "offset", "outputIndex", "skip", "nibble",
  "startMs", "endMs", "recoveryMs",
]);
const HEX_KEYS = new Set([
  "policyId", "policy", "name", "tokenName", "txHash", "root", "nextRoot", "plutusData",
  "neighbors", "prefix", "vestingScriptHash", "settingsPolicy", "settingsTokenName",
]);
const CREDENTIAL_KEYS = new Set(["beneficiary", "authority"]);
const ADDRESS_KEYS = new Set(["address", "feeAddress", "vestingAddress"]);

function walk(value: unknown, path: string, visit: (key: string, v: unknown, path: string) => void) {
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`, visit));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      visit(k, v, `${path}.${k}`);
      walk(v, `${path}.${k}`, visit);
    }
  }
}

describe("api fixtures: conventions of spec/api.md", () => {
  it("has every fixture the spec lists", () => {
    expect(names().sort()).toEqual([...REQUIRED].sort());
  });

  for (const name of REQUIRED) {
    it(`${name}: amounts are decimal strings, times and counts are integers, bytes are lowercase hex`, () => {
      const problems: string[] = [];
      walk(load(name), name, (key, v, path) => {
        const isCount = path === "positions.total";
        const isPartyObject = name === "positions" && (key === "beneficiary" || key === "locker");
        if (isCount && !(typeof v === "number" && Number.isSafeInteger(v))) problems.push(`${path}: must be a safe integer`);
        if (AMOUNT_KEYS.has(key) && !isCount && !(typeof v === "string" && /^\d+$/.test(v))) problems.push(`${path}: amount must be a decimal string`);
        if (INTEGER_KEYS.has(key) && !(typeof v === "number" && Number.isSafeInteger(v))) problems.push(`${path}: must be a safe integer`);
        if (HEX_KEYS.has(key) && !(typeof v === "string" && /^[0-9a-f]*$/.test(v))) problems.push(`${path}: must be lowercase hex`);
        if (isPartyObject) {
          const party = v as { kind?: unknown; hash?: unknown };
          if (!((party.kind === "key" || party.kind === "script") && typeof party.hash === "string" && /^[0-9a-f]{56}$/.test(party.hash))) problems.push(`${path}: must be { kind: key | script, hash: <56 hex> }`);
        } else if (CREDENTIAL_KEYS.has(key) && !(typeof v === "string" && /^(key|script):[0-9a-f]{56}$/.test(v))) problems.push(`${path}: must be key:<56 hex> or script:<56 hex>`);
        if (ADDRESS_KEYS.has(key) && !(typeof v === "string" && /^addr_test1[0-9a-z]+$/.test(v))) problems.push(`${path}: must be a preprod address`);
      });
      expect(problems).toEqual([]);
    });
  }

  it("error fixtures have the fixed shape { error: { code, message } }", () => {
    for (const name of REQUIRED.filter((n) => n.startsWith("error-"))) {
      const body = load(name);
      expect(Object.keys(body)).toEqual(["error"]);
      expect(Object.keys(body.error).sort()).toEqual(["code", "message"]);
      expect(body.error.code).toMatch(/^[A-Z][A-Z_]+$/);
    }
  });
});

const bytes = (hex: string) => Buffer.from(hex, "hex");
const credential = (s: string) => {
  const [kind, hash] = s.split(":") as ["key" | "script", string];
  return { kind, hash };
};
const toBundle = (assets: { policy: string; name: string; total: string }[]) =>
  assets.map((a) => ({ policy: a.policy, name: a.name, total: BigInt(a.total) }));

describe("api fixtures: the claim plan is coherent", () => {
  const plan = load("claim-plan");

  it("carries proofs that verify against the root and chain into nextRoot", () => {
    expect(plan.items.length).toBeGreaterThan(1);
    let current: string = plan.root;
    for (const item of plan.items) {
      const bundle = toBundle(item.bundle);
      const proof = Proof.fromJSON(bytes(leafKey(credential(item.beneficiary))), bytes(leafValue(bundle)), item.proof);
      expect(proof.verify()?.toString("hex")).toBe(current);
      proof.setValue(bytes(CLAIMED_MARKER));
      current = proof.verify()!.toString("hex");
    }
    expect(current).toBe(plan.nextRoot);
  });

  it("carries a campaign UTxO whose datum root is the plan's root", () => {
    expect(plan.datum.root).toBe(plan.root);
    const datum = deserializeDatum(plan.utxo.output.plutusData);
    expect(datum.fields[0].bytes).toBe(plan.root);
  });

  it("lets the client recompute the policy ID and address from ref and deps", () => {
    const stub = new Proxy({}, { get: () => async () => { throw new Error("not used"); } }) as never;
    const contract = new CampaignContract({
      provider: stub,
      network: "preprod",
      networkId: 0,
      wallet: stub,
      deps: {
        vestingScriptHash: plan.deps.vestingScriptHash,
        settingsPolicy: plan.deps.settingsPolicy,
        settingsTokenName: plan.deps.settingsTokenName,
        maxCreationFee: BigInt(plan.deps.maxCreationFee),
        maxClaimFee: BigInt(plan.deps.maxClaimFee),
      },
    });
    const scripts = contract.getScripts(plan.ref);
    expect(scripts.policyId).toBe(plan.policyId);
    expect(scripts.address).toBe(plan.address);
    expect(plan.utxo.output.address).toBe(plan.address);
    expect(plan.utxo.output.amount.some((a: { unit: string }) => a.unit === scripts.unit)).toBe(true);
  });

  it("describes the same campaign in the detail fixture", () => {
    const detail = load("campaign");
    expect(detail.policyId).toBe(plan.policyId);
    expect(detail.ref).toEqual(plan.ref);
    expect(detail.deps).toEqual(plan.deps);
  });
});
