import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { ApiError } from "./errors.js";
import { KoiosProxy, koiosRequest } from "./koios-proxy.js";

const ADDRESS = "addr_test1wpc9h00pfzcmsde7q9zulpexqs9v4tmn4ch30htt5lz49ys2r0342";
const HASH = "47245bc9a3f2a2c0d4f888a4ccd53b9e79ae4de5ce9f4f138d1000ad2bd48702";
const TOKEN = "koios-test-token-0123456789";

const code = (work: () => unknown): string => {
  try {
    work();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return (e as ApiError).code;
  }
  throw new Error("expected an ApiError");
};
const get = (path: string, query = "") => koiosRequest("GET", path, new URLSearchParams(query));
const post = (path: string, body: unknown, query = "") =>
  koiosRequest("POST", path, new URLSearchParams(query), typeof body === "string" ? body : JSON.stringify(body));

describe("koiosRequest: what the browser may read", () => {
  it("lets the tip through", () => {
    expect(get("tip")).toEqual({ method: "GET", target: "tip" });
  });

  it("lets the parameters of an epoch through, rebuilding the query", () => {
    expect(get("epoch_params", "_epoch_no=330")).toEqual({ method: "GET", target: "epoch_params?_epoch_no=330" });
  });

  it("lets the UTxOs of one preprod address through, rebuilding the body", () => {
    expect(post("address_info", { _addresses: [ADDRESS] })).toEqual({
      method: "POST",
      target: "address_info",
      body: JSON.stringify({ _addresses: [ADDRESS] }),
    });
  });

  it("lets a transaction through, with or without the outputs' details Mesh asks for", () => {
    expect(post("tx_info", { _tx_hashes: [HASH] }).body).toBe(JSON.stringify({ _tx_hashes: [HASH] }));
    expect(post("tx_info", { _tx_hashes: [HASH], _assets: true, _scripts: true, _bytecode: true }).body).toBe(
      JSON.stringify({ _tx_hashes: [HASH], _assets: true, _scripts: true, _bytecode: true }),
    );
  });

  it("writes the body in a fixed order whatever the order it came in", () => {
    expect(post("tx_info", `{"_bytecode":true,"_tx_hashes":["${HASH}"],"_assets":true}`).body).toBe(
      JSON.stringify({ _tx_hashes: [HASH], _assets: true, _bytecode: true }),
    );
  });
});

describe("koiosRequest: what it refuses", () => {
  it.each([
    ["a route of the provider that is not in the list", "GET", "ogmios"],
    ["submitting a transaction", "POST", "submittx"],
    ["the account route", "POST", "account_info"],
    ["the address transactions route", "POST", "address_txs"],
    ["an extra segment", "GET", "tip/x"],
    ["a trailing slash", "GET", "tip/"],
    ["a leading slash", "GET", "/tip"],
    ["a dot-dot segment", "GET", "epoch_params/../tip"],
    ["a percent sign", "GET", "tip%2f"],
    ["a query smuggled into the path", "GET", "tip?x=1"],
    ["nothing", "GET", ""],
  ])("refuses %s", (_what, method, path) => {
    expect(code(() => koiosRequest(method as "GET" | "POST", path, new URLSearchParams(), "{}"))).toBe("ROUTE_NOT_ALLOWED");
  });

  it("refuses the wrong method for a route", () => {
    expect(code(() => koiosRequest("POST", "tip", new URLSearchParams(), "{}"))).toBe("ROUTE_NOT_ALLOWED");
    expect(code(() => koiosRequest("GET", "address_info", new URLSearchParams()))).toBe("ROUTE_NOT_ALLOWED");
    expect(code(() => koiosRequest("GET", "tx_info", new URLSearchParams()))).toBe("ROUTE_NOT_ALLOWED");
  });

  it.each([
    ["a query on the tip", () => get("tip", "x=1")],
    ["no epoch", () => get("epoch_params")],
    ["an epoch that is not a number", () => get("epoch_params", "_epoch_no=abc")],
    ["a repeated epoch", () => get("epoch_params", "_epoch_no=1&_epoch_no=2")],
    ["another parameter next to the epoch", () => get("epoch_params", "_epoch_no=1&select=x")],
    ["a query on a POST", () => post("address_info", { _addresses: [ADDRESS] }, "x=1")],
    ["a body that is not JSON", () => post("address_info", "{nope")],
    ["a body that is an array", () => post("address_info", [ADDRESS])],
    ["a body that is null", () => post("address_info", "null")],
    ["a body that is a number", () => post("tx_info", "7")],
    ["a body that is a string", () => post("address_info", '"text"')],
    ["a body that is a boolean", () => post("tx_info", "true")],
    ["an unknown field", () => post("address_info", { _addresses: [ADDRESS], _extended: true })],
    ["no address", () => post("address_info", { _addresses: [] })],
    ["two addresses", () => post("address_info", { _addresses: [ADDRESS, ADDRESS] })],
    ["an address that is not a list", () => post("address_info", { _addresses: ADDRESS })],
    ["a mainnet address", () => post("address_info", { _addresses: ["addr1" + ADDRESS.slice(10)] })],
    ["an address with a stray character", () => post("address_info", { _addresses: [ADDRESS + "?x"] })],
    ["no transaction", () => post("tx_info", { _tx_hashes: [] })],
    ["two transactions", () => post("tx_info", { _tx_hashes: [HASH, HASH] })],
    ["a short hash", () => post("tx_info", { _tx_hashes: [HASH.slice(2)] })],
    ["an upper-case hash", () => post("tx_info", { _tx_hashes: [HASH.toUpperCase()] })],
    ["a flag that is not a boolean", () => post("tx_info", { _tx_hashes: [HASH], _assets: "yes" })],
    ["a flag the app does not use", () => post("tx_info", { _tx_hashes: [HASH], _metadata: true })],
    ["a transaction body next to the hashes", () => post("tx_info", { _tx_hashes: [HASH], _inputs: true })],
  ])("refuses %s", (_what, work) => {
    expect(code(work)).toBe("BAD_REQUEST");
  });
});

