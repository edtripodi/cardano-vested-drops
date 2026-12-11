import {
  applyParamsToScript,
  BuiltTx,
  builtinByteString,
  guard,
  IFetcher,
  integer,
  ISubmitter,
  mint,
  NetworkInput,
  output,
  outputReference,
  referenceInput,
  resolveScriptHash,
  spend,
  stringToHex,
  timeAt,
  TxBuilder,
  TxWallet,
  UTxO,
  validity,
} from "@meshsdk/core";

import { vestingScriptAddress } from "@contracts-library/meshjs";

import {
  type CampaignDatum,
  type ClaimItemInput,
  type Credential,
  campaignDatumData,
  claimData,
  closeData,
  createData,
  feeTagData,
  sweepData,
  vestingDatumData,
} from "./campaign-data.js";
import { type Blueprint, bundledBlueprint, findValidator, LANGUAGE_VERSION } from "./blueprint.js";

// Transactions of the `campaign` validator: create, claim in a batch, sweep.
// Framework-agnostic like contract.ts (no Node-only imports).

/** Ada the campaign UTxO keeps on top of the per-claim reserves (mirrors the validator). */
export const MIN_CAMPAIGN_LOVELACE = 5_000_000n;

/**
 * What the claim fee output must hold at least to be a valid output: its
 * address and its inline `FeeTag` datum need about 1.04 ada at the current
 * `coinsPerUtxoByte`. The validator asks for *at least* `claim_fee × items`
 * (spec §5), so a fee below this, paid for one leaf, is topped up to it.
 */
export const MIN_FEE_OUTPUT_LOVELACE = 1_200_000n;

/** Lovelace of the claim fee output of a claim of `items` leaves. */
export function claimFeeLovelace(claimFee: bigint, items: number): bigint {
  const due = claimFee * BigInt(items);
  return due < MIN_FEE_OUTPUT_LOVELACE ? MIN_FEE_OUTPUT_LOVELACE : due;
}

/** The parameters of the validator that are not the seed or the token name. */
export type CampaignDeps = {
  /** Script hash of ContractsLibrary's `linear_vesting`. */
  vestingScriptHash: string;
  settingsPolicy: string;
  /** Hex asset name of the Settings NFT. */
  settingsTokenName: string;
  maxCreationFee: bigint;
  maxClaimFee: bigint;
};

/** What identifies one campaign: its thread token name and the seed UTxO that made it unique. */
export type CampaignRef = {
  tokenName: string;
  seed: { txHash: string; outputIndex: number };
};

export type CampaignScripts = {
  script: string;
  policyId: string;
  address: string;
  /** Asset unit of the thread token. */
  unit: string;
};

/** The Settings UTxO and the fees it holds, as the caller read them. */
export type SettingsRef = {
  utxo: UTxO;
  creationFee: bigint;
  claimFee: bigint;
  /** Bech32 address of the fee output. */
  feeAddress: string;
};

/** Validity window in slots; the script's upper bound is the time the upper slot starts. */
export type SlotWindow = { fromSlot: number; untilSlot: number };

/** Where the contract reads the chain and sends transactions; every Mesh provider is both. */
export type CampaignProvider = IFetcher & ISubmitter;

export type CampaignContractInput = {
  provider: CampaignProvider;
  network: NetworkInput;
  /** 0 for devnet, preview and preprod; 1 for mainnet. */
  networkId: 0 | 1;
  wallet: TxWallet;
  deps: CampaignDeps;
  /** Defaults to the blueprint bundled at build time. */
  blueprint?: Blueprint;
};

type Value = Record<string, bigint>;

function toValue(amount: { unit: string; quantity: string }[]): Value {
  const value: Value = {};
  for (const { unit, quantity } of amount) value[unit] = (value[unit] ?? 0n) + BigInt(quantity);
  return value;
}

function minus(from: Value, take: Value): Value {
  const out: Value = { ...from };
  for (const [unit, quantity] of Object.entries(take)) {
    const left = (out[unit] ?? 0n) - quantity;
    if (left < 0n) throw new Error("The campaign UTxO does not hold what the claims take");
    if (left === 0n) delete out[unit];
    else out[unit] = left;
  }
  return out;
}

