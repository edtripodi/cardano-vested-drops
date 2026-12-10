import { pubKeyAddress, scriptAddress, serializeAddressObj } from "@meshsdk/core";
import type { Credential } from "cardano-vested-drops-off-chain";

/** `key:<hex>` or `script:<hex>`, the form the API and the registry use. */
export const credentialId = (c: Credential): string => `${c.kind}:${c.hash}`;

/** The enterprise address of a credential on preprod (and devnet: both use network id 0). */
export const credentialAddress = (c: Credential): string =>
  serializeAddressObj(c.kind === "key" ? pubKeyAddress(c.hash) : scriptAddress(c.hash), 0);
