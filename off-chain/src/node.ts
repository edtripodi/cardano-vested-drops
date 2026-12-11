import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  customNetwork,
  MeshWallet,
  NetworkInput,
  YaciProvider,
} from "@meshsdk/core";


// Node-only helpers: reading configuration from the environment and wiring up a
// provider + wallet. Importing this in a browser bundle would pull in `node:fs`
// (via dotenv); frontends import the package root ("." → ./contract), which
// already carries the bundled blueprint, and build their own BrowserWallet.

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

// The remote providers, all speaking Blockfrost's API. The key is NOT part of
// the URL: it goes in the request header the provider names (see
// protectProviderKey), so the URL is safe to log. This table is the one place
// that knows them; the relayer reads it through `remoteProvider`.
const PROVIDERS = {
  demeter: {
    url: (network: Network) => `https://cardano-${network}.blockfrost-m1.dmtr.host`,
    keyHeader: "dmtr-api-key",
    keyVar: "DEMETER_API_KEY",
  },
  blockfrost: {
    url: (network: Network) => `https://cardano-${network}.blockfrost.io/api/v0`,
    keyHeader: "project_id",
    keyVar: "BLOCKFROST_PROJECT_ID",
  },
} as const;
export type ProviderName = keyof typeof PROVIDERS;
const DEFAULT_PROVIDER: ProviderName = "demeter";
/** The header of a provider config that names none: the default provider's. */
export const DEFAULT_KEY_HEADER: string = PROVIDERS[DEFAULT_PROVIDER].keyHeader;

const KEY_PATTERN = /^[\x21-\x7e]+$/;

// How this project reaches the chain. The choice is driven entirely by the
// shared ../.env, which is the cardano-init interface contract's connection
// seam — this code never names the tool that wrote it:
//
//   • INDEXER_URL set → a local devnet is up (e.g. Yaci DevKit). Use a
//     YaciProvider against its Blockfrost-compatible API; no API key is
//     needed, and the devnet's faucet (YACI_ADMIN_URL) can fund wallets.
//   • INDEXER_URL absent → the remote provider PROVIDER names (demeter by
//     default, or blockfrost), which needs the key variable of that provider.
export type ChainProvider = BlockfrostProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  // `apiKey` is non-enumerable (see withHiddenKey), so logging or serializing a
  // config never prints it. `keyHeader` is the header it travels in; without it,
  // Demeter's.
  | { kind: "blockfrost"; url: string; keyHeader?: string; apiKey?: string };

export type Env = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult =
  | { ok: true; env: Env }
  | { ok: false; missing: string[] };

/**
 * Load configuration from the environment. Reads the given dotenv files (the
 * shared `../.env` for CARDANO_NETWORK + the infrastructure connection details,
 * and the gitignored `.env.local` for secrets) without overriding anything
 * already set in `process.env`.
 *
 * Connecting to a local devnet (INDEXER_URL set): requires MNEMONIC.
 * Connecting to a remote provider (INDEXER_URL absent): requires the key of the
 * provider PROVIDER names (demeter by default: DEMETER_API_KEY; blockfrost:
 * BLOCKFROST_PROJECT_ID) and MNEMONIC. CARDANO_NETWORK is optional (preview |
 * preprod | mainnet; default preview).
 */
export function loadEnv(
  envFiles = ["../.env", ".env.local", ".env"],
): EnvResult {
  for (const path of envFiles.filter(existsSync)) loadDotenv({ path, override: false });

  const network = (process.env.CARDANO_NETWORK ?? "preview") as Network;
  const mnemonic = (process.env.MNEMONIC ?? "").split(/\s+/).filter(Boolean);

  const known = network in NETWORK_IDS;
  const missing = known ? [] : ["CARDANO_NETWORK (one of preview|preprod|mainnet)"];
  const link = connection(known ? network : "preview");
  if ("missing" in link) missing.push(link.missing);
  // A signing wallet is needed in both modes.
  if (mnemonic.length === 0) missing.push("MNEMONIC");
  if (missing.length > 0 || "missing" in link) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider: link.provider,
      mnemonic,
    },
  };
}

