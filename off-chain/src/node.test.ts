import { KoiosProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";

import { createProvider, loadEnv } from "./node.js";

// A made-up key: these tests never touch the network or a real key.
const FAKE_KEY = "dmtr_TESTKEY0000000000000000000000000000000";

type Http = {
  defaults: { baseURL?: string; headers: { common: Record<string, string> }; adapter?: unknown };
  get(url: string): Promise<unknown>;
};
const httpOf = (provider: unknown) => (provider as { _axiosInstance: Http })._axiosInstance;

const demeter = (apiKey?: string) => {
  const config = { kind: "blockfrost" as const, url: "https://cardano-preprod.blockfrost-m1.dmtr.host" };
  return apiKey ? Object.defineProperty(config, "apiKey", { value: apiKey, enumerable: false }) : config;
};

describe("Demeter provider key handling", () => {
  it("sends the key as a header and keeps it out of the URL", () => {
    const http = httpOf(createProvider(demeter(FAKE_KEY)));
    expect(http.defaults.headers.common["dmtr-api-key"]).toBe(FAKE_KEY);
    expect(http.defaults.baseURL).toBe("https://cardano-preprod.blockfrost-m1.dmtr.host");
    expect(http.defaults.baseURL).not.toContain(FAKE_KEY);
  });

  it("does not print the key when the config is logged or serialized", () => {
    const config = demeter(FAKE_KEY);
    expect(JSON.stringify(config)).not.toContain(FAKE_KEY);
    expect(String(Object.keys(config))).not.toContain("apiKey");
  });

  it("strips the key from request errors before they leave the provider", async () => {
    const http = httpOf(createProvider(demeter(FAKE_KEY)));
    let sentHeader: unknown;
    http.defaults.adapter = async (config: { headers: { get(k: string): unknown } }) => {
      sentHeader = config.headers.get("dmtr-api-key");
      throw Object.assign(new Error("boom"), {
        config: { headers: { "dmtr-api-key": FAKE_KEY } },
        request: { _header: `GET / HTTP/1.1\r\ndmtr-api-key: ${FAKE_KEY}\r\n` },
        response: {
          config: { headers: { "dmtr-api-key": FAKE_KEY } },
          request: { _header: `dmtr-api-key: ${FAKE_KEY}` },
        },
      });
    };
    const error = await http.get("/blocks/latest").catch((e: unknown) => e);
    expect(sentHeader).toBe(FAKE_KEY); // the request did carry it
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(FAKE_KEY);
    expect(inspect(error, { depth: 6 })).not.toContain(FAKE_KEY);
  });

  it("refuses to send the key over a non-HTTPS URL", () => {
    const config = { kind: "blockfrost" as const, url: "http://example.test" };
    Object.defineProperty(config, "apiKey", { value: FAKE_KEY, enumerable: false });
    expect(() => createProvider(config)).toThrow(/non-HTTPS/);
  });

  it("refuses keys with whitespace or control characters", () => {
    expect(() => createProvider(demeter("bad key\r\nx-evil: 1"))).toThrow(/invalid characters/);
  });

  it("builds the provider from the environment without exposing the key", () => {
    const saved = { ...process.env };
    try {
      delete process.env.INDEXER_URL;
      Object.assign(process.env, { CARDANO_NETWORK: "preprod", DEMETER_API_KEY: FAKE_KEY, MNEMONIC: "a b c" });
      const result = loadEnv([]);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.env.provider.kind).toBe("blockfrost");
        expect(result.env.provider.url).toBe("https://cardano-preprod.blockfrost-m1.dmtr.host");
        expect(JSON.stringify(result.env.provider)).not.toContain(FAKE_KEY);
      }
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });
});

