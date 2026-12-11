import { KoiosProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { UpstreamError } from "./chain.js";
import { providerReader } from "./reader.js";

const utxo = (txHash: string, outputIndex: number, extra: object = {}, units = ["lovelace"]) => ({
  input: { txHash, outputIndex },
  output: {
    address: "addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq",
    amount: units.map((unit) => ({ unit, quantity: "1" })),
    dataHash: "ab".repeat(32),
    scriptRef: "8201",
    ...extra,
  },
});

const fake = (overrides: Record<string, unknown> = {}) =>
  ({
    fetchLatestBlock: async () => ({ slot: "126000000" }),
    fetchAssetAddresses: async () => [{ address: "addr_test1holder", quantity: "1" }],
    fetchAddressUTxOs: async () => [utxo("aa".repeat(32), 0, { plutusData: "d87980" }, ["lovelace", "ee".repeat(28) + "01"])],
    fetchAddressTxs: async () => [
      { hash: "02".repeat(32), slot: "300", index: 4 },
      { hash: "01".repeat(32), slot: "200", index: 0 },
    ],
    fetchUTxOs: async () => [utxo("aa".repeat(32), 0, { scriptHash: "cd".repeat(28) })],
    ...overrides,
  }) as never;

describe("providerReader", () => {
  it("reads the tip slot as a number", async () => {
    expect(await providerReader(fake()).tip()).toEqual({ slot: 126_000_000 });
  });

  it("finds the output that holds an asset and keeps only the fields of the API", async () => {
    const found = await providerReader(fake()).utxoHolding("ee".repeat(28) + "01");
    expect(found).toEqual({
      input: { txHash: "aa".repeat(32), outputIndex: 0 },
      output: {
        address: "addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq",
        amount: [
          { unit: "lovelace", quantity: "1" },
          { unit: "ee".repeat(28) + "01", quantity: "1" },
        ],
        plutusData: "d87980",
      },
    });
  });

  it("leaves out a script hash or a datum the provider reports as null (the API says absent, never null)", async () => {
    const reader = providerReader(
      fake({ fetchUTxOs: async () => [utxo("aa".repeat(32), 0, { scriptHash: null, plutusData: null })] }),
    );
    const [out] = await reader.outputsOf("aa".repeat(32));
    expect(out!.output).not.toHaveProperty("scriptHash");
    expect(out!.output).not.toHaveProperty("plutusData");
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  it("answers null when nobody holds the asset, or only a zero balance does", async () => {
    expect(await providerReader(fake({ fetchAssetAddresses: async () => [] })).utxoHolding("x")).toBeNull();
    const zero = fake({ fetchAssetAddresses: async () => [{ address: "addr_test1holder", quantity: "0" }] });
    expect(await providerReader(zero).utxoHolding("ee".repeat(28) + "01")).toBeNull();
  });

  it("answers null when the holder's outputs do not hold it any more", async () => {
    const reader = providerReader(fake({ fetchAddressUTxOs: async () => [utxo("aa".repeat(32), 0)] }));
    expect(await reader.utxoHolding("ee".repeat(28) + "01")).toBeNull();
  });

  it("lists the unspent outputs of an address with their inline datum, and nothing else of the provider", async () => {
    let asked: unknown[] = [];
    const reader = providerReader(
      fake({
        fetchAddressUTxOs: async (...args: unknown[]) => {
          asked = args;
          return [utxo("aa".repeat(32), 1, { plutusData: "d87980" }), utxo("bb".repeat(32), 0)];
        },
      }),
    );
    const found = await reader.utxosAt("addr_test1x");
    expect(asked).toEqual(["addr_test1x"]);
    expect(found.map((u) => u.input)).toEqual([
      { txHash: "aa".repeat(32), outputIndex: 1 },
      { txHash: "bb".repeat(32), outputIndex: 0 },
    ]);
    expect(found[0]!.output.plutusData).toBe("d87980");
    expect(found[0]!.output).not.toHaveProperty("dataHash");
    expect(found[1]!.output).not.toHaveProperty("plutusData");
  });

  it("answers an empty list for an address with no outputs, and an upstream error when the provider fails", async () => {
    expect(await providerReader(fake({ fetchAddressUTxOs: async () => [] })).utxosAt("addr_test1x")).toEqual([]);
    const boom = fake({
      fetchAddressUTxOs: async () => {
        throw new Error("GET https://cardano-preprod.example/KEY123 failed");
      },
    });
    await expect(providerReader(boom).utxosAt("addr_test1x")).rejects.toBeInstanceOf(UpstreamError);
  });

  it("lists the transactions of an address with their slot and index, oldest first as asked", async () => {
    let asked: unknown;
    const reader = providerReader(
      fake({
        fetchAddressTxs: async (_address: string, options: unknown) => {
          asked = options;
          return [{ hash: "02".repeat(32), slot: "300", index: 4 }];
        },
      }),
    );
    expect(await reader.txsAt("addr_test1x")).toEqual([{ hash: "02".repeat(32), slot: 300, index: 4 }]);
    expect(asked).toMatchObject({ order: "asc" });
  });

  it("asks Koios for the order by the name it understands, since it answers 400 to `asc` and Mesh hides that as an empty list", async () => {
    let asked: unknown;
    const koios = Object.assign(Object.create(KoiosProvider.prototype), {
      fetchAddressTxs: async (_address: string, options: unknown) => {
        asked = options;
        return [{ hash: "02".repeat(32), slot: "300", index: 4 }];
      },
    });
    expect(await providerReader(koios).txsAt("addr_test1x")).toHaveLength(1);
    expect(asked).toMatchObject({ order: "block_height.asc" });
  });

  it("returns the outputs of a transaction by ascending index, whatever order the provider uses", async () => {
    const reader = providerReader(
      fake({ fetchUTxOs: async () => [utxo("aa".repeat(32), 2), utxo("aa".repeat(32), 0), utxo("aa".repeat(32), 1)] }),
    );
    expect((await reader.outputsOf("aa".repeat(32))).map((o) => o.input.outputIndex)).toEqual([0, 1, 2]);
  });

  it("maps the outputs of a transaction, with their script hash", async () => {
    const [out] = await providerReader(fake()).outputsOf("aa".repeat(32));
    expect(out!.output.scriptHash).toBe("cd".repeat(28));
    expect(out!.output).not.toHaveProperty("dataHash");
    expect(out!.output).not.toHaveProperty("scriptRef");
  });

  it("turns any provider failure into an upstream error that says nothing about the cause", async () => {
    const boom = fake({
      fetchLatestBlock: async () => {
        throw new Error("GET https://cardano-preprod.example/KEY123 failed");
      },
    });
    const error = await providerReader(boom).tip().then(() => null, (e) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect(error.message).not.toContain("KEY123");
    expect(error.cause).toBeUndefined();
  });

  it("gives up on a provider that does not answer", async () => {
    const stuck = fake({ fetchLatestBlock: () => new Promise(() => undefined) });
    await expect(providerReader(stuck, 20).tip()).rejects.toBeInstanceOf(UpstreamError);
  });

  it("fails when the provider cannot give the tip", async () => {
    await expect(providerReader(fake({ fetchLatestBlock: undefined })).tip()).rejects.toBeInstanceOf(UpstreamError);
  });
});
