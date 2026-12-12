import { claimParts, vestedQuantity } from "@contracts-library/meshjs";
import { type BuiltTx, type NetworkInput, TxBuilder, type TxWallet, type UTxO } from "@meshsdk/core";

import type { CampaignProvider } from "./campaign.js";
import type { VestingPosition } from "./campaign-data.js";

/** What an output holds: `lovelace` and `policy + name` (hex) to a quantity. */
export type Value = Record<string, bigint>;

/**
 * What the beneficiary may take out of a vesting position at `atMs`: what is
 * held above the part still locked. The position that stays keeps all its ada
 * (the reserve), so it always meets the ledger minimum whatever the bundle;
 * the ada comes back with the last withdrawal, when nothing is left locked.
 */
export function withdrawable(held: Value, position: VestingPosition, atMs: number): Value {
  const locked: Value = {};
  for (const { policy, name, total } of position.vesting) {
    const left = total - vestedQuantity(total, position.startMs, position.endMs, atMs);
    if (left > 0n) locked[policy + name] = left;
  }
  const free: Value = {};
  const everything = Object.keys(locked).length === 0;
  for (const [unit, quantity] of Object.entries(held)) {
    const keep = everything ? 0n : unit === "lovelace" ? quantity : (locked[unit] ?? 0n);
    if (quantity > keep) free[unit] = quantity - keep;
  }
  return free;
}

/**
 * The transaction that takes what has unlocked at `atMs` out of a position
 * the wallet is the beneficiary of. It is valid from `atMs`, so the ledger
 * computes the locked part at that time or later, never earlier. The position
 * that stays keeps all its ada; when nothing is left locked, none stays.
 */
export async function withdrawFromPosition(args: {
  provider: CampaignProvider;
  network: NetworkInput;
  wallet: TxWallet;
  utxo: UTxO;
  position: VestingPosition;
  atMs: number;
}): Promise<BuiltTx> {
  const { position } = args;
  const held = BigInt(args.utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
  const parts = claimParts({
    vestingUtxo: args.utxo,
    datum: {
      beneficiary: position.beneficiary,
      locker: position.locker,
      vesting: position.vesting.map((a) => ({ policyId: a.policy, assetName: a.name, total: a.total })),
      startTime: position.startMs,
      endTime: position.endMs,
      recoveryTime: position.recoveryMs,
    },
    validFrom: args.atMs,
    minUtxoLovelace: held,
  });
  return new TxBuilder({ network: args.network, provider: args.provider }).build(parts, { payer: args.wallet });
}
