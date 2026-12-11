import { describe, expect, it } from "vitest";

import { chainProxyFor } from "./chain-proxy.js";
import { KoiosProxy } from "./koios-proxy.js";
import { ChainProxy } from "./proxy.js";

describe("chainProxyFor", () => {
  it("reads Blockfrost-compatible providers with GETs only", () => {
    const proxy = chainProxyFor({ kind: "blockfrost", url: "https://provider.example", apiKey: "dmtr-test-key-0123456789", keyHeader: "project_id" });
    expect(proxy).toBeInstanceOf(ChainProxy);
    expect(proxy.post).toBeUndefined();
  });

  it("reads Koios with its own routes, with or without a token", () => {
    expect(chainProxyFor({ kind: "koios", url: "https://preprod.koios.rest/api/v1" })).toBeInstanceOf(KoiosProxy);
    expect(chainProxyFor({ kind: "koios", url: "https://preprod.koios.rest/api/v1", apiKey: "koios-test-token-0123456789" })).toBeInstanceOf(KoiosProxy);
  });
});