const bundleValue = (bundle: { policy: string; name: string; total: bigint }[]): Value => {
  const value: Value = {};
  for (const a of bundle) value[a.policy + a.name] = (value[a.policy + a.name] ?? 0n) + a.total;
  return value;
};

/** Min-UTxO of an output holding the ~7.8 KB script (34.6 ada at 4 310 lovelace/byte). */
const DEPLOY_LOVELACE = 35_000_000n;

/** The validator as the transaction uses it: attached, or read from a reference output. */
function scriptSource(scripts: CampaignScripts, scriptUtxo?: UTxO) {
  return scriptUtxo
    ? { reference: scriptUtxo, version: LANGUAGE_VERSION }
    : { code: scripts.script, version: LANGUAGE_VERSION };
}

export class CampaignContract {
  private readonly builder: TxBuilder;
  private readonly code: string;

  constructor(private readonly input: CampaignContractInput) {
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    const blueprint = input.blueprint ?? (bundledBlueprint as Blueprint | null);
    if (blueprint === null) throw new Error("No blueprint bundled: build the on-chain component first");
    this.code = findValidator(blueprint, "campaign.spend");
  }

  /** Pure: the parameterised script, its policy id and address. */
  getScripts(ref: CampaignRef): CampaignScripts {
    const { deps } = this.input;
    const script = applyParamsToScript(
      this.code,
      [
        outputReference(ref.seed.txHash, ref.seed.outputIndex),
        builtinByteString(ref.tokenName),
        builtinByteString(deps.vestingScriptHash),
        builtinByteString(deps.settingsPolicy),
        builtinByteString(deps.settingsTokenName),
        integer(deps.maxCreationFee),
        integer(deps.maxClaimFee),
      ],
      "JSON",
    );
    const policyId = resolveScriptHash(script, LANGUAGE_VERSION);
    return {
      script,
      policyId,
      address: this.builder.scriptAddress({ code: script, version: LANGUAGE_VERSION }),
      unit: policyId + ref.tokenName,
    };
  }

  /** Mint the thread token and fund the campaign. `datum.claimDeadlineMs` must be after the window. */
  async create(args: {
    tokenName: string;
    seed: UTxO;
    datum: CampaignDatum;
    settings: SettingsRef;
    window: SlotWindow;
  }): Promise<{ tx: BuiltTx; ref: CampaignRef }> {
    const tokenName = stringToHex(args.tokenName);
    const ref: CampaignRef = {
      tokenName,
      seed: { txHash: args.seed.input.txHash, outputIndex: args.seed.input.outputIndex },
    };
    const scripts = this.getScripts(ref);
    const { datum } = args;
    const funding: Value = {
      lovelace: BigInt(datum.leaves) * datum.reserve + MIN_CAMPAIGN_LOVELACE,
      ...bundleValue(datum.allocated),
      [scripts.unit]: 1n,
    };
    const tx = await this.builder.build(
      [
        spend.pubKey({ utxo: args.seed }),
        mint.plutus({
          script: { code: scripts.script, version: LANGUAGE_VERSION },
          redeemer: { data: createData() },
          assets: { [tokenName]: 1n },
        }),
        output({
          address: scripts.address,
          value: funding,
          datum: { type: "inline", data: campaignDatumData(datum) },
          label: "campaign",
        }),
        output({
          address: args.settings.feeAddress,
          value: { lovelace: args.settings.creationFee },
          datum: { type: "inline", data: feeTagData(scripts.policyId) },
          label: "creationFee",
        }),
        referenceInput({ utxo: args.settings.utxo }),
        guard.pubKey({ keyHash: this.keyHash(datum.authority) }),
        validity({ invalidBefore: args.window.fromSlot, invalidHereafter: args.window.untilSlot }),
      ],
      { payer: this.input.wallet },
    );
    return { tx, ref };
  }

