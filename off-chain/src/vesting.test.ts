import { describe, expect, it } from "vitest";

import type { VestingPosition } from "./campaign-data.js";
import { withdrawable } from "./vesting.js";

const policy = "11".repeat(28);
const unit = policy + "544f4b";
const key = { kind: "key" as const, hash: "aa".repeat(28) };

const position = (total: bigint, startMs = 1_000, endMs = 2_000): VestingPosition => ({
  beneficiary: key,
  locker: key,
  vesting: [{ policy, name: "544f4b", total }],
  startMs,
  endMs,
  recoveryMs: endMs + 1_000,
});

const held = (tokens: bigint, lovelace = 3_000_000n) => ({ lovelace, [unit]: tokens });

describe("withdrawable", () => {
  it("is nothing before the schedule starts, and at its very start", () => {
    expect(withdrawable(held(1_000n), position(1_000n), 500)).toEqual({});
    expect(withdrawable(held(1_000n), position(1_000n), 1_000)).toEqual({});
  });

  it("is the share vested so far, in whole units, while the schedule runs", () => {
    expect(withdrawable(held(1_000n), position(1_000n), 1_250)).toEqual({ [unit]: 250n });
    expect(withdrawable(held(10n), position(10n), 1_500)).toEqual({ [unit]: 5n });
    expect(withdrawable(held(10n), position(10n), 1_999)).toEqual({ [unit]: 9n });
  });

  it("keeps the ada while anything is still locked, so the position that stays is always large enough", () => {
    expect(withdrawable(held(1_000n, 9_000_000n), position(1_000n), 1_999)).toEqual({ [unit]: 999n });
  });

  it("is everything, ada included, once the schedule has ended", () => {
    expect(withdrawable(held(1_000n), position(1_000n), 2_000)).toEqual({ lovelace: 3_000_000n, [unit]: 1_000n });
    expect(withdrawable(held(1_000n), position(1_000n), 99_000)).toEqual({ lovelace: 3_000_000n, [unit]: 1_000n });
  });

  it("subtracts what was already taken: only what sits above the locked part is free", () => {
    expect(withdrawable(held(600n), position(1_000n), 1_250)).toEqual({});
    expect(withdrawable(held(800n), position(1_000n), 1_250)).toEqual({ [unit]: 50n });
  });

  it("never returns a zero or a negative quantity", () => {
    const out = withdrawable(held(0n), position(1_000n), 1_500);
    expect(Object.values(out).every((q) => q > 0n)).toBe(true);
  });

  it("holds back an ada entry of the bundle too until the end, like the reserve", () => {
    const withAda: VestingPosition = {
      ...position(1_000n),
      vesting: [
        { policy: "", name: "", total: 4_000_000n },
        { policy, name: "544f4b", total: 1_000n },
      ],
    };
    expect(withdrawable(held(1_000n, 8_000_000n), withAda, 1_500)).toEqual({ [unit]: 500n });
    expect(withdrawable(held(1_000n, 8_000_000n), withAda, 2_000)).toEqual({ lovelace: 8_000_000n, [unit]: 1_000n });
  });
});
