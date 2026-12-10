import { describe, expect, it } from "vitest";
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