  /**
   * Claim leaves in one transaction. `items` come from `CampaignTree.planClaims`
   * and `nextRoot` is the root they leave. Positions are paid in item order,
   * right after the continuation.
   */
  async claim(args: {
    ref: CampaignRef;
    utxo: UTxO;
    datum: CampaignDatum;
    items: ClaimItemInput[];
    nextRoot: string;
    settings: SettingsRef;
    window: SlotWindow;
    /** Output holding the script (see `deployScript`); it keeps the script out of the transaction. */
    scriptUtxo?: UTxO;
  }): Promise<BuiltTx> {
    const scripts = this.getScripts(args.ref);
    const { datum, items } = args;
    const startMs = timeAt(this.input.network, args.window.untilSlot);
    const positions = items.map((item) => ({
      item,
      value: { lovelace: datum.reserve, ...bundleValue(item.leaf.bundle) } as Value,
    }));
    const claimed: Value = {};
    for (const p of positions) {
      for (const [unit, q] of Object.entries(p.value)) claimed[unit] = (claimed[unit] ?? 0n) + q;
    }
    const continuation = minus(toValue(args.utxo.output.amount), claimed);
    return this.builder.build(
      [
        spend.plutus({
          utxo: args.utxo,
          script: scriptSource(scripts, args.scriptUtxo),
          redeemer: { data: claimData(items) },
        }),
        output({
          address: scripts.address,
          value: continuation,
          datum: { type: "inline", data: campaignDatumData({ ...datum, root: args.nextRoot }) },
          label: "continuation",
        }),
        ...positions.map((p, k) =>
          output({
            address: this.vestingAddress(),
            value: p.value,
            datum: {
              type: "inline",
              data: vestingDatumData(p.item.leaf, datum.authority, startMs, datum.durationMs, datum.graceMs),
            },
            label: `position${k}`,
          }),
        ),
        output({
          address: args.settings.feeAddress,
          value: { lovelace: claimFeeLovelace(args.settings.claimFee, items.length) },
          datum: { type: "inline", data: feeTagData(scripts.policyId) },
          label: "claimFee",
        }),
        referenceInput({ utxo: args.settings.utxo }),
        validity({ invalidBefore: args.window.fromSlot, invalidHereafter: args.window.untilSlot }),
      ],
      { payer: this.input.wallet },
    );
  }

  /** After `claim_deadline`: burn the thread token and take back what is left. */
  async sweep(args: {
    ref: CampaignRef;
    utxo: UTxO;
    datum: CampaignDatum;
    /** Its lower slot must start after `claimDeadlineMs`, or the validator refuses it. */
    window: SlotWindow;
    scriptUtxo?: UTxO;
  }): Promise<BuiltTx> {
    const scripts = this.getScripts(args.ref);
    return this.builder.build(
      [
        spend.plutus({
          utxo: args.utxo,
          script: scriptSource(scripts, args.scriptUtxo),
          redeemer: { data: sweepData() },
        }),
        mint.plutus({
          script: scriptSource(scripts, args.scriptUtxo),
          redeemer: { data: closeData() },
          assets: { [args.ref.tokenName]: -1n },
        }),
        guard.pubKey({ keyHash: this.keyHash(args.datum.authority) }),
        validity({ invalidBefore: args.window.fromSlot, invalidHereafter: args.window.untilSlot }),
      ],
      { payer: this.input.wallet },
    );
  }

  /**
   * Publish the script in an output of the wallet, so later transactions read it
   * instead of carrying it. The ada locked there is recovered by spending the output.
   */
  async deployScript(ref: CampaignRef): Promise<BuiltTx> {
    const scripts = this.getScripts(ref);
    return this.builder.build(
      [
        output({
          address: await this.input.wallet.getChangeAddress(),
          value: { lovelace: DEPLOY_LOVELACE },
          scriptRef: { code: scripts.script, version: LANGUAGE_VERSION },
          label: "script",
        }),
      ],
      { payer: this.input.wallet },
    );
  }

  private vestingAddress(): string {
    return vestingScriptAddress(this.input.networkId);
  }

  private keyHash(authority: Credential): string {
    if (authority.kind !== "key") throw new Error("Only a key authority can be signed for here");
    return authority.hash;
  }
}
