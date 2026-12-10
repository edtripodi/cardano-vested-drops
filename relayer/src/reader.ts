import type { IFetcher, UTxO } from "@meshsdk/core";

import { type ChainReader, type ChainUtxo, UpstreamError } from "./chain.js";

const TIMEOUT_MS = 10_000;

/** The part of a Mesh provider the relayer reads from. `fetchLatestBlock` is optional in Mesh. */
type Provider = Pick<IFetcher, "fetchAddressTxs" | "fetchAddressUTxOs" | "fetchAssetAddresses" | "fetchUTxOs"> & {
  fetchLatestBlock?: () => Promise<{ slot: string }>;
};

/** Only what the API carries: provider-specific fields never leave the reader. */
function toChainUtxo({ input, output }: UTxO): ChainUtxo {
  return {
    input: { txHash: input.txHash, outputIndex: input.outputIndex },
    output: {
      address: output.address,
      amount: output.amount.map(({ unit, quantity }) => ({ unit, quantity })),
      ...(output.plutusData === undefined ? {} : { plutusData: output.plutusData }),
      ...(output.scriptHash === undefined ? {} : { scriptHash: output.scriptHash }),
    },
  };
}

/** The reader over a Mesh provider. Every failure, and every wait over `timeoutMs`, becomes an `UpstreamError`. */
export function providerReader(provider: Provider, timeoutMs = TIMEOUT_MS): ChainReader {
  const guarded = <T>(work: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new UpstreamError()), timeoutMs);
      work().then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        () => {
          clearTimeout(timer);
          reject(new UpstreamError());
        },
      );
    });

  return {
    tip: () =>
      guarded(async () => {
        if (provider.fetchLatestBlock === undefined) throw new Error("no tip");
        return { slot: Number((await provider.fetchLatestBlock()).slot) };
      }),

    utxoHolding: (unit) =>
      guarded(async () => {
        const holders = (await provider.fetchAssetAddresses(unit)).filter((h) => BigInt(h.quantity) > 0n);
        for (const { address } of holders) {
          const found = (await provider.fetchAddressUTxOs(address, unit)).find((u) =>
            u.output.amount.some((a) => a.unit === unit && BigInt(a.quantity) > 0n),
          );
          if (found !== undefined) return toChainUtxo(found);
        }
        return null;
      }),

    txsAt: (address) =>
      guarded(async () =>
        (await provider.fetchAddressTxs(address, { order: "asc" })).map((tx) => ({
          hash: tx.hash,
          slot: Number(tx.slot),
          index: tx.index,
        })),
      ),

    outputsOf: (hash) => guarded(async () => (await provider.fetchUTxOs(hash)).map(toChainUtxo)),
  };
}
