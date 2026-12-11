import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { ApiError } from "./errors.js";
import { ChainProxy, chainProxyFor, chainRoute } from "./proxy.js";

const ADDRESS = "addr_test1wpc9h00pfzcmsde7q9zulpexqs9v4tmn4ch30htt5lz49ys2r0342";
const STAKE = "stake_test1uqehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gssrtvn";
const HASH = "47245bc9a3f2a2c0d4f888a4ccd53b9e79ae4de5ce9f4f138d1000ad2bd48702";
const UNIT = "17f574c2fdf390f2bfd1b0cec0b5d42419684ed6ad81db864eae338f5644524f50";
const KEY = "dmtr-test-key-0123456789";

const code = (work: () => unknown): string => {
  try {
    work();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return (e as ApiError).code;
  }
  throw new Error("expected an ApiError");
};
const route = (path: string, query = "") => chainRoute(path, new URLSearchParams(query));

describe("chainRoute: the routes the browser may read", () => {
  it.each([
    [`addresses/${ADDRESS}/utxos`, ""],
    [`txs/${HASH}`, ""],
    [`txs/${HASH}/utxos`, ""],
    ["epochs/latest/parameters", ""],
    ["epochs/412/parameters", ""],
    ["blocks/latest", ""],
    [`blocks/${HASH}`, ""],
    [`assets/${UNIT}`, ""],
    [`assets/${UNIT}/addresses`, ""],
    [`accounts/${STAKE}`, ""],
  ])("lets %s through", (path) => {
    expect(route(path)).toBe(path);
  });

  it.each([
    ["an unknown route", "scripts/abc"],
    ["a route of the provider that is not in the list", `addresses/${ADDRESS}/transactions`],
    ["redeemers of a transaction", `txs/${HASH}/redeemers`],
    ["an extra segment", `blocks/latest/txs`],
    ["a missing segment", `addresses/${ADDRESS}`],
    ["a trailing slash", "blocks/latest/"],
    ["an empty segment", `txs//${HASH}`],
    ["nothing", ""],
    ["a leading slash", "/blocks/latest"],
    ["a mainnet address", `addresses/addr1${ADDRESS.slice(10)}/utxos`],
    ["a stake address of mainnet", `accounts/stake1${STAKE.slice(12)}`],
    ["upper-case hex", `txs/${HASH.toUpperCase()}`],
    ["a short transaction hash", `txs/${HASH.slice(2)}`],
    ["a unit that is not hex", "assets/policy.name"],
    ["an epoch that is not a number", "epochs/abc/parameters"],
    ["the epoch route without parameters", "epochs/latest"],
    ["a dot-dot segment", "blocks/../txs/latest"],
    ["an encoded dot-dot", "blocks/%2e%2e/latest"],
    ["an encoded slash", "blocks%2flatest"],
    ["a percent sign anywhere", `txs/${HASH}%00`],
    ["a backslash", "blocks\\latest"],
    ["a query smuggled into the path", `txs/${HASH}?x=1`],
    ["a fragment", "blocks/latest#x"],
  ])("refuses %s", (_what, path) => {
    expect(code(() => route(path))).toBe("ROUTE_NOT_ALLOWED");
  });
});

describe("chainRoute: the query", () => {
  const utxos = `addresses/${ADDRESS}/utxos`;

  it("rebuilds the query from the parameters it knows, in a fixed order", () => {
    expect(route(utxos, "order=desc&page=2&count=100")).toBe(`${utxos}?count=100&order=desc&page=2`);
    expect(route(utxos, "page=1")).toBe(`${utxos}?page=1`);
  });

  it.each([
    ["a parameter it does not know", "page=1&x=1"],
    ["a parameter written twice", "page=1&page=2"],
    ["a page of zero", "page=0"],
    ["a page that is not a number", "page=a"],
    ["a page with a sign", "page=-1"],
    ["a page too large", "page=1000000"],
    ["a count over 100", "count=101"],
    ["a count of zero", "count=0"],
    ["an order it does not know", "order=up"],
    ["an empty value", "page="],
  ])("refuses %s", (_what, query) => {
    expect(code(() => route(utxos, query))).toBe("BAD_REQUEST");
  });
});

