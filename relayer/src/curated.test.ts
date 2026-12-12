import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import { loadStore } from "./registry.js";

const campaignsDir = new URL("../campaigns/", import.meta.url).pathname;
const demoPolicyId = "4bc0771cbe3bd41155a274610acdced5dbfd8cf4ec9b3d00264e7c57";

describe("the curated demo campaign", () => {
  it("is in the repository, so a fresh clone lists it and can register test campaigns", () => {
    expect(loadStore(campaignsDir).list().map((c) => c.policyId)).toContain(demoPolicyId);

    const ignored = spawnSync("git", ["check-ignore", "--quiet", `${campaignsDir}${demoPolicyId}.json`]);
    expect(ignored.status).toBe(1);
  });
});
