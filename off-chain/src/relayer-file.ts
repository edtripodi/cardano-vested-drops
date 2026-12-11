import type { CampaignDeps, CampaignRef } from "./campaign.js";
import type { Leaf } from "./campaign-data.js";

/**
 * The file a sponsor gives the relayer for one campaign (`<policy id>.json`):
 * what the relayer cannot read from the chain, the leaves. Amounts are decimal
 * strings and credentials `key:<hash>`, as in the API.
 */
export function relayerCampaignFile(args: {
  ref: CampaignRef;
  deps: CampaignDeps;
  leaves: Leaf[];
  scriptRef?: { txHash: string; outputIndex: number };
}) {
  return {
    ref: args.ref,
    deps: {
      vestingScriptHash: args.deps.vestingScriptHash,
      settingsPolicy: args.deps.settingsPolicy,
      settingsTokenName: args.deps.settingsTokenName,
      maxCreationFee: String(args.deps.maxCreationFee),
      maxClaimFee: String(args.deps.maxClaimFee),
    },
    ...(args.scriptRef ? { scriptRef: args.scriptRef } : {}),
    leaves: args.leaves.map((leaf) => ({
      beneficiary: `${leaf.beneficiary.kind}:${leaf.beneficiary.hash}`,
      bundle: leaf.bundle.map((a) => ({ policy: a.policy, name: a.name, total: String(a.total) })),
    })),
  };
}
