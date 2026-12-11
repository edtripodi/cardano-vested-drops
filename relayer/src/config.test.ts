import { describe, expect, it } from "vitest";

import { ConfigError, loadConfig } from "./config.js";

const KEY = "dmtr-test-key-0123456789";
const base = { DEMETER_API_KEY: KEY };

const failure = (env: Record<string, string | undefined>): ConfigError => {
  try {
    loadConfig(env);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return e as ConfigError;
  }
  throw new Error("expected loadConfig to throw");
};

describe("loadConfig", () => {
  it("has defaults that listen only on this machine, in preprod, with the registry beside it", () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      port: 8787,
      host: "127.0.0.1",
      allowedOrigin: null,
      campaignsDir: "campaigns",
      rateLimitPerMinute: 60,
      trustedProxy: false,
    });
    expect(config.provider).toMatchObject({ kind: "blockfrost", url: "https://cardano-preprod.blockfrost-m1.dmtr.host" });
  });

  it("reads what the environment sets", () => {
    const config = loadConfig({
      ...base,
      PORT: "9000",
      HOST: "0.0.0.0",
      ALLOWED_ORIGIN: "http://localhost:5173",
      CAMPAIGNS_DIR: "/srv/campaigns",
      RATE_LIMIT_PER_MINUTE: "120",
      TRUSTED_PROXY: "1",
      CARDANO_NETWORK: "preprod",
    });
    expect(config).toMatchObject({
      port: 9000,
      host: "0.0.0.0",
      allowedOrigin: "http://localhost:5173",
      campaignsDir: "/srv/campaigns",
      rateLimitPerMinute: 120,
      trustedProxy: true,
    });
  });

  it("treats blank values as unset, like the .env seam", () => {
    expect(loadConfig({ ...base, PORT: "", ALLOWED_ORIGIN: "", TRUSTED_PROXY: "" }).port).toBe(8787);
  });

  it("chooses the provider with PROVIDER, Demeter by default", () => {
    expect(loadConfig(base).provider).toMatchObject({ keyHeader: "dmtr-api-key" });
    expect(loadConfig({ ...base, PROVIDER: "demeter" }).provider).toMatchObject({ keyHeader: "dmtr-api-key" });
    const blockfrost = loadConfig({ PROVIDER: "blockfrost", BLOCKFROST_PROJECT_ID: "preprodTESTPROJECTID" }).provider;
    expect(blockfrost).toMatchObject({
      kind: "blockfrost",
      url: "https://cardano-preprod.blockfrost.io/api/v0",
      keyHeader: "project_id",
    });
    expect(JSON.stringify(blockfrost)).not.toContain("preprodTESTPROJECTID");
    expect((blockfrost as { apiKey?: string }).apiKey).toBe("preprodTESTPROJECTID");
  });

  it("asks only for the key of the chosen provider, and names the variable", () => {
    expect(failure({ PROVIDER: "blockfrost", DEMETER_API_KEY: KEY }).message).toContain("BLOCKFROST_PROJECT_ID");
    expect(failure({ PROVIDER: "blockfrost", BLOCKFROST_PROJECT_ID: "bad key" }).message).toContain("BLOCKFROST_PROJECT_ID");
    expect(failure({ PROVIDER: "infura", DEMETER_API_KEY: KEY }).message).toMatch(/^PROVIDER:.*demeter.*blockfrost/);
  });

  it("accepts Koios with or without a token, and never prints the token", () => {
    expect(loadConfig({ PROVIDER: "koios" }).provider).toMatchObject({
      kind: "koios",
      url: "https://preprod.koios.rest/api/v1",
    });
    const withToken = loadConfig({ PROVIDER: "koios", KOIOS_TOKEN: "koiosTESTTOKEN" }).provider;
    expect(JSON.stringify(withToken)).not.toContain("koiosTESTTOKEN");
    expect((withToken as { apiKey?: string }).apiKey).toBe("koiosTESTTOKEN");
    expect(failure({ PROVIDER: "koios", KOIOS_TOKEN: "bad token" }).message).toContain("KOIOS_TOKEN");
  });

  it("needs the provider key and says which variable is missing", () => {
    expect(failure({}).message).toContain("DEMETER_API_KEY");
    expect(failure({ DEMETER_API_KEY: "" }).message).toContain("DEMETER_API_KEY");
  });

  it.each([
    ["PORT", "abc"],
    ["PORT", "0"],
    ["PORT", "65536"],
    ["PORT", "80.5"],
    ["HOST", "has space"],
    ["ALLOWED_ORIGIN", "localhost:5173"],
    ["ALLOWED_ORIGIN", "http://localhost:5173/app"],
    ["ALLOWED_ORIGIN", "*"],
    ["RATE_LIMIT_PER_MINUTE", "0"],
    ["RATE_LIMIT_PER_MINUTE", "-5"],
    ["RATE_LIMIT_PER_MINUTE", "many"],
    ["TRUSTED_PROXY", "yes"],
    ["CARDANO_NETWORK", "mainnet"],
  ])("refuses %s=%s and names the variable", (name, value) => {
    expect(failure({ ...base, [name]: value }).message).toContain(name);
  });

  it("never puts the key in an error or in what can be logged", () => {
    expect(failure({ DEMETER_API_KEY: "bad key\nwith spaces", PORT: "x" }).message).not.toContain("bad key");
    const spaced = failure({ DEMETER_API_KEY: "has a space" });
    expect(spaced.message).toContain("DEMETER_API_KEY");
    expect(spaced.message).not.toContain("has a space");
    const config = loadConfig(base);
    expect(JSON.stringify(config)).not.toContain(KEY);
    expect(String(Object.entries(config))).not.toContain(KEY);
    expect((config.provider as { apiKey?: string }).apiKey).toBe(KEY);
  });
});