const withEnv = <T>(vars: Record<string, string>, work: () => T): T => {
  const saved = { ...process.env };
  try {
    for (const k of ["INDEXER_URL", "PROVIDER", "DEMETER_API_KEY", "BLOCKFROST_PROJECT_ID"]) delete process.env[k];
    Object.assign(process.env, { CARDANO_NETWORK: "preprod", MNEMONIC: "a b c" }, vars);
    return work();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
};
const resolved = (vars: Record<string, string>) => withEnv(vars, () => loadEnv([]));

describe("loadEnv", () => {
  it("reads the network and splits the mnemonic into words", () => {
    const result = resolved({ DEMETER_API_KEY: FAKE_KEY, MNEMONIC: "  one two\nthree " });
    expect(result.ok && result.env).toMatchObject({ network: "preprod", networkId: 0, mnemonic: ["one", "two", "three"] });
  });

  it("reads the dotenv files it is given, without overriding what is already set", () => {
    const file = join(mkdtempSync(join(tmpdir(), "loadenv-")), ".env");
    writeFileSync(file, "DEMETER_API_KEY=from-file-key\nMNEMONIC=from file words\n");
    const result = withEnv({}, () => loadEnv([join(tmpdir(), "loadenv-absent.env"), file]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.env.provider as { apiKey?: string }).apiKey).toBe("from-file-key");
    expect(result.env.mnemonic).toEqual(["a", "b", "c"]);
  });

  it("defaults to preview, and asks for a mnemonic when none is set", () => {
    const bare = (vars: Record<string, string>) =>
      withEnv(vars, () => {
        delete process.env.CARDANO_NETWORK;
        delete process.env.MNEMONIC;
        return loadEnv([]);
      });
    const result = bare({ DEMETER_API_KEY: FAKE_KEY });
    expect(result).toEqual({ ok: false, missing: ["MNEMONIC"] });
    const withWords = withEnv({ DEMETER_API_KEY: FAKE_KEY }, () => {
      delete process.env.CARDANO_NETWORK;
      return loadEnv([]);
    });
    expect(withWords.ok && withWords.env.network).toBe("preview");
    expect(withWords.ok && withWords.env.provider).toMatchObject({ url: "https://cardano-preview.blockfrost-m1.dmtr.host" });
  });

  it("gives mainnet the network id 1", () => {
    const result = resolved({ CARDANO_NETWORK: "mainnet", DEMETER_API_KEY: FAKE_KEY });
    expect(result.ok && result.env.networkId).toBe(1);
  });

  it("lists every variable that is missing at once", () => {
    const result = resolved({ CARDANO_NETWORK: "ropsten", MNEMONIC: " " });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing.join(" | ")).toMatch(/CARDANO_NETWORK.*\|.*DEMETER_API_KEY.*\|.*MNEMONIC/);
    }
  });
});

describe("the provider is chosen with PROVIDER", () => {
  const BLOCKFROST_ID = "preprodTESTPROJECTID0000000000000000";

  it("uses Demeter when PROVIDER is not set, with its own key header", () => {
    const result = resolved({ DEMETER_API_KEY: FAKE_KEY });
    expect(result.ok && result.env.provider).toMatchObject({ kind: "blockfrost", keyHeader: "dmtr-api-key" });
  });

  it("uses Blockfrost with its project id in the project_id header, keeping the path of its URL", () => {
    const result = resolved({ PROVIDER: "blockfrost", BLOCKFROST_PROJECT_ID: BLOCKFROST_ID });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.provider).toMatchObject({
      kind: "blockfrost",
      url: "https://cardano-preprod.blockfrost.io/api/v0",
      keyHeader: "project_id",
    });
    expect(JSON.stringify(result.env.provider)).not.toContain(BLOCKFROST_ID);

    const http = httpOf(createProvider(result.env.provider));
    expect(http.defaults.headers.common["project_id"]).toBe(BLOCKFROST_ID);
    expect(http.defaults.baseURL).toBe("https://cardano-preprod.blockfrost.io/api/v0");
  });

  it("asks only for the key of the provider that was chosen", () => {
    const result = resolved({ PROVIDER: "blockfrost", DEMETER_API_KEY: FAKE_KEY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing.join(" ")).toContain("BLOCKFROST_PROJECT_ID");
    expect(result.missing.join(" ")).not.toContain("DEMETER_API_KEY");
  });

  it("names PROVIDER when its value is not one of the providers", () => {
    const result = resolved({ PROVIDER: "infura", DEMETER_API_KEY: FAKE_KEY });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.missing.join(" ")).toMatch(/PROVIDER.*demeter.*blockfrost/);
  });

  it("lets a local devnet win over PROVIDER", () => {
    const result = resolved({ INDEXER_URL: "http://localhost:18080/api/v1", PROVIDER: "blockfrost" });
    expect(result.ok && result.env.provider.kind).toBe("yaci");
  });

  it("strips the Blockfrost project id from request errors like it does the Demeter key", async () => {
    const result = resolved({ PROVIDER: "blockfrost", BLOCKFROST_PROJECT_ID: BLOCKFROST_ID });
    if (!result.ok) throw new Error("expected a resolved environment");
    const http = httpOf(createProvider(result.env.provider));
    http.defaults.adapter = async () => {
      throw Object.assign(new Error("boom"), {
        config: { headers: { project_id: BLOCKFROST_ID } },
        request: { _header: `project_id: ${BLOCKFROST_ID}` },
      });
    };
    const error = await http.get("/blocks/latest").catch((e: unknown) => e);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(BLOCKFROST_ID);
    expect(inspect(error, { depth: 6 })).not.toContain(BLOCKFROST_ID);
  });
});

