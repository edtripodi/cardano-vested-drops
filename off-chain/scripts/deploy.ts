// Deploys the demo of the protocol to the network in ../.env (preprod), one
// stage at a time. Each stage is idempotent: it records what it created in
// deployment/<network>.json and skips itself when that is already there.
//
//   npx tsx scripts/deploy.ts <settings|token|campaign|refscript|claim> [--dry]
//   npx tsx scripts/deploy.ts relayer-file
//     writes ../relayer/campaigns/<policy id>.json for the recorded campaign
//   npx tsx scripts/deploy.ts campaign --fresh [--leaf=<key hash|self|random>:<amount>]... [--dry]
//
// `--fresh` retires the recorded campaign (it stays in `retired`, to be swept
// after its deadline) and creates another one. Each `--leaf` is a beneficiary
// and the amount of the token it receives; `self` is this wallet and `random`
// a key nobody holds. Without `--leaf` the demo's three leaves are used.

// `--dry` builds and evaluates the transaction and prints its size and fee,
// but sends nothing. MNEMONIC and the provider key (see PROVIDER) come from
// off-chain/.env; nothing here prints them.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { vestingScriptAddress } from "@contracts-library/meshjs";
import {
  deserializeAddress,
  MeshWallet,
  mint,
  pubKeyAddress,
  resolveNativeScriptHash,
  serializeAddressObj,
  slotAt,
  stringToHex,
  TxBuilder,
  UTxO,
} from "@meshsdk/core";

import { CampaignContract, type CampaignRef, type SettingsRef } from "../src/campaign.js";
import { relayerCampaignFile } from "../src/relayer-file.js";
import { type CampaignDatum, CampaignTree, claimedAtRoot, decodeCampaignDatum, type Leaf } from "../src/campaign-data.js";
import { createProvider, loadEnv, resolveNetwork } from "../src/node.js";
import { getSettingsScripts, launchSettings } from "../src/settings.js";

const here = dirname(fileURLToPath(import.meta.url));
const stateDir = resolve(here, "..", "deployment");

// Parameters of the demo. The fee ceilings are compiled into every campaign
// script; the floors live in Settings and can be changed later.
const FEES = { creationFee: 2_000_000n, claimFee: 500_000n };
const CEILINGS = { maxCreationFee: 10_000_000n, maxClaimFee: 2_000_000n };
const SETTINGS_APPLY_DELAY_MS = 86_400_000;
// The provider's node validates against its own tip, which lagged the wall clock by about a minute
// (preprod, 2026-12-10); a lower bound closer than that is "outside the validity interval".
const NODE_LAG_SLOTS = 120;
const DEMO = {
  tokenName: "VDROP",
  tokenSupply: 1_000_000n,
  durationMs: 86_400_000,
  graceMs: 86_400_000,
  maxRangeWidthMs: 600_000,
  reserve: 2_000_000n,
  daysOpen: 30,
  totals: [1000n, 2500n, 1200n],
};

type Campaign = {
  txHash: string;
  ref: CampaignRef;
  policyId: string;
  address: string;
  claimDeadlineMs: number;
  /** Key hashes of the leaves, in order. */
  beneficiaries: string[];
  /** Amount of the token of each leaf, in order; the demo's when absent. */
  totals?: string[];
  /** Indexes of the leaves already claimed. */
  claimed: number[];
};

type State = {
  settings?: { seed: { txHash: string; outputIndex: number }; txHash: string; policyId: string; address: string };
  token?: { txHash: string; policyId: string; tokenName: string };
  campaign?: Campaign;
  refscript?: { txHash: string; outputIndex: number };
  /** Campaigns replaced by `campaign --fresh`. */
  retired?: { campaign: Campaign; refscript?: { txHash: string; outputIndex: number } }[];
};

type Built = { tx: string; txHash: string; fee?: unknown; sign(): Promise<unknown>; submit(): Promise<unknown> };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const explorer = (hash: string) => `https://preprod.cardanoscan.io/transaction/${hash}`;
const HASH = /^[0-9a-f]{56}$/;
const lovelace = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

