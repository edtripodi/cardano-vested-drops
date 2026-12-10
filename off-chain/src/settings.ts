import {
  launchParts,
  SETTINGS_TOKEN_NAME,
  settingsScript,
  settingsScriptAddress,
} from "@contracts-library/meshjs";
import {
  BuiltTx,
  NetworkInput,
  resolveScriptHash,
  TxBuilder,
  TxWallet,
  UTxO,
  type PlutusScript,
} from "@meshsdk/core";

import { type CampaignProvider } from "./campaign.js";
import { type FeeSettingsInput, feeSettingsData } from "./campaign-data.js";

// The fee settings of the campaigns live in a ContractsLibrary Settings UTxO.
// A campaign only reads it (as a reference input) and trusts its NFT.

/** What identifies one Settings instance: the seed that made its NFT unique, who may change it and how fast. */
export type SettingsSetup = {
  seed: { txHash: string; outputIndex: number };
  /** Key hash allowed to propose and apply changes. */
  authority: string;
  /** Delay in ms between proposing a change and applying it. */
  applyDelayMs: number;
  networkId: 0 | 1;
};

export type SettingsScripts = {
  script: PlutusScript;
  /** Policy id of the Settings NFT: the `settings_policy` parameter of a campaign. */
  policyId: string;
  /** Hex name of the Settings NFT: the `settings_token_name` parameter of a campaign. */
  tokenName: string;
  address: string;
};

export function getSettingsScripts(setup: SettingsSetup): SettingsScripts {
  const credential = { kind: "key" as const, hash: setup.authority };
  const script = settingsScript({
    seedUtxo: setup.seed,
    proposeAuth: credential,
    applyAuth: credential,
    applyDelay: setup.applyDelayMs,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });
  return {
    script,
    policyId: resolveScriptHash(script.code, script.version),
    tokenName: SETTINGS_TOKEN_NAME,
    address: settingsScriptAddress(script, setup.networkId),
  };
}

/** Mint the Settings NFT, spending the seed UTxO, with the first fee values. */
export async function launchSettings(args: {
  provider: CampaignProvider;
  network: NetworkInput;
  wallet: TxWallet;
  seed: UTxO;
  setup: Omit<SettingsSetup, "seed">;
  fees: FeeSettingsInput;
}): Promise<{ tx: BuiltTx; scripts: SettingsScripts }> {
  const scripts = getSettingsScripts({
    ...args.setup,
    seed: { txHash: args.seed.input.txHash, outputIndex: args.seed.input.outputIndex },
  });
  const builder = new TxBuilder({ network: args.network, provider: args.provider });
  const tx = await builder.build(
    launchParts({
      script: scripts.script,
      seedUtxo: args.seed,
      datum: { current: feeSettingsData(args.fees), next: null, nextApply: null },
      applyAuth: { kind: "key", hash: args.setup.authority },
      networkId: args.setup.networkId,
    }),
    { payer: args.wallet },
  );
  return { tx, scripts };
}
