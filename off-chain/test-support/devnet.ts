import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";

import { vestingScriptAddress } from "@contracts-library/meshjs";
import { config as loadDotenv } from "dotenv";
import {
  deserializeAddress,
  MeshWallet,
  mint,
  NetworkInput,
  pubKeyAddress,
  resolveNativeScriptHash,
  serializeAddressObj,
  slotAt,
  stringToHex,
  TxBuilder,
  UTxO,
  YaciProvider,
} from "@meshsdk/core";

import { type CampaignDeps, CampaignContract, type SettingsRef } from "../src/campaign.js";
import { type Credential } from "../src/campaign-data.js";
import { hasBundledBlueprint } from "../src/blueprint.js";
import { resolveNetwork } from "../src/node.js";
import { launchSettings } from "../src/settings.js";

// What the campaign integration tests share: a funded wallet on a Yaci devnet,
// a test token, the Settings UTxO and a contract wired to them.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

/** A devnet is live and the blueprint is bundled. */
export const canRunDevnetTests = indexerUrl !== "" && hasBundledBlueprint();

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 90,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

export type Built = {
  tx: string;
  txHash: string;
  sign(): Promise<unknown>;
  submit(): Promise<unknown>;
};

/** Sign, submit and wait until the transaction's outputs are indexed. */
export async function send(provider: YaciProvider, built: Built): Promise<string> {
  await built.sign();
  await built.submit();
  await poll(
    async () => {
      try {
        return await provider.fetchUTxOs(built.txHash);
      } catch {
        return [];
      }
    },
    (u) => u.length > 0,
    60,
  );
  return built.txHash;
}

export const keyCredential = (hash: string): Credential => ({ kind: "key", hash });

export const lovelaceOf = (u: UTxO): bigint =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity);

export type Devnet = {
  provider: YaciProvider;
  network: NetworkInput;
  wallet: MeshWallet;
  address: string;
  authorityHash: string;
  /** Hex name and policy of the test token the wallet holds. */
  policyId: string;
  tokenName: string;
  settings: SettingsRef;
  contract: CampaignContract;
  deps: CampaignDeps;
  vestingAddress: string;
  /** Slot of the devnet clock right now. */
  nowSlot: () => number;
};

export type DevnetOptions = {
  creationFee?: bigint;
  claimFee?: bigint;
  /** Ada to request from the faucet. */
  fundingAda?: string;
};

export async function setupDevnet(options: DevnetOptions = {}): Promise<Devnet> {
  const creationFee = options.creationFee ?? 2_000_000n;
  const claimFee = options.claimFee ?? 1_500_000n;
  const provider = new YaciProvider(indexerUrl, adminUrl);
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const authorityHash = deserializeAddress(address).pubKeyHash;

  await provider.addressTopup(address, "10");
  await provider.addressTopup(address, options.fundingAda ?? "10000");
  await poll(() => provider.fetchAddressUTxOs(address), (u) => u.length >= 2);

  const network = await resolveNetwork(
    { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: words },
    provider,
  );
  const builder = new TxBuilder({ network, provider });

  // The test token the campaigns distribute: one native policy of the wallet's key.
  const nativePolicy = { type: "sig" as const, keyHash: authorityHash };
  const policyId = resolveNativeScriptHash(nativePolicy);
  const tokenName = stringToHex("DROP");
  const mintToken = await builder.build(
    [mint.native({ script: nativePolicy, assets: { [tokenName]: 1_000_000_000n } })],
    { payer: wallet },
  );
  await send(provider, mintToken as unknown as Built);

  // The real ContractsLibrary Settings, with the fees paid to a treasury key.
  const treasuryHash = randomBytes(28).toString("hex");
  const treasuryAddress = serializeAddressObj(pubKeyAddress(treasuryHash), 0);
  const launched = await launchSettings({
    provider,
    network,
    wallet,
    seed: await largestUtxo(provider, address),
    setup: { authority: authorityHash, applyDelayMs: 60_000, networkId: 0 },
    fees: { creationFee, claimFee, feeAddress: keyCredential(treasuryHash) },
  });
  const settingsHash = await send(provider, launched.tx as unknown as Built);
  const settingsUtxo = (await provider.fetchUTxOs(settingsHash)).find(
    (u) => u.output.address === launched.scripts.address,
  )!;

  const deps: CampaignDeps = {
    vestingScriptHash: deserializeAddress(vestingScriptAddress(0)).scriptHash,
    settingsPolicy: launched.scripts.policyId,
    settingsTokenName: launched.scripts.tokenName,
    maxCreationFee: 3_000_000n,
    maxClaimFee: 2_000_000n,
  };
  const contract = new CampaignContract({ provider, network, networkId: 0, wallet, deps });

  return {
    provider,
    network,
    wallet,
    address,
    authorityHash,
    policyId,
    tokenName,
    settings: { utxo: settingsUtxo, creationFee, claimFee, feeAddress: treasuryAddress },
    contract,
    deps,
    vestingAddress: vestingScriptAddress(0),
    nowSlot: () => slotAt(network, Date.now()),
  };
}

/** The wallet's largest UTxO, to seed a campaign. */
export async function largestUtxo(provider: YaciProvider, address: string): Promise<UTxO> {
  return (await provider.fetchAddressUTxOs(address)).sort((a, b) => (lovelaceOf(b) > lovelaceOf(a) ? 1 : -1))[0]!;
}
