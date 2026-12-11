import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import { loadStore } from "./registry.js";

const campaignsDir = new URL("../campaigns/", import.meta.url).pathname;
const demoPolicyId = "5c802b038bd7ebbce98bda1e45f67e0249de4c5b417d4de454e9f347";

describe("the curated demo campaign", () => {
  it("is in the repository, so a fresh clone lists it and can register test campaigns", () => {
    expect(loadStore(campaignsDir).list().map((c) => c.policyId)).toContain(demoPolicyId);

    const ignored = spawnSync("git", ["check-ignore", "--quiet", `${campaignsDir}${demoPolicyId}.json`]);
    expect(ignored.status).toBe(1);
  });
});
