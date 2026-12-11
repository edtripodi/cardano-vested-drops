import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { relayerCampaignFile } from "cardano-vested-drops-off-chain";

import { type CampaignFile, type CampaignStore, RegistryError, parseCampaignFile } from "./registry.js";

/** Campaigns that sponsors registered through the API, kept apart from the curated ones. */
export interface UploadedStore extends CampaignStore {
  readonly size: number;
  /** Keep a campaign that was already verified against the chain. Adding one that is there is a no-op. */
  add(file: CampaignFile): void;
}

/**
 * The directory is machine-written (`<policy id>.json`, validated before it is
 * written), so one invalid file stops the load, like the curated directory.
 */
export function loadUploads(dir: string): UploadedStore {
  mkdirSync(dir, { recursive: true });
  const byPolicy = new Map<string, CampaignFile>();
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    let text: string;
    try {
      text = readFileSync(join(dir, name), "utf8");
    } catch {
      throw new RegistryError(name, "the file cannot be read");
    }
    const file = parseCampaignFile(name, text);
    byPolicy.set(file.policyId, file);
  }
  return {
    get size() {
      return byPolicy.size;
    },
    list: () => [...byPolicy.values()],
    get: (policyId) => byPolicy.get(policyId),
    add(file) {
      if (byPolicy.has(file.policyId)) return;
      const target = join(dir, `${file.policyId}.json`);
      const staging = join(dir, `.${file.policyId}.tmp`);
      writeFileSync(staging, `${JSON.stringify(
        relayerCampaignFile({
          ref: file.ref,
          deps: file.deps,
          leaves: file.leaves,
          ...(file.scriptRef === null ? {} : { scriptRef: file.scriptRef }),
        }),
        null,
        2,
      )}\n`, { flag: "w" });
      renameSync(staging, target);
      byPolicy.set(file.policyId, file);
    },
  };
}

/** The curated campaigns are the ones the API lists; an uploaded one is reached by its policy ID. */
export function withUploads(curated: CampaignStore, uploads: CampaignStore): CampaignStore {
  return {
    list: () => curated.list(),
    get: (policyId) => curated.get(policyId) ?? uploads.get(policyId),
  };
}
