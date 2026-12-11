import { DEFAULT_KEY_HEADER, type RemoteProvider } from "cardano-vested-drops-off-chain/node";

import { ApiError } from "./errors.js";

// The browser reads the chain through here so the provider's key never reaches
// it. Only the routes of spec/api.md §4 pass, each segment checked, and the
// query is rebuilt from the few parameters Mesh sends, never forwarded as given.

const ADDRESS = /^addr_test1[0-9a-z]{20,120}$/;
const STAKE = /^stake_test1[0-9a-z]{20,100}$/;
const HASH = /^[0-9a-f]{64}$/;
const UNIT = /^[0-9a-f]{56,120}$/;
const EPOCH = /^[0-9]{1,6}$/;

const ROUTES: (string | RegExp)[][] = [
  ["addresses", ADDRESS, "utxos"],
  ["txs", HASH],
  ["txs", HASH, "utxos"],
  ["epochs", "latest", "parameters"],
  ["epochs", EPOCH, "parameters"],
  ["blocks", "latest"],
  ["blocks", HASH],
  ["assets", UNIT],
  ["assets", UNIT, "addresses"],
  ["accounts", STAKE],
];

// In the order they are written to the query.
const PARAMETERS: [name: string, valid: RegExp][] = [
  ["count", /^([1-9][0-9]?|100)$/],
  ["order", /^(asc|desc)$/],
  ["page", /^[1-9][0-9]{0,4}$/],
];

const matches = (route: (string | RegExp)[], segments: string[]) =>
  route.length === segments.length &&
  route.every((part, i) => (typeof part === "string" ? part === segments[i] : part.test(segments[i]!)));

/** The path and query to ask the provider for, or an `ApiError` if the browser may not read this. */
export function chainRoute(path: string, query: URLSearchParams): string {
  const segments = path.split("/");
  if (!ROUTES.some((route) => matches(route, segments))) throw new ApiError("ROUTE_NOT_ALLOWED");
  const known = new Set(PARAMETERS.map(([name]) => name));
  for (const name of new Set(query.keys())) {
    if (!known.has(name) || query.getAll(name).length > 1) throw new ApiError("BAD_REQUEST");
  }
  const pairs = PARAMETERS.flatMap(([name, valid]) => {
    const value = query.get(name);
    if (value === null) return [];
    if (!valid.test(value)) throw new ApiError("BAD_REQUEST");
    return [`${name}=${value}`];
  });
  return pairs.length === 0 ? path : `${path}?${pairs.join("&")}`;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export class ChainProxy {
  private readonly base: string;
  private readonly apiKey: string;
  private readonly keyHeader: string;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  /**
   * The key is sent only over HTTPS, or to this machine: a plain connection
   * anywhere else would put it on the wire in the clear.
   */
  constructor(
    upstream: { url: string; apiKey?: string; keyHeader?: string },
    options: { timeoutMs?: number; maxBytes?: number } = {},
  ) {
    const url = new URL(upstream.url);
    const here = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !here) throw new Error("The provider URL must use HTTPS");
    if (upstream.apiKey === undefined || upstream.apiKey === "") throw new Error("The proxy needs the provider key");
    // The path stays: Blockfrost serves under /api/v0.
    this.base = url.origin + url.pathname.replace(/\/+$/, "");
    this.apiKey = upstream.apiKey;
    this.keyHeader = upstream.keyHeader ?? DEFAULT_KEY_HEADER;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  }

  /**
   * Only a 200 or a 404 with a JSON body comes back, unchanged (Mesh reads the
   * 404 of an address with nothing in it). Anything else from the provider, or
   * a failure to reach it, is one generic upstream error: nothing of the cause
   * (URL, headers, body) leaves.
   */
  async get(path: string, query: URLSearchParams): Promise<{ status: 200 | 404; body: string }> {
    const target = chainRoute(path, query);
    try {
      const response = await fetch(`${this.base}/${target}`, {
        method: "GET",
        redirect: "manual",
        headers: { [this.keyHeader]: this.apiKey, accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const usable =
        (response.status === 200 || response.status === 404) &&
        (response.headers.get("content-type") ?? "").includes("application/json");
      if (!usable) {
        await response.body?.cancel();
        throw new Error("unusable answer");
      }
      const body = await readCapped(response, this.maxBytes);
      JSON.parse(body);
      return { status: response.status as 200 | 404, body };
    } catch {
      throw new ApiError("UPSTREAM_UNAVAILABLE");
    }
  }
}

/**
 * The browser reads the chain through the proxy only where the provider speaks
 * Blockfrost's API, which is the shape of the routes it forwards. With Koios the
 * relayer still reads the chain for itself, and `/v1/chain` does not exist.
 */
export function chainProxyFor(provider: RemoteProvider): ChainProxy | undefined {
  return provider.kind === "blockfrost" ? new ChainProxy(provider) : undefined;
}
