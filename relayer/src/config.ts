import { remoteProvider, type RemoteProvider } from "cardano-vested-drops-off-chain/node";

export type Config = {
  port: number;
  host: string;
  /** The one origin whose browsers may read the API, or null for none. */
  allowedOrigin: string | null;
  campaignsDir: string;
  /** Where the campaigns registered through the API are kept. */
  uploadsDir: string;
  /** Most campaigns kept in `uploadsDir`; beyond it a registration is refused. */
  maxUploads: number;
  registerPerMinute: number;
  rateLimitPerMinute: number;
  trustedProxy: boolean;
  provider: RemoteProvider;
};

/** A setting is wrong. The message names the variable, never its value. */
export class ConfigError extends Error {
  constructor(name: string, why: string) {
    super(`${name}: ${why}`);
    this.name = "ConfigError";
  }
}

type Env = Record<string, string | undefined>;

/** A blank value counts as not set, like the `.env` seam of the project. */
const read = (env: Env, name: string): string | undefined => (env[name] === "" ? undefined : env[name]);

function integer(env: Env, name: string, fallback: number, min: number, max: number): number {
  const value = read(env, name);
  if (value === undefined) return fallback;
  const n = /^[0-9]+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new ConfigError(name, `expected an integer from ${min} to ${max}`);
  return n;
}

function origin(env: Env): string | null {
  const value = read(env, "ALLOWED_ORIGIN");
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    if ((url.protocol === "http:" || url.protocol === "https:") && url.origin === value) return value;
  } catch {
    // falls through to the error below
  }
  throw new ConfigError("ALLOWED_ORIGIN", "expected an origin such as http://localhost:5173, with no path");
}

function host(env: Env): string {
  const value = read(env, "HOST") ?? "127.0.0.1";
  if (/\s/.test(value)) throw new ConfigError("HOST", "expected an address or a name");
  return value;
}

function trustedProxy(env: Env): boolean {
  const value = read(env, "TRUSTED_PROXY");
  if (value !== undefined && value !== "0" && value !== "1") throw new ConfigError("TRUSTED_PROXY", "expected 0 or 1");
  return value === "1";
}

// Its key is not enumerable, so logging or serializing the config never prints it.
function provider(env: Env): Config["provider"] {
  const remote = remoteProvider(env, "preprod");
  if (!remote.ok) throw new ConfigError(remote.variable, remote.why);
  return remote.provider;
}

/** Read and check every setting at once, so a bad one stops the start instead of failing a request later. */
export function loadConfig(env: Env): Config {
  const network = read(env, "CARDANO_NETWORK");
  if (network !== undefined && network !== "preprod") throw new ConfigError("CARDANO_NETWORK", "this relayer runs on preprod only");
  const hostName = host(env);
  const behindProxy = trustedProxy(env);
  const chain = provider(env);
  return {
    port: integer(env, "PORT", 8787, 1, 65535),
    host: hostName,
    allowedOrigin: origin(env),
    campaignsDir: read(env, "CAMPAIGNS_DIR") ?? "campaigns",
    uploadsDir: read(env, "UPLOADS_DIR") ?? "uploads",
    maxUploads: integer(env, "MAX_UPLOADS", 200, 0, 100_000),
    registerPerMinute: integer(env, "REGISTER_PER_MINUTE", 6, 1, 1_000_000),
    rateLimitPerMinute: integer(env, "RATE_LIMIT_PER_MINUTE", 60, 1, 1_000_000),
    trustedProxy: behindProxy,
    provider: chain,
  };
}