async function main() {
  const [stage, ...flags] = process.argv.slice(2);
  const dry = flags.includes("--dry");
  const fresh = flags.includes("--fresh");
  const leafFlags = flags.filter((f) => f.startsWith("--leaf="));
  const unknown = flags.filter((f) => !["--dry", "--fresh"].includes(f) && !f.startsWith("--leaf="));
  if (unknown.length > 0) throw new Error(`unknown option: ${unknown.join(" ")}`);
  if ((fresh || leafFlags.length > 0) && stage !== "campaign") throw new Error("--fresh and --leaf only apply to the campaign stage");
  if (leafFlags.length > 0 && !fresh) throw new Error("--leaf needs --fresh: the recorded campaign would otherwise be kept");
  const stages = ["settings", "token", "campaign", "refscript", "claim", "relayer-file"];
  if (!stage || !stages.includes(stage)) throw new Error(`usage: deploy.ts <${stages.join("|")}> [--dry]`);

  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const env = loaded.env;
  if (env.network !== "preprod") throw new Error(`This script only deploys to preprod, not ${env.network}`);

  const provider = createProvider(env.provider);
  const network = await resolveNetwork(env, provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const authority = deserializeAddress(address).pubKeyHash;
  const builder = new TxBuilder({ network, provider });

  const statePath = resolve(stateDir, `${env.network}.json`);
  const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
  const save = () => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
  };

  async function send(label: string, built: Built): Promise<string | undefined> {
    console.log(`${label}: ${built.tx.length / 2} bytes, fee ${built.fee}`);
    if (dry) return undefined;
    await built.sign();
    await built.submit();
    console.log(`${label}: submitted ${built.txHash}\n  ${explorer(built.txHash)}`);
    for (let i = 0; i < 90; i++) {
      const found = await provider.fetchUTxOs(built.txHash).catch(() => []);
      if (found.length > 0) return built.txHash;
      await wait(5000);
    }
    throw new Error(`${label}: not confirmed after 7.5 minutes (${built.txHash})`);
  }
  const largestUtxo = async (): Promise<UTxO> => {
    const [largest] = (await provider.fetchAddressUTxOs(address)).sort((a, b) => Number(lovelace(b) - lovelace(a)));
    // Koios answers an empty list when it cannot read the address, so a bad key shows up here too.
    if (!largest) throw new Error(`The wallet ${address} has no funds on ${env.network}: fund it from the faucet, and check the provider key`);
    return largest;
  };
  const nowSlot = () => slotAt(network, Date.now());

  const setup = { authority, applyDelayMs: SETTINGS_APPLY_DELAY_MS, networkId: env.networkId };
  const contractFor = async () => {
    if (!state.settings) throw new Error("Run the settings stage first");
    const scripts = getSettingsScripts({ ...setup, seed: state.settings.seed });
    const utxo = (await provider.fetchAddressUTxOs(scripts.address)).find((u) =>
      u.output.amount.some((a) => a.unit === scripts.policyId + scripts.tokenName),
    );
    if (!utxo) throw new Error("The Settings UTxO was not found at its address");
    const settings: SettingsRef = {
      utxo,
      creationFee: FEES.creationFee,
      claimFee: FEES.claimFee,
      // Settings records the fee address as a bare key credential, so the fee
      // output must go to that key's enterprise address, not to the wallet's
      // base address (the validator compares addresses exactly).
      feeAddress: serializeAddressObj(pubKeyAddress(authority), env.networkId),
    };
    const contract = new CampaignContract({
      provider,
      network,
      networkId: env.networkId,
      wallet,
      deps: {
        vestingScriptHash: deserializeAddress(vestingScriptAddress(env.networkId)).scriptHash,
        settingsPolicy: scripts.policyId,
        settingsTokenName: scripts.tokenName,
        ...CEILINGS,
      },
    });
    return { contract, settings };
  };

  const totalsOf = (c: Campaign): bigint[] => (c.totals ? c.totals.map(BigInt) : DEMO.totals);
  const demoLeaves = (beneficiaries: string[], totals: bigint[]): Leaf[] =>
    beneficiaries.map((hash, i) => ({
      beneficiary: { kind: "key", hash },
      bundle: [{ policy: state.token!.policyId, name: state.token!.tokenName, total: totals[i]! }],
    }));
  const demoDatum = (totals: bigint[], claimDeadlineMs: number, root: string): CampaignDatum => ({
    root,
    authority: { kind: "key", hash: authority },
    durationMs: DEMO.durationMs,
    graceMs: DEMO.graceMs,
    claimDeadlineMs,
    maxRangeWidthMs: DEMO.maxRangeWidthMs,
    reserve: DEMO.reserve,
    allocated: [
      { policy: state.token!.policyId, name: state.token!.tokenName, total: totals.reduce((a, b) => a + b, 0n) },
    ],
    leaves: totals.length,
    maxClaimsPerTx: 12,
  });

  if (stage === "settings") {
    if (state.settings) return console.log("settings: already deployed", state.settings.policyId);
    const seed = await largestUtxo();
    const { tx, scripts } = await launchSettings({
      provider,
      network,
      wallet,
      seed,
      setup,
      fees: { ...FEES, feeAddress: { kind: "key", hash: authority } },
    });
    const txHash = await send("settings", tx as unknown as Built);
    if (!txHash) return;
    state.settings = {
      seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
      txHash,
      policyId: scripts.policyId,
      address: scripts.address,
    };
    save();
    console.log(`settings policy id: ${scripts.policyId}\nsettings address:   ${scripts.address}`);
  }

  if (stage === "token") {
    if (state.token) return console.log("token: already minted", state.token.policyId);
    const native = { type: "sig" as const, keyHash: authority };
    const tokenName = stringToHex(DEMO.tokenName);
    const tx = await builder.build([mint.native({ script: native, assets: { [tokenName]: DEMO.tokenSupply } })], {
      payer: wallet,
    });
    const txHash = await send("token", tx as unknown as Built);
    if (!txHash) return;
    state.token = { txHash, policyId: resolveNativeScriptHash(native), tokenName };
    save();
  }

  if (stage === "campaign") {
    if (state.campaign && !fresh) return console.log("campaign: already created", state.campaign.policyId);
    if (!state.token) throw new Error("Run the token stage first");
    // Held in memory until the new campaign is confirmed: a dry run or a failure leaves the state file as it was.
    if (state.campaign) {
      (state.retired ??= []).push({ campaign: state.campaign, refscript: state.refscript });
      delete state.campaign;
      delete state.refscript;
    }
    const { contract, settings } = await contractFor();
    let beneficiaries = [authority, randomBytes(28).toString("hex"), randomBytes(28).toString("hex")];
    let totals = DEMO.totals;
    if (leafFlags.length > 0) {
      const parsed = leafFlags.map((f) => {
        const [who, amount, ...extra] = f.slice("--leaf=".length).split(":");
        if (extra.length > 0 || who === undefined || amount === undefined || !/^[1-9][0-9]*$/.test(amount)) {
          throw new Error(`bad ${f}: expected --leaf=<key hash|self|random>:<amount>`);
        }
        const hash = who === "self" ? authority : who === "random" ? randomBytes(28).toString("hex") : who;
        if (!HASH.test(hash)) throw new Error(`bad ${f}: the beneficiary is not a 56-digit hex key hash`);
        return { hash, total: BigInt(amount) };
      });
      if (parsed.length < 2) throw new Error("a campaign needs at least two leaves");
      if (new Set(parsed.map((l) => l.hash)).size !== parsed.length) throw new Error("a beneficiary is listed twice");
      beneficiaries = parsed.map((l) => l.hash);
      totals = parsed.map((l) => l.total);
    }
    const claimDeadlineMs = Date.now() + DEMO.daysOpen * 86_400_000;
    const tree = await CampaignTree.build(demoLeaves(beneficiaries, totals));
    const { tx, ref } = await contract.create({
      tokenName: "vested-drop-demo",
      seed: await largestUtxo(),
      datum: demoDatum(totals, claimDeadlineMs, tree.root),
      settings,
      window: { fromSlot: nowSlot() - NODE_LAG_SLOTS, untilSlot: nowSlot() + 120 },
    });
    const txHash = await send("campaign", tx as unknown as Built);
    if (!txHash) return;
    const scripts = contract.getScripts(ref);
    state.campaign = {
      txHash,
      ref,
      policyId: scripts.policyId,
      address: scripts.address,
      claimDeadlineMs,
      beneficiaries,
      totals: totals.map(String),
      claimed: [],
    };
    save();
    console.log(`campaign policy id: ${scripts.policyId}\ncampaign address:   ${scripts.address}`);
  }

  if (stage === "refscript") {
    if (!state.campaign) throw new Error("Run the campaign stage first");
    if (state.refscript) return console.log("refscript: already published", state.refscript.txHash);
    const { contract } = await contractFor();
    const txHash = await send("refscript", (await contract.deployScript(state.campaign.ref)) as unknown as Built);
    if (!txHash) return;
    const out = (await provider.fetchUTxOs(txHash)).find((u) => u.output.scriptRef !== undefined)!;
    state.refscript = { txHash, outputIndex: out.input.outputIndex };
    save();
  }

  if (stage === "relayer-file") {
    const c = state.campaign;
    if (!c || !state.token || !state.settings) throw new Error("Run the campaign stage first");
    const scripts = getSettingsScripts({ ...setup, seed: state.settings.seed });
    const file = relayerCampaignFile({
      ref: c.ref,
      deps: {
        vestingScriptHash: deserializeAddress(vestingScriptAddress(env.networkId)).scriptHash,
        settingsPolicy: scripts.policyId,
        settingsTokenName: scripts.tokenName,
        ...CEILINGS,
      },
      scriptRef: state.refscript,
      leaves: demoLeaves(c.beneficiaries, totalsOf(c)),
    });
    const dir = resolve(here, "..", "..", "relayer", "campaigns");
    mkdirSync(dir, { recursive: true });
    const path = resolve(dir, `${c.policyId}.json`);
    writeFileSync(path, JSON.stringify(file, null, 2) + "\n");
    console.log(`relayer-file: wrote ${path}`);
  }

  if (stage === "claim") {
    const c = state.campaign;
    if (!c || !state.token) throw new Error("Run the campaign stage first");
    const { contract, settings } = await contractFor();
    const totals = totalsOf(c);
    const leaves = demoLeaves(c.beneficiaries, totals);
    const utxo = (await provider.fetchAddressUTxOs(c.address)).find((u) =>
      u.output.amount.some((a) => a.unit === c.policyId + c.ref.tokenName),
    );
    if (!utxo) throw new Error("The campaign UTxO was not found");
    // The chain, not deployment/<network>.json, says what is claimed: claims also come from the frontend.
    const datum = decodeCampaignDatum(utxo.output.plutusData ?? "");
    const claimedKeys = new Set((await claimedAtRoot(leaves, datum.root)).map((b) => b.hash));
    c.claimed = leaves.flatMap((l, i) => (claimedKeys.has(l.beneficiary.hash) ? [i] : []));
    if (!dry) save();
    const tree = await CampaignTree.build(leaves);
    await tree.markClaimed(leaves.filter((_, i) => c.claimed.includes(i)).map((l) => l.beneficiary));
    const pending = leaves.map((_, i) => i).filter((i) => !c.claimed.includes(i)).slice(0, datum.maxClaimsPerTx);
    if (pending.length === 0) return console.log("claim: every leaf is already claimed");
    const plan = await tree.planClaims(pending.map((i) => leaves[i]!.beneficiary));
    const scriptUtxo = state.refscript
      ? (await provider.fetchUTxOs(state.refscript.txHash)).find(
          (u) => u.input.outputIndex === state.refscript!.outputIndex,
        )
      : undefined;
    const tx = await contract.claim({
      ref: c.ref,
      utxo,
      datum,
      items: plan.items,
      nextRoot: plan.nextRoot,
      settings,
      window: { fromSlot: nowSlot() - NODE_LAG_SLOTS, untilSlot: nowSlot() + 120 },
      scriptUtxo,
    });
    const txHash = await send(`claim x${pending.length}`, tx as unknown as Built);
    if (!txHash) return;
    c.claimed.push(...pending);
    save();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  const cause = e instanceof Error ? (e.cause as { message?: unknown; response?: { data?: unknown } } | string | undefined) : undefined;
  if (typeof cause === "string") console.error(`cause: ${cause}`);
  else if (cause) {
    if (typeof cause.message === "string") console.error(`cause: ${cause.message}`);
    if (cause.response?.data !== undefined) console.error(`response: ${JSON.stringify(cause.response.data)}`);
  }
  process.exit(1);
});