// The connection seam: a local devnet (INDEXER_URL) wins over a remote provider.
function connection(network: Network): { provider: ProviderConfig } | { missing: string } {
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    return { provider: { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined } };
  }
  const remote = remoteProvider(process.env, network);
  return remote.ok ? { provider: remote.provider } : { missing: `${remote.variable} (${remote.why})` };
}

function withHiddenKey<T extends object>(config: T, apiKey: string): T {
  if (apiKey) Object.defineProperty(config, "apiKey", { value: apiKey, enumerable: false });
  return config;
}

type Vars = Record<string, string | undefined>;
export type RemoteProvider = Extract<ProviderConfig, { kind: "blockfrost" }>;

/**
 * The remote provider that `vars` choose: `PROVIDER` (demeter when blank) and the
 * key variable of that provider. Only the chosen provider's key is asked for. A
 * failure names the variable and says why, never its value.
 */
export function remoteProvider(
  vars: Vars,
  network: Network,
): { ok: true; provider: RemoteProvider } | { ok: false; variable: string; why: string } {
  const name = (vars.PROVIDER ?? "").trim() || DEFAULT_PROVIDER;
  if (!Object.hasOwn(PROVIDERS, name)) {
    return { ok: false, variable: "PROVIDER", why: `expected one of ${Object.keys(PROVIDERS).join(", ")}` };
  }
  const spec = PROVIDERS[name as ProviderName];
  const apiKey = (vars[spec.keyVar] ?? "").trim();
  if (!apiKey) return { ok: false, variable: spec.keyVar, why: "required: the key of the chosen provider" };
  if (!KEY_PATTERN.test(apiKey)) return { ok: false, variable: spec.keyVar, why: "has characters a key cannot have" };
  return {
    ok: true,
    provider: withHiddenKey({ kind: "blockfrost" as const, url: spec.url(network), keyHeader: spec.keyHeader }, apiKey),
  };
}

// The slice of axios that Mesh's BlockfrostProvider exposes only as a private
// field; Mesh offers no public way to send a header, so it is set here.
type HttpClient = {
  defaults: { headers: { common: Record<string, string> } };
  interceptors: { response: { use(ok: (r: unknown) => unknown, err: (e: unknown) => never): void } };
};

/**
 * Send the provider key as a header and keep it out of everything that could
 * be logged: axios errors carry the request config and the raw request, both
 * of which hold the header, so they are stripped before the error leaves.
 */
function protectProviderKey(provider: BlockfrostProvider, url: string, keyHeader: string, apiKey: string): void {
  if (!url.startsWith("https://")) throw new Error("Refusing to send an API key over a non-HTTPS URL.");
  if (!KEY_PATTERN.test(apiKey)) throw new Error("The provider key has invalid characters.");
  const http = (provider as unknown as { _axiosInstance?: HttpClient })._axiosInstance;
  if (!http) throw new Error("Unsupported @meshsdk/provider: cannot attach the API key header.");
  http.defaults.headers.common[keyHeader] = apiKey;
  const strip = (cfg?: { headers?: Record<string, unknown> & { delete?: (k: string) => unknown } }) => {
    const headers = cfg?.headers;
    if (!headers) return;
    headers.delete?.(keyHeader);
    delete headers[keyHeader];
  };
  http.interceptors.response.use(
    (response) => response,
    (error) => {
      const e = error as {
        config?: Parameters<typeof strip>[0];
        request?: unknown;
        response?: { config?: Parameters<typeof strip>[0]; request?: unknown };
      };
      strip(e?.config);
      strip(e?.response?.config);
      if (e) e.request = undefined;
      if (e?.response) e.response.request = undefined;
      throw error;
    },
  );
}

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    // Two-arg form wires up the faucet/topup admin API when available.
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  // A URL (not a project id) selects Mesh's custom-endpoint mode.
  const provider = new BlockfrostProvider(config.url);
  if (config.apiKey) {
    protectProviderKey(provider, config.url, config.keyHeader ?? DEFAULT_KEY_HEADER, config.apiKey);
  }
  return provider;
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  env: Env,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/**
 * On a local Yaci devnet, fund an address from the built-in faucet so a fresh
 * wallet has something to spend. No-op on Demeter (use a pre-funded wallet
 * there). Requires YACI_ADMIN_URL to have been published to ../.env by the
 * devnet's `just dev`.
 *
 * `ada` is the amount in **ADA** (Yaci's topup unit), not lovelace.
 */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
