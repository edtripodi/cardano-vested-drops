/** An output of the chain, in the shape Mesh providers return (spec/api.md §3 `Utxo`). */
export type ChainUtxo = {
  input: { txHash: string; outputIndex: number };
  output: {
    address: string;
    amount: { unit: string; quantity: string }[];
    plutusData?: string;
    scriptHash?: string;
  };
};

/** Where a transaction sits in the chain: slot, then index in the block, order the history. */
export type ChainTxRef = { hash: string; slot: number; index: number };

/** The provider failed or answered something unusable. Carries no provider detail. */
export class UpstreamError extends Error {
  constructor() {
    super("The chain provider is unavailable");
    this.name = "UpstreamError";
  }
}

/**
 * What the relayer reads from the chain. Every method throws `UpstreamError`
 * when the provider fails; none returns a half answer.
 */
export interface ChainReader {
  tip(): Promise<{ slot: number }>;
  /** The output that holds this asset (a one-of-a-kind token), or null if nobody does. */
  utxoHolding(unit: string): Promise<ChainUtxo | null>;
  /** Every unspent output at the address, in any order. */
  utxosAt(address: string): Promise<ChainUtxo[]>;
  /** Every transaction that touched the address, in any order. */
  txsAt(address: string): Promise<ChainTxRef[]>;
  /** The outputs of a transaction. */
  outputsOf(hash: string): Promise<ChainUtxo[]>;
}
