import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CampaignTree } from "cardano-vested-drops-off-chain";
import { describe, expect, it } from "vitest";

import { RegistryError, loadStore, parseCampaignFile, storeOf } from "./registry.js";

const fixture = (name: string): any =>
  JSON.parse(readFileSync(new URL(`../../spec/api-fixtures/${name}.json`, import.meta.url), "utf8"));

const campaign = fixture("campaign");
const plan = fixture("claim-plan");
const third = fixture("allocation");
const policyId: string = campaign.policyId;
const fileName = `${policyId}.json`;

const leaves = [...plan.items, { beneficiary: third.beneficiary, bundle: third.bundle }].map(
  (l: { beneficiary: string; bundle: unknown }) => ({ beneficiary: l.beneficiary, bundle: l.bundle }),
);

const valid = () =>
  JSON.parse(
    JSON.stringify({ ref: campaign.ref, deps: campaign.deps, scriptRef: campaign.scriptRef, leaves }),
  ) as Record<string, any>;

const parse = (file: Record<string, any>, name = fileName) => parseCampaignFile(name, JSON.stringify(file));

describe("parseCampaignFile", () => {
  it("reads the demo campaign of the fixtures and recomputes its script and address", () => {
    const file = parse(valid());
    expect(file.policyId).toBe(policyId);
    expect(file.address).toBe(campaign.address);
    expect(file.ref).toEqual(campaign.ref);
    expect(file.deps).toEqual({
      vestingScriptHash: campaign.deps.vestingScriptHash,
      settingsPolicy: campaign.deps.settingsPolicy,
      settingsTokenName: campaign.deps.settingsTokenName,
      maxCreationFee: 10_000_000n,
      maxClaimFee: 2_000_000n,
    });
    expect(file.scriptRef).toEqual(campaign.scriptRef);
    expect(file.leaves).toHaveLength(3);
    expect(file.leaves[0]!.beneficiary).toEqual({ kind: "key", hash: plan.items[0].beneficiary.slice(4) });
    expect(file.leaves[0]!.bundle[0]!.total).toBe(1000n);
  });

  it("takes the script reference as null when the file has none", () => {
    const file = valid();
    delete file.scriptRef;
    expect(parse(file).scriptRef).toBeNull();
  });

  it("builds the tree of the fixtures from the registered leaves", async () => {
    const file = parse(valid());
    const tree = await CampaignTree.build(file.leaves);
    expect(tree.root).toBe(plan.root);
    const { items, nextRoot } = await tree.planClaims(
      plan.items.map((i: { beneficiary: string }) => ({ kind: "key" as const, hash: i.beneficiary.slice(4) })),
    );
    expect(items.map((i) => i.proof)).toEqual(plan.items.map((i: { proof: unknown }) => i.proof));
    expect(nextRoot).toBe(plan.nextRoot);
  });

  const cases: [string, (f: Record<string, any>) => void, RegExp][] = [
    ["an unknown field", (f) => (f.nickname = "x"), /unknown field "nickname"/],
    ["a missing ref", (f) => delete f.ref, /missing field "ref"/],
    ["a token name that is not hex", (f) => (f.ref.tokenName = "zz"), /ref\.tokenName/],
    ["a seed hash of the wrong length", (f) => (f.ref.seed.txHash = "ab"), /ref\.seed\.txHash/],
    ["a negative seed index", (f) => (f.ref.seed.outputIndex = -1), /ref\.seed\.outputIndex/],
    ["a vesting hash of the wrong length", (f) => (f.deps.vestingScriptHash = "ab".repeat(27)), /deps\.vestingScriptHash/],
    ["a fee written as a number", (f) => (f.deps.maxClaimFee = 2000000), /deps\.maxClaimFee/],
    ["a malformed script reference", (f) => (f.scriptRef = { txHash: "ab" }), /scriptRef/],
    ["no leaves", (f) => (f.leaves = []), /leaves/],
    ["a credential without a kind", (f) => (f.leaves[0].beneficiary = "ab".repeat(28)), /leaves\[0\]\.beneficiary/],
    ["a credential in upper case", (f) => (f.leaves[0].beneficiary = f.leaves[0].beneficiary.toUpperCase()), /leaves\[0\]\.beneficiary/],
    ["a credential hash that is too short", (f) => (f.leaves[1].beneficiary = "key:" + "ab".repeat(27)), /leaves\[1\]\.beneficiary/],
    ["a repeated beneficiary", (f) => (f.leaves[2].beneficiary = f.leaves[0].beneficiary), /leaves\[2\]\.beneficiary.*more than once/],
    ["an empty bundle", (f) => (f.leaves[0].bundle = []), /leaves\[0\]\.bundle/],
    ["a bundle that is not ascending", (f) => (f.leaves[0].bundle = [
      { policy: "bb".repeat(28), name: "", total: "1" },
      { policy: "aa".repeat(28), name: "", total: "1" },
    ]), /leaves\[0\]\.bundle\[1\].*ascending/],
    ["the same asset twice in a bundle", (f) => (f.leaves[0].bundle = [
      { policy: "aa".repeat(28), name: "", total: "1" },
      { policy: "aa".repeat(28), name: "", total: "2" },
    ]), /leaves\[0\]\.bundle\[1\].*ascending/],
    ["lovelace in a bundle", (f) => (f.leaves[0].bundle[0].policy = ""), /leaves\[0\]\.bundle\[0\]\.policy/],
    ["an amount written as a number", (f) => (f.leaves[0].bundle[0].total = 1000), /leaves\[0\]\.bundle\[0\]\.total/],
    ["an amount of zero", (f) => (f.leaves[0].bundle[0].total = "0"), /leaves\[0\]\.bundle\[0\]\.total/],
    ["an amount that does not fit in 64 bits", (f) => (f.leaves[0].bundle[0].total = (2n ** 64n).toString()), /leaves\[0\]\.bundle\[0\]\.total/],
    ["a token name longer than 32 bytes", (f) => (f.leaves[0].bundle[0].name = "ab".repeat(33)), /leaves\[0\]\.bundle\[0\]\.name/],
  ];

  it.each(cases)("rejects %s", (_what, mutate, message) => {
    const file = valid();
    mutate(file);
    expect(() => parse(file)).toThrow(RegistryError);
    expect(() => parse(file)).toThrow(message);
  });

  it("rejects a file whose recomputed policy ID is not its name", () => {
    const file = valid();
    file.ref.tokenName = "00";
    expect(() => parse(file)).toThrow(/policy ID/);
  });

  it("rejects a file name that is not a policy ID", () => {
    expect(() => parse(valid(), "demo.json")).toThrow(/policy ID/);
    expect(() => parse(valid(), policyId.toUpperCase() + ".json")).toThrow(/policy ID/);
  });

  it("rejects text that is not JSON without echoing it", () => {
    const text = `{"leaves": [{"beneficiary": "${plan.items[0].beneficiary}"`;
    let message = "";
    try {
      parseCampaignFile(fileName, text);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain(fileName);
    expect(message).toMatch(/not valid JSON/);
    expect(message).not.toContain(plan.items[0].beneficiary.slice(4, 20));
  });

  it("never prints leaf data in a message", () => {
    const file = valid();
    file.leaves[1].bundle[0].total = 1000;
    let message = "";
    try {
      parse(file);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("leaves[1].bundle[0].total");
    expect(message).not.toContain(plan.items[1].beneficiary.slice(4, 20));
  });
});

describe("storeOf and loadStore", () => {
  const demo = () => parse(valid());

  it("finds a campaign by policy ID", () => {
    const store = storeOf([demo()]);
    expect(store.get(policyId)?.address).toBe(campaign.address);
    expect(store.get("00".repeat(28))).toBeUndefined();
    expect(store.list().map((c) => c.policyId)).toEqual([policyId]);
  });

  it("refuses two campaigns with the same policy ID", () => {
    expect(() => storeOf([demo(), demo()])).toThrow(RegistryError);
    expect(() => storeOf([demo(), demo()])).toThrow(/duplicate/);
  });

  const directory = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "relayer-registry-"));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return dir;
  };

  it("loads every .json file of a directory and ignores the rest", () => {
    const dir = directory({ [fileName]: JSON.stringify(valid()), "README.md": "not a campaign", ".gitkeep": "" });
    expect(loadStore(dir).list().map((c) => c.policyId)).toEqual([policyId]);
  });

  it("loads an empty directory as an empty store", () => {
    expect(loadStore(directory({})).list()).toEqual([]);
  });

  it("stops on one invalid file and names it", () => {
    const bad = "ab".repeat(28) + ".json";
    const dir = directory({ [fileName]: JSON.stringify(valid()), [bad]: JSON.stringify({}) });
    expect(() => loadStore(dir)).toThrow(RegistryError);
    expect(() => loadStore(dir)).toThrow(bad);
  });

  it("fails clearly when the directory does not exist", () => {
    expect(() => loadStore(join(tmpdir(), "relayer-registry-does-not-exist"))).toThrow(RegistryError);
  });
});