describe("ChainProxy", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((done) => { s.close(done); s.closeAllConnections(); })));
  });

  const upstream = async (handler: (req: IncomingMessage, res: ServerResponse) => void) => {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const json = (status: number, body: string, type = "application/json") => (_: IncomingMessage, res: ServerResponse) => {
    res.writeHead(status, { "content-type": type });
    res.end(body);
  };
  const failure = async (work: Promise<unknown>) => {
    const error = await work.then(() => null, (e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("UPSTREAM_UNAVAILABLE");
    expect(JSON.stringify(error.body())).not.toMatch(/127\.0\.0\.1|http|dmtr|key/i);
    expect(error.cause).toBeUndefined();
    return error as ApiError;
  };
  const q = new URLSearchParams();

  it("asks the provider with a GET, the path and query it rebuilt, and the key in a header", async () => {
    let seen: { method?: string; url?: string; headers?: IncomingMessage["headers"] } = {};
    const url = await upstream((req, res) => {
      seen = { method: req.method, url: req.url, headers: req.headers };
      json(200, "[]")(req, res);
    });
    await new ChainProxy({ url, apiKey: KEY }).get(`addresses/${ADDRESS}/utxos`, new URLSearchParams("page=2&count=50"));
    expect(seen.method).toBe("GET");
    expect(seen.url).toBe(`/addresses/${ADDRESS}/utxos?count=50&page=2`);
    expect(seen.headers?.["dmtr-api-key"]).toBe(KEY);
    expect(seen.headers?.accept).toBe("application/json");
    expect(seen.headers?.cookie).toBeUndefined();
    expect(seen.headers?.authorization).toBeUndefined();
  });

  it("sends the key in the header its provider names and keeps the path of the provider URL", async () => {
    let seen: { url?: string; headers?: IncomingMessage["headers"] } = {};
    const url = await upstream((req, res) => {
      seen = { url: req.url, headers: req.headers };
      json(200, "{}")(req, res);
    });
    await new ChainProxy({ url: `${url}/api/v0`, apiKey: KEY, keyHeader: "project_id" }).get("blocks/latest", q);
    expect(seen.url).toBe("/api/v0/blocks/latest");
    expect(seen.headers?.project_id).toBe(KEY);
    expect(seen.headers?.["dmtr-api-key"]).toBeUndefined();
  });

  it("serves the browser only through a provider that speaks Blockfrost's API", () => {
    const blockfrost = { kind: "blockfrost" as const, url: "https://provider.example", apiKey: KEY, keyHeader: "project_id" };
    expect(chainProxyFor(blockfrost)).toBeInstanceOf(ChainProxy);
    expect(chainProxyFor({ kind: "koios", url: "https://preprod.koios.rest/api/v1" })).toBeUndefined();
  });

  it("returns the body of a 200 exactly as the provider sent it", async () => {
    const body = '{ "slot":  141247937,\n "hash": "ab" }';
    const url = await upstream(json(200, body));
    expect(await new ChainProxy({ url, apiKey: KEY }).get("blocks/latest", q)).toEqual({ status: 200, body });
  });

  it("returns a 404 with its body: Mesh reads it as an address with nothing in it", async () => {
    const body = '{"status_code":404,"error":"Not Found","message":"The requested component has not been found."}';
    const url = await upstream(json(404, body));
    expect(await new ChainProxy({ url, apiKey: KEY }).get(`addresses/${ADDRESS}/utxos`, q)).toEqual({ status: 404, body });
  });

  it.each([
    ["a server error", () => json(500, '{"error":"boom http://secret-host/KEY"}')],
    ["a rate limit of the provider", () => json(429, '{"error":"slow down"}')],
    ["a forbidden answer", () => json(403, '{"error":"bad key"}')],
    ["a JSON body that is not declared as JSON", () => json(200, "{}", "text/html")],
    ["a body that is not JSON", () => json(200, "not json at all")],
    ["an empty body", () => json(200, "")],
  ])("answers UPSTREAM_UNAVAILABLE when the provider gives %s", async (_what, handler) => {
    const url = await upstream(handler());
    await failure(new ChainProxy({ url, apiKey: KEY }).get("blocks/latest", q));
  });

  it("does not follow a redirect, so the key never goes where it was not sent", async () => {
    let reached = 0;
    const other = await upstream((_req, res) => {
      reached++;
      res.end("{}");
    });
    const url = await upstream((_req, res) => {
      res.writeHead(302, { location: `${other}/blocks/latest` });
      res.end();
    });
    await failure(new ChainProxy({ url, apiKey: KEY }).get("blocks/latest", q));
    expect(reached).toBe(0);
  });

  it("gives up on a body bigger than the limit", async () => {
    const url = await upstream(json(200, JSON.stringify({ data: "x".repeat(5_000) })));
    await failure(new ChainProxy({ url, apiKey: KEY }, { maxBytes: 1_000 }).get("blocks/latest", q));
    expect((await new ChainProxy({ url, apiKey: KEY }, { maxBytes: 10_000 }).get("blocks/latest", q)).status).toBe(200);
  });

  it("gives up on a provider that does not answer", async () => {
    const url = await upstream(() => undefined);
    await failure(new ChainProxy({ url, apiKey: KEY }, { timeoutMs: 100 }).get("blocks/latest", q));
  });

  it("gives up on a provider that is not there", async () => {
    await failure(new ChainProxy({ url: "http://127.0.0.1:1", apiKey: KEY }).get("blocks/latest", q));
  });

  it("refuses a route outside the list without calling the provider", async () => {
    let called = 0;
    const url = await upstream((req, res) => {
      called++;
      json(200, "{}")(req, res);
    });
    await expect(new ChainProxy({ url, apiKey: KEY }).get("scripts/abc", q)).rejects.toMatchObject({ code: "ROUTE_NOT_ALLOWED" });
    expect(called).toBe(0);
  });

  it("will not send its key over a connection that is not HTTPS, except to this machine", () => {
    expect(() => new ChainProxy({ url: "http://provider.example", apiKey: KEY })).toThrow(/HTTPS/);
    expect(() => new ChainProxy({ url: "ftp://provider.example", apiKey: KEY })).toThrow(/HTTPS/);
    expect(() => new ChainProxy({ url: "not a url", apiKey: KEY })).toThrow();
    expect(() => new ChainProxy({ url: "https://provider.example", apiKey: KEY })).not.toThrow();
    expect(() => new ChainProxy({ url: "http://127.0.0.1:8080", apiKey: KEY })).not.toThrow();
  });

  it("needs a key, and never prints it", () => {
    expect(() => new ChainProxy({ url: "https://provider.example" })).toThrow(/key/);
    try {
      new ChainProxy({ url: "http://provider.example", apiKey: KEY });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(KEY);
    }
  });
});
