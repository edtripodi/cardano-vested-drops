import {
  type CampaignDatum,
  type Credential,
  CampaignTree,
  decodeCampaignDatum,
  decodeVestingDatum,
} from "cardano-vested-drops-off-chain";

import type { ChainReader, ChainTxRef, ChainUtxo } from "./chain.js";
import { credentialAddress, credentialId } from "./credential.js";
import type { CampaignFile } from "./registry.js";

/**
 * The campaign and the registry agree. `utxo` is null once the campaign is
 * swept; `datum` is then the last one the chain held, so its deadline is known.
 */
export type Synced = {
  kind: "synced";
  /** Mutable: only the one that holds this campaign's queue may touch it. */
  tree: CampaignTree;
  claimed: ReadonlySet<string>;
  /** Hashes of the transactions already applied, in chain order. */
  processed: readonly string[];
  utxo: ChainUtxo | null;
  datum: CampaignDatum;
};

/** The chain and the registry disagree: nothing derived from the tree can be served. */
export type OutOfSync = {
  kind: "out-of-sync";
  /** How many leaves were verified against the chain before the first disagreement. */
  verifiedClaimed: number;
  /** For the operator's log; never sent to a client. */
  reason: string;
  utxo: ChainUtxo | null;
  datum: CampaignDatum | null;
};

export type SyncState = Synced | OutOfSync;

type Run = {
  tree: CampaignTree;
  claimed: Set<string>;
  processed: string[];
  /** The datum of the latest campaign output applied, null until the campaign is created. */
  last: CampaignDatum | null;
};

const orderOf = (a: ChainTxRef, b: ChainTxRef) => a.slot - b.slot || a.index - b.index;

const startsWith = (whole: readonly string[], prefix: readonly string[]) =>
  prefix.length <= whole.length && prefix.every((hash, i) => whole[i] === hash);

function readDatum(utxo: ChainUtxo | null): CampaignDatum | null {
  if (utxo?.output.plutusData === undefined) return null;
  try {
    return decodeCampaignDatum(utxo.output.plutusData);
  } catch {
    return null;
  }
}

/**
 * The leaves a claim can have created: the vesting outputs that follow the
 * campaign output, one after the other (the validator finds them by position),
 * up to the first one that cannot be a claim. Anything after that, and any
 * extra output a submitter adds, is not a claim: the validator never limits
 * how many outputs a transaction has, so counting them would let anyone push
 * the tree out of sync.
 */
function claimCandidates(
  following: ChainUtxo[],
  vestingAddress: string,
  authority: Credential,
  known: ReadonlySet<string>,
  claimed: ReadonlySet<string>,
): Credential[] {
  const candidates: Credential[] = [];
  const seen = new Set<string>();
  for (const { output } of following) {
    if (output.address !== vestingAddress) break;
    let vesting;
    try {
      vesting = decodeVestingDatum(output.plutusData ?? "");
    } catch {
      break;
    }
    const id = credentialId(vesting.beneficiary);
    const ours = credentialId(vesting.locker) === credentialId(authority);
    if (!ours || !known.has(id) || claimed.has(id) || seen.has(id)) break;
    seen.add(id);
    candidates.push(vesting.beneficiary);
  }
  return candidates;
}

/** How many of the candidates, from the first, take the tree to `root`; null if none does. */
async function claimsReaching(tree: CampaignTree, candidates: Credential[], root: string): Promise<number | null> {
  for (let count = 0; count <= candidates.length; count++) {
    if ((await tree.planClaims(candidates.slice(0, count))).nextRoot === root) return count;
  }
  return null;
}

/** Apply one transaction to the run. Returns why the chain and the registry disagree, or null. */
async function applyTx(file: CampaignFile, run: Run, hash: string, outputs: ChainUtxo[]): Promise<string | null> {
  const unit = file.policyId + file.ref.tokenName;
  const at = outputs.findIndex((o) => o.output.address === file.address && o.output.amount.some((a) => a.unit === unit));
  if (at < 0) {
    run.processed.push(hash);
    return null;
  }
  const datum = readDatum(outputs[at]!);
  if (datum === null) return "the campaign datum cannot be read";
  const known = new Set(file.leaves.map((l) => credentialId(l.beneficiary)));
  const vestingAddress = credentialAddress({ kind: "script", hash: file.deps.vestingScriptHash });
  const candidates = claimCandidates(outputs.slice(at + 1), vestingAddress, datum.authority, known, run.claimed);
  const count = await claimsReaching(run.tree, candidates, datum.root);
  if (count === null) return "the root the transaction leaves is not the one its claims give";
  const claims = candidates.slice(0, count);
  await run.tree.markClaimed(claims);
  for (const claim of claims) run.claimed.add(credentialId(claim));
  run.last = datum;
  if (datum.leaves !== run.tree.size) return "the campaign counts other leaves than the registry";
  run.processed.push(hash);
  return null;
}

/**
 * Derive the state of a campaign from the chain: apply, in chain order, every
 * transaction that leaves a campaign output, and require the tree to end at the
 * root the chain holds. `previous` lets a later call apply only what is new;
 * if the chain no longer continues what `previous` had seen (a rollback), the
 * tree is rebuilt from the registry.
 */
export async function syncCampaign(file: CampaignFile, reader: ChainReader, previous?: SyncState): Promise<SyncState> {
  const utxo = await reader.utxoHolding(file.policyId + file.ref.tokenName);
  const chainDatum = readDatum(utxo);
  const refs = (await reader.txsAt(file.address)).sort(orderOf);
  const hashes = refs.map((r) => r.hash);
  const resume = previous?.kind === "synced" && startsWith(hashes, previous.processed) ? previous : null;
  const run: Run = resume
    ? { tree: resume.tree, claimed: new Set(resume.claimed), processed: [...resume.processed], last: resume.datum }
    : { tree: await CampaignTree.build(file.leaves), claimed: new Set(), processed: [], last: null };

  for (const ref of refs.slice(run.processed.length)) {
    const verified = run.claimed.size;
    const reason = await applyTx(file, run, ref.hash, await reader.outputsOf(ref.hash));
    if (reason !== null) {
      return { kind: "out-of-sync", verifiedClaimed: verified, reason, utxo, datum: chainDatum ?? run.last };
    }
  }

  if (utxo === null) {
    if (run.last === null) {
      return { kind: "out-of-sync", verifiedClaimed: 0, reason: "the campaign is not on the chain", utxo, datum: null };
    }
    return { kind: "synced", tree: run.tree, claimed: run.claimed, processed: run.processed, utxo, datum: run.last };
  }
  if (chainDatum === null) {
    return {
      kind: "out-of-sync",
      verifiedClaimed: run.claimed.size,
      reason: "the campaign datum cannot be read",
      utxo,
      datum: run.last,
    };
  }
  if (chainDatum.root !== run.tree.root) {
    return {
      kind: "out-of-sync",
      verifiedClaimed: run.claimed.size,
      reason: "the campaign root on the chain is not the one its history gives",
      utxo,
      datum: chainDatum,
    };
  }
  return { kind: "synced", tree: run.tree, claimed: run.claimed, processed: run.processed, utxo, datum: chainDatum };
}
