import { describe, expect, it } from "vitest";

import { claimFeeLovelace, MIN_FEE_OUTPUT_LOVELACE } from "./campaign.js";

describe("claimFeeLovelace", () => {
  it("pays the floor times the leaves when that is enough for an output", () => {
    expect(claimFeeLovelace(500_000n, 3)).toBe(1_500_000n);
    expect(claimFeeLovelace(2_000_000n, 1)).toBe(2_000_000n);
  });

  it("tops a fee below the minimum of an output up to it, never below the floor", () => {
    expect(claimFeeLovelace(500_000n, 1)).toBe(MIN_FEE_OUTPUT_LOVELACE);
    expect(claimFeeLovelace(500_000n, 2)).toBe(MIN_FEE_OUTPUT_LOVELACE);
    for (const [fee, n] of [[0n, 1], [1n, 1], [500_000n, 1], [500_000n, 2], [2_000_000n, 1]] as const) {
      expect(claimFeeLovelace(fee, n)).toBeGreaterThanOrEqual(fee * BigInt(n));
    }
  });
});
