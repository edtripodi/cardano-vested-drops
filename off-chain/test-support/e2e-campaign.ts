// Sets up one campaign on the live devnet for the frontend's browser E2E and
// tells the caller what it made. It is a command, not a test: the frontend
// runs it, so the components meet through this output and the files it writes,
// not through imports.
//
//   INDEXER_URL=… E2E_BENEFICIARY_ADDRESS=addr_test1… E2E_CAMPAIGNS_DIR=… \
//     npx tsx test-support/e2e-campaign.ts
//
// The beneficiary gets the first leaf. The relayer's campaign file goes to
// E2E_CAMPAIGNS_DIR; the last line printed is `E2E_RESULT <json>`.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { deserializeAddress, UTxO } from "@meshsdk/core";

import { CampaignTree, type CampaignDatum, type Leaf } from "../src/campaign-data.js";
import { relayerCampaignFile } from "../src/relayer-file.js";
import { type Built, keyCredential, largestUtxo, poll, send, setupDevnet } from "./devnet.js";

const beneficiaryAddress = process.env.E2E_BENEFICIARY_ADDRESS ?? "";
const outDir = process.env.E2E_CAMPAIGNS_DIR ?? "";
if (!beneficiaryAddress || !outDir) throw new Error("E2E_BENEFICIARY_ADDRESS and E2E_CAMPAIGNS_DIR are required");

const devnet = await setupDevnet({ claimFee: 500_000n }); // the claim fee of the preprod demo
const { provider, address, authorityHash, policyId, tokenName, settings, contract, deps, network, nowSlot } = devnet;

const beneficiary = deserializeAddress(beneficiaryAddress).pubKeyHash;
const leaves: Leaf[] = [
  { beneficiary: keyCredential(beneficiary), bundle: [{ policy: policyId, name: tokenName, total: 1200n }] },
  { beneficiary: keyCredential(randomBytes(28).toString("hex")), bundle: [{ policy: policyId, name: tokenName, total: 800n }] },
];
const tree = await CampaignTree.build(leaves);
const datum: CampaignDatum = {
  root: tree.root,
  authority: keyCredential(authorityHash),
  durationMs: 60_000,
  graceMs: 60_000,
  claimDeadlineMs: Date.now() + 3_600_000,
  maxRangeWidthMs: 600_000,
  reserve: 2_000_000n,
  allocated: [{ policy: policyId, name: tokenName, total: 2000n }],
  leaves: leaves.length,
  maxClaimsPerTx: 12,
};

const created = await contract.create({
  tokenName: "e2e-drop",
  seed: await largestUtxo(provider, address),
  datum,
  settings,
  window: { fromSlot: nowSlot() - 20, untilSlot: nowSlot() + 60 },
});
await send(provider, created.tx as unknown as Built);

const published = (await contract.deployScript(created.ref)) as unknown as Built;
const refHash = await send(provider, published);
const refOutput = (await poll(() => provider.fetchUTxOs(refHash), (u) => u.length > 0)).find(
  (u: UTxO) => u.output.scriptRef !== undefined,
)!;

const scripts = contract.getScripts(created.ref);
mkdirSync(outDir, { recursive: true });
writeFileSync(
  resolve(outDir, `${scripts.policyId}.json`),
  JSON.stringify(
    relayerCampaignFile({
      ref: created.ref,
      deps,
      leaves,
      scriptRef: { txHash: refHash, outputIndex: refOutput.input.outputIndex },
    }),
    null,
    2,
  ) + "\n",
);

console.log(`E2E_RESULT ${JSON.stringify({ policyId: scripts.policyId, tokenPolicy: policyId, tokenName, network })}`);
