import { CampaignContract, type CampaignDeps, type CampaignRef } from "cardano-vested-drops-off-chain";

// `getScripts` is pure, but it is a method of the contract, which wants a
// provider and a wallet. The relayer has neither, so it passes ones that fail
// loudly if anything ever calls them.
const unused = new Proxy(
  {},
  {
    get: () => async () => {
      throw new Error("The relayer has no wallet or provider for this");
    },
  },
) as never;

/** The parameterised campaign script, its policy ID and address. */
export function campaignScripts(ref: CampaignRef, deps: CampaignDeps) {
  return new CampaignContract({
    provider: unused,
    network: "preprod",
    networkId: 0,
    wallet: unused,
    deps,
  }).getScripts(ref);
}