describe("KoiosProxy", () => {
  type Seen = { method?: string; url?: string; headers: IncomingMessage["headers"]; body: string };
  let upstream: Server | undefined;
  let seen: Seen[] = [];

  afterEach(async () => {
    await new Promise<void>((done) => {
      if (upstream === undefined) return done();
      upstream.close(() => done());
      upstream.closeAllConnections();
    });
    upstream = undefined;
    seen = [];
  });

  const serve = async (answer: (req: IncomingMessage, res: ServerResponse) => void) => {
    upstream = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
        answer(req, res);
      });
    });
    await new Promise<void>((ready) => upstream!.listen(0, "127.0.0.1", ready));
    return `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/api/v1`;
  };
  const json = (body: string, status = 200) => (_: IncomingMessage, res: ServerResponse) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
  };
  const failure = async (work: Promise<unknown>) => {
    const error = await work.then(
      () => null,
      (e) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    return (error as ApiError).code;
  };

  it("sends a GET under the provider's path, without any token when it has none", async () => {
    const url = await serve(json('[{"epoch_no":330}]'));
    const answer = await new KoiosProxy({ url }).get("epoch_params", new URLSearchParams("_epoch_no=330"));
    expect(answer).toEqual({ status: 200, body: '[{"epoch_no":330}]' });
    expect(seen[0]).toMatchObject({ method: "GET", url: "/api/v1/epoch_params?_epoch_no=330" });
    expect(seen[0]!.headers.authorization).toBeUndefined();
  });

  it("sends a POST with the rebuilt body and the token as a bearer", async () => {
    const url = await serve(json("[]"));
    await new KoiosProxy({ url, apiKey: TOKEN }).post("address_info", new URLSearchParams(), `{"_addresses":["${ADDRESS}"],"x":1}`).catch(() => undefined);
    expect(seen).toHaveLength(0);
    await new KoiosProxy({ url, apiKey: TOKEN }).post("address_info", new URLSearchParams(), `{"_addresses":["${ADDRESS}"]}`);
    expect(seen[0]).toMatchObject({ method: "POST", url: "/api/v1/address_info", body: `{"_addresses":["${ADDRESS}"]}` });
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(seen[0]!.headers["content-type"]).toContain("application/json");
  });

  it("asks nothing of the provider for a route outside the list", async () => {
    const url = await serve(json("[]"));
    expect(await failure(new KoiosProxy({ url }).get("ogmios", new URLSearchParams()))).toBe("ROUTE_NOT_ALLOWED");
    expect(seen).toHaveLength(0);
  });

  it.each([
    ["an error status", () => json('{"hint":"secret-looking"}', 500)],
    ["a redirect", () => (_: IncomingMessage, res: ServerResponse) => { res.writeHead(302, { location: "https://evil.example/" }); res.end(); }],
    ["an answer that is not JSON", () => (_: IncomingMessage, res: ServerResponse) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<p>x</p>"); }],
    ["a body that does not parse", () => json("{nope")],
    ["a not-found", () => json("[]", 404)],
  ])("answers one generic upstream error for %s", async (_what, answer) => {
    const url = await serve(answer());
    expect(await failure(new KoiosProxy({ url }).get("tip", new URLSearchParams()))).toBe("UPSTREAM_UNAVAILABLE");
  });

  it("answers an upstream error when the provider is down or too slow", async () => {
    const url = await serve(() => undefined);
    expect(await failure(new KoiosProxy({ url }, { timeoutMs: 50 }).get("tip", new URLSearchParams()))).toBe("UPSTREAM_UNAVAILABLE");
  });

  it("answers an upstream error when the answer is bigger than the cap", async () => {
    const url = await serve(json(JSON.stringify(["x".repeat(2000)])));
    expect(await failure(new KoiosProxy({ url }, { maxBytes: 1000 }).get("tip", new URLSearchParams()))).toBe("UPSTREAM_UNAVAILABLE");
  });

  it("takes an answer of exactly the cap and refuses one byte more", async () => {
    const answer = JSON.stringify(["x".repeat(50)]);
    const size = Buffer.byteLength(answer);
    const url = await serve(json(answer));
    expect(await new KoiosProxy({ url }, { maxBytes: size }).get("tip", new URLSearchParams())).toEqual({ status: 200, body: answer });
    expect(await failure(new KoiosProxy({ url }, { maxBytes: size - 1 }).get("tip", new URLSearchParams()))).toBe("UPSTREAM_UNAVAILABLE");
  });

  it("sends a token only over HTTPS or to this machine", () => {
    expect(() => new KoiosProxy({ url: "http://koios.example/api/v1", apiKey: TOKEN })).toThrow(/HTTPS/);
    expect(() => new KoiosProxy({ url: "http://koios.example/api/v1" })).toThrow(/HTTPS/);
    expect(() => new KoiosProxy({ url: "https://preprod.koios.rest/api/v1", apiKey: TOKEN })).not.toThrow();
  });
});
