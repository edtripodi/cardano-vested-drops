import { describe, expect, it } from "vitest";

import { relayerCampaignFile } from "./relayer-file.js";

const POLICY = "ee".repeat(28);
const ref = { tokenName: "ab", seed: { txHash: "cd".repeat(32), outputIndex: 1 } };
const deps = {
  vestingScriptHash: "11".repeat(28),
  settingsPolicy: "22".repeat(28),
  settingsTokenName: "73",
  maxCreationFee: 10_000_000n,
  maxClaimFee: 2_000_000n,
};
const leaves = [
  { beneficiary: { kind: "key" as const, hash: "aa".repeat(28) }, bundle: [{ policy: POLICY, name: "01", total: 1200n }] },
];

describe("relayerCampaignFile", () => {
  it("writes what the relayer reads: strings for amounts, key:<hash> credentials, scriptRef only when there is one", () => {
    const file = relayerCampaignFile({ ref, deps, leaves });
    expect(file).toEqual({
      ref,
      deps: { ...deps, maxCreationFee: "10000000", maxClaimFee: "2000000" },
      leaves: [{ beneficiary: `key:${"aa".repeat(28)}`, bundle: [{ policy: POLICY, name: "01", total: "1200" }] }],
    });
    expect(file).not.toHaveProperty("scriptRef");
    const withRef = relayerCampaignFile({ ref, deps, leaves, scriptRef: { txHash: "ff".repeat(32), outputIndex: 0 } });
    expect(withRef.scriptRef).toEqual({ txHash: "ff".repeat(32), outputIndex: 0 });
  });

  it("is plain JSON: it survives a round trip unchanged (no bigint left in it)", () => {
    const file = relayerCampaignFile({ ref, deps, leaves, scriptRef: { txHash: "ff".repeat(32), outputIndex: 0 } });
    expect(JSON.parse(JSON.stringify(file))).toEqual(file);
  });
});