describe("Koios", () => {
  const TOKEN = "koiosTESTTOKEN0000000000000000";
  const headersOf = (provider: unknown) => httpOf(provider).defaults.headers as unknown as Record<string, unknown>;
  const providerOf = (vars: Record<string, string>) => {
    const result = resolved({ PROVIDER: "koios", ...vars });
    if (!result.ok) throw new Error("expected a resolved environment");
    return result.env.provider;
  };

  it("needs no token, and sends no Authorization header without one", () => {
    const config = providerOf({});
    expect(config).toMatchObject({ kind: "koios", url: "https://preprod.koios.rest/api/v1" });
    const provider = createProvider(config);
    expect(provider).toBeInstanceOf(KoiosProvider);
    expect(httpOf(provider).defaults.baseURL).toBe("https://preprod.koios.rest/api/v1");
    expect(headersOf(provider).Authorization).toBeUndefined();
  });

  it("sends a token as a bearer header and keeps it out of the config", () => {
    const config = providerOf({ KOIOS_TOKEN: TOKEN });
    expect(JSON.stringify(config)).not.toContain(TOKEN);
    expect(headersOf(createProvider(config)).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("strips the token from request errors", async () => {
    const http = httpOf(createProvider(providerOf({ KOIOS_TOKEN: TOKEN })));
    http.defaults.adapter = async () => {
      throw Object.assign(new Error("boom"), {
        config: { headers: { Authorization: `Bearer ${TOKEN}` } },
        request: { _header: `Authorization: Bearer ${TOKEN}` },
      });
    };
    const error = await http.get("/tip").catch((e: unknown) => e);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(TOKEN);
    expect(inspect(error, { depth: 6 })).not.toContain(TOKEN);
  });

  it("refuses a token with characters a header cannot carry, and one over plain HTTP", () => {
    const result = resolved({ PROVIDER: "koios", KOIOS_TOKEN: "bad token\r\nx-evil: 1" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.missing.join(" ")).toContain("KOIOS_TOKEN");
    const insecure = Object.defineProperty({ kind: "koios" as const, url: "http://example.test" }, "apiKey", {
      value: TOKEN,
      enumerable: false,
    });
    expect(() => createProvider(insecure)).toThrow(/non-HTTPS/);
  });

  it("uses the api host on mainnet and lists itself among the providers", () => {
    expect(providerOf({ CARDANO_NETWORK: "mainnet" })).toMatchObject({ url: "https://api.koios.rest/api/v1" });
    const wrong = resolved({ PROVIDER: "infura" });
    expect(!wrong.ok && wrong.missing.join(" ")).toMatch(/demeter, blockfrost, koios/);
  });
});
