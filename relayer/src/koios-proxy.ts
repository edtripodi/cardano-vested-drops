import { ApiError } from "./errors.js";
import { ADDRESS, DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS, EPOCH, HASH, readCapped } from "./proxy.js";

// Koios is read with POST as well as GET, so the browser's way in is narrower
// than the Blockfrost one: four routes, each with the one request shape Mesh's
// provider sends for what the claim and the sponsor flows read. Every request
// is rebuilt from the values that passed, never forwarded as it came.

export type KoiosRequest = { method: "GET" | "POST"; target: string; body?: string };

const TX_FLAGS = ["_assets", "_scripts", "_bytecode"] as const;

const isText = (value: unknown, valid: RegExp): value is string => typeof value === "string" && valid.test(value);

function bodyOf(text: string | undefined): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text ?? "");
  } catch {
    throw new ApiError("BAD_REQUEST");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new ApiError("BAD_REQUEST");
  return parsed as Record<string, unknown>;
}

function onlyOne(list: unknown, valid: RegExp): string {
  if (!Array.isArray(list) || list.length !== 1 || !isText(list[0], valid)) throw new ApiError("BAD_REQUEST");
  return list[0];
}

type Shape = (query: URLSearchParams, body: string | undefined) => { target: string; body?: string };

const noQuery = (query: URLSearchParams) => {
  if (query.size > 0) throw new ApiError("BAD_REQUEST");
};

const hasOnly = (fields: Record<string, unknown>, known: readonly string[]) => Object.keys(fields).every((key) => known.includes(key));

const tip: Shape = (query) => {
  noQuery(query);
  return { target: "tip" };
};

const epochParams: Shape = (query) => {
  const epoch = query.get("_epoch_no");
  if (query.size !== 1 || !isText(epoch, EPOCH)) throw new ApiError("BAD_REQUEST");
  return { target: `epoch_params?_epoch_no=${epoch}` };
};

const addressInfo: Shape = (query, text) => {
  noQuery(query);
  const fields = bodyOf(text);
  if (!hasOnly(fields, ["_addresses"])) throw new ApiError("BAD_REQUEST");
  return { target: "address_info", body: JSON.stringify({ _addresses: [onlyOne(fields._addresses, ADDRESS)] }) };
};

const txInfo: Shape = (query, text) => {
  noQuery(query);
  const fields = bodyOf(text);
  if (!hasOnly(fields, ["_tx_hashes", ...TX_FLAGS])) throw new ApiError("BAD_REQUEST");
  const rebuilt: Record<string, unknown> = { _tx_hashes: [onlyOne(fields._tx_hashes, HASH)] };
  for (const flag of TX_FLAGS.filter((name) => name in fields)) {
    if (typeof fields[flag] !== "boolean") throw new ApiError("BAD_REQUEST");
    rebuilt[flag] = fields[flag];
  }
  return { target: "tx_info", body: JSON.stringify(rebuilt) };
};

const ROUTES = {
  GET: new Map<string, Shape>([["tip", tip], ["epoch_params", epochParams]]),
  POST: new Map<string, Shape>([["address_info", addressInfo], ["tx_info", txInfo]]),
};

/** The request to send Koios, or an `ApiError` if the browser may not make this one. */
export function koiosRequest(method: "GET" | "POST", path: string, query: URLSearchParams, body?: string): KoiosRequest {
  const shape = ROUTES[method].get(path);
  if (shape === undefined) throw new ApiError("ROUTE_NOT_ALLOWED");
  return { method, ...shape(query, body) };
}

export class KoiosProxy {
  private readonly base: string;
  private readonly token: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  /** A token is sent only over HTTPS, or to this machine; the public API needs none. */
  constructor(upstream: { url: string; apiKey?: string }, options: { timeoutMs?: number; maxBytes?: number } = {}) {
    const url = new URL(upstream.url);
    const here = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !here) throw new Error("The provider URL must use HTTPS");
    this.base = url.origin + url.pathname.replace(/\/+$/, "");
    this.token = upstream.apiKey === "" ? undefined : upstream.apiKey;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  }

  async get(path: string, query: URLSearchParams): Promise<{ status: 200; body: string }> {
    return this.send(koiosRequest("GET", path, query));
  }

  async post(path: string, query: URLSearchParams, body: string): Promise<{ status: 200; body: string }> {
    return this.send(koiosRequest("POST", path, query, body));
  }

  /** Only a 200 with a JSON body comes back, unchanged; anything else is one generic upstream error. */
  private async send({ method, target, body }: KoiosRequest): Promise<{ status: 200; body: string }> {
    try {
      const response = await fetch(`${this.base}/${target}`, {
        method,
        redirect: "manual",
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(this.token === undefined ? {} : { authorization: `Bearer ${this.token}` }),
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status !== 200 || !(response.headers.get("content-type") ?? "").includes("application/json")) {
        await response.body?.cancel();
        throw new Error("unusable answer");
      }
      const text = await readCapped(response, this.maxBytes);
      JSON.parse(text);
      return { status: 200, body: text };
    } catch {
      throw new ApiError("UPSTREAM_UNAVAILABLE");
    }
  }
}
