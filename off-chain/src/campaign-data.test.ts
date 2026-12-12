import { Trie } from "@aiken-lang/merkle-patricia-forestry";
import { deserializeDatum } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  type Credential,
  type Leaf,
  CampaignTree,
  bundleCbor,
  claimedAtRoot,
  leafKey,
  leafValue,
  proofData,
  type ProofStepJson,
} from "./campaign-data.js";

// The expected hex values below are the ones the on-chain tests pin (the same
// leaves, in on-chain's fixtures): if this side encodes a leaf or a bundle
// differently from Aiken, the roots differ and these tests fail.

const policy = "11".repeat(28);
const tok = "544f4b";
const key = (byte: string): Credential => ({ kind: "key", hash: byte.repeat(28) });
const script = (byte: string): Credential => ({ kind: "script", hash: byte.repeat(28) });
const one = (total: bigint) => [{ policy, name: tok, total }];

const leafA: Leaf = { beneficiary: key("aa"), bundle: one(1000n) };
const leafB: Leaf = { beneficiary: key("bb"), bundle: one(2500n) };
const leafC: Leaf = { beneficiary: script("cc"), bundle: one(700n) };
const leafE: Leaf = {
  beneficiary: key("ee"),
  bundle: [{ policy: "", name: "", total: 5n }],
};

const ROOT_0 = "c59314837be1fce2ecc5829a31f0065487c785af2a5dc7f5caaf25cd65a2ec62";
const ROOT_1 = "e6d7b329e37bd80350e24badb282ad047e593e759d7696fa2806947f67f29e8e";
const ROOT_2 = "6fe80421971498b2e18a30a9e51fe411080bddf33c177687484568c9db831889";

describe("leaf encoding", () => {
  it("hashes a bundle to the value Aiken computes", () => {
    expect(leafValue(leafA.bundle)).toBe(
      "b4f6e881f952422fd2c395e9220398da4347635dd55795159d61e31858295b59",
    );
    expect(leafValue(leafB.bundle)).toBe(
      "5e4819f6f9ac8c3f9b66b31b3cb774b212c88ee6e1edb9da5f9727f01521092b",
    );
  });

  it("writes lists and constructors with indefinite length, like Aiken", () => {
    const hex = Buffer.from(bundleCbor(one(1000n))).toString("hex");
    expect(hex.startsWith("9fd8799f581c")).toBe(true);
    expect(hex.endsWith("1903e8ffff")).toBe(true);
  });

  it("prefixes the key with the credential kind", () => {
    expect(leafKey(key("aa"))).toBe("00" + "aa".repeat(28));
    expect(leafKey(script("cc"))).toBe("01" + "cc".repeat(28));
  });
});

describe("campaign tree", () => {
  const build = () => CampaignTree.build([leafA, leafB, leafC, leafE]);

  it("has the root the on-chain fixtures pin", async () => {
    expect((await build()).root).toBe(ROOT_0);
  });

  it("plans a claim without changing the tree, and reaches the pinned roots", async () => {
    const tree = await build();
    const one = await tree.planClaims([leafA.beneficiary]);
    expect(one.nextRoot).toBe(ROOT_1);
    const two = await tree.planClaims([leafA.beneficiary, leafB.beneficiary]);
    expect(two.nextRoot).toBe(ROOT_2);
    expect(two.items).toHaveLength(2);
    expect(tree.root).toBe(ROOT_0);
  });

  it("moves to the next root once a claim is confirmed", async () => {
    const tree = await build();
    await tree.markClaimed([leafA.beneficiary]);
    expect(tree.root).toBe(ROOT_1);
    const next = await tree.planClaims([leafB.beneficiary]);
    expect(next.nextRoot).toBe(ROOT_2);
  });

  it("refuses a beneficiary that is not in the campaign", async () => {
    const tree = await build();
    await expect(tree.planClaims([key("dd")])).rejects.toThrow(/Not a leaf/);
  });

  it("refuses two leaves for one beneficiary", async () => {
    await expect(CampaignTree.build([leafA, leafA])).rejects.toThrow(/once per campaign/);
  });
});

// Mesh's `mConStr` shape, as the JSON shape a decoded datum has.
type Plain = string | number | bigint | Plain[] | { alternative: number; fields: Plain[] };
type Decoded = { int: bigint } | { bytes: string } | { constructor: bigint; fields: Decoded[] };
const asDecoded = (d: Plain): Decoded =>
  typeof d === "string"
    ? { bytes: d }
    : typeof d === "number" || typeof d === "bigint"
      ? { int: BigInt(d) }
      : Array.isArray(d)
        ? ({ list: d.map(asDecoded) } as never)
        : { constructor: BigInt(d.alternative), fields: d.fields.map(asDecoded) };

describe("proof data", () => {
  it("is what the MPF library itself encodes, for every kind of step", async () => {
    const seen = new Set<string>();
    for (let n = 2; n <= 40; n += 3) {
      const entries = Array.from({ length: n }, (_, i) => ({
        key: Buffer.alloc(29, (i * 37 + 11) % 251),
        value: Buffer.alloc(32, (i % 250) + 1),
      }));
      const trie = await Trie.fromList(entries);
      for (const { key } of entries) {
        const proof = await trie.prove(key);
        const steps = proof.toJSON() as ProofStepJson[];
        steps.forEach((s) => seen.add(s.type));
        const official = deserializeDatum(proof.toCBOR().toString("hex")) as unknown as {
          list: Decoded[];
        };
        expect({ list: proofData(steps).map((d) => asDecoded(d as Plain)) }).toEqual(official);
      }
    }
    expect([...seen].sort()).toEqual(["branch", "fork", "leaf"]);
  });
});

describe("claimedAtRoot", () => {
  const leaves = [leafA, leafB, leafE];
  const rootAfter = async (claimed: Leaf[]) => {
    const tree = await CampaignTree.build(leaves);
    await tree.markClaimed(claimed.map((l) => l.beneficiary));
    return tree.root;
  };

  it("finds which leaves a root has claimed, whatever the order they were claimed in", async () => {
    for (const claimed of [[], [leafB], [leafE, leafA], leaves]) {
      expect(await claimedAtRoot(leaves, await rootAfter(claimed))).toEqual(
        leaves.filter((l) => claimed.includes(l)).map((l) => l.beneficiary),
      );
    }
  });

  it("refuses a root no set of claims reaches", async () => {
    await expect(claimedAtRoot(leaves, "00".repeat(32))).rejects.toThrow("reached by no set of claims");
  });
});
