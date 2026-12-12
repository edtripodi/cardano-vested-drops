# Vested Drops — Specification

> Status: Draft · Contract: `campaign` (multivalidator) · This document defines *what* the protocol does. The on-chain (`on-chain/`) and off-chain (`off-chain/`) implementations are correct insofar as they match this spec, not insofar as they match each other.

## 1. Summary

A **campaign** distributes a budget of assets to many beneficiaries without creating one UTxO per beneficiary up front. The sponsor publishes a Merkle Patricia Forestry (MPF) **root** that commits to every allocation. Anyone may later submit a **claim** for a leaf, with a proof. The claim moves exactly that leaf's allocation out of the campaign and into a new **linear vesting** position of ContractsLibrary, owned by the leaf's beneficiary. The vesting schedule starts when the claim is made (relative schedule), so a late claimer starts late.

The protocol adds three things on top of ContractsLibrary, and changes none of its contracts:

1. **A claim registry.** The same MPF tree that commits to the allocations records which leaves were claimed: a claim *updates* the leaf from its allocation commitment to a one-byte claimed marker, so a leaf can be claimed once.
2. **A validated lock.** ContractsLibrary's vesting does not check its lock on-chain. The campaign validator does: the vesting position a claim creates must carry exactly the datum and value the leaf prescribes.
3. **A fee floor.** Creating a campaign and claiming a leaf each pay a fixed minimum fee, read from a governed Settings UTxO and bounded by a ceiling compiled into the validator.

After `claim_deadline`, the authority may sweep whatever was not claimed.

### Design choices

| Decision | Choice | Rationale |
|---|---|---|
| Vesting | **Unmodified `linear_vesting`** of ContractsLibrary | The reference validator has no parameters (one address). Reusing it keeps the audited-to-be surface in the library and ours small. |
| Who may claim | **Anyone** | The leaf fixes the beneficiary and the amounts, so the submitter cannot redirect value. Sponsors or relayers can pay the network fees; recipients need no ADA. |
| Schedule | **Relative to the claim** | `start` = upper bound of the claim's validity range (never earlier than real time). `end = start + duration`, `recovery = end + grace`. |
| Double-claim guard | **One MPF tree, update on claim** | A single 32-byte root in the datum; no separate claimed set. Costs serialisation on one UTxO (see §8). |
| Allocation commitment | **Leaf value = hash of the bundle** | Constant size (32 bytes); the claim carries the bundle itself and the validator recomputes the hash. |
| Creation | **Validated on-chain** | A one-shot NFT thread token is minted only if the campaign is well-formed and fully funded. |
| Fees | **Fixed lovelace amounts, no percentage** | Revenue does not depend on token price or volume. Floors come from Settings; ceilings are compiled in so a governance change cannot make claiming prohibitively expensive. |
| Authorization | **Pluggable `Credential`** | `authority` is a key, a multisig, a smart wallet or a DAO, as elsewhere in ContractsLibrary. |

## 2. Roles

- **Sponsor**: funds the campaign and publishes the leaf list. Becomes the `authority` (or names another credential).
- **Authority**: may sweep after `claim_deadline`. Is also the `locker` of every vesting position created (it may recover what a beneficiary leaves unclaimed after `recovery_time`).
- **Claimer**: whoever submits a claim. Pays network fees and the claim fee. Gains nothing from the claim itself.
- **Beneficiary**: the credential named in the leaf. Owns the resulting vesting position.
- **Relayer** (off-chain): keeps the tree and serves fresh proofs and claim plans. It never signs or submits; whoever builds the transaction batches the claims. Not trusted; anyone can claim without it.
- **Settings authority**: may change the fee floors through the Settings protocol's propose/apply delay.

## 3. State model

### 3.1 Parameters (compiled into the validator hash)

| Parameter | Type | Meaning |
|---|---|---|
| `seed_utxo` | `OutputReference` | One-shot nonce for the thread NFT. |
| `token_name` | `AssetName` | Name of the thread NFT. Also the campaign identifier in fee tags. |
| `vesting_script_hash` | `ScriptHash` | The ContractsLibrary `linear_vesting` script. |
| `settings_policy`, `settings_token_name` | `PolicyId`, `AssetName` | Locate the Settings UTxO (read as a reference input). |
| `max_creation_fee`, `max_claim_fee` | `Int` (lovelace) | Ceilings for the fees read from Settings. |

### 3.2 Campaign datum (inline)

| Field | Type | Meaning |
|---|---|---|
| `root` | `ByteArray` (32 bytes) | MPF root over all leaves. Only this field changes between transitions. |
| `authority` | `Credential` | May sweep; becomes `locker` of every vesting position. |
| `duration` | `Int` (ms) | Vesting length of every position. Must be `> 0`. |
| `grace` | `Int` (ms) | Extra time after `end` before the locker may recover. Must be `> 0`. |
| `claim_deadline` | `Int` (POSIX ms) | Last moment a claim's validity range may end; sweeping starts after it. |
| `max_range_width` | `Int` (ms) | Maximum width of a claim's validity range. Must be in `1 ..= MAX_RANGE_WIDTH_CEILING` (3 600 000 ms, one hour): the claim's upper bound is the start of every position it creates, so whoever claims can delay a beneficiary's schedule by up to this width. |
| `reserve` | `Int` (lovelace) | Ada added to every vesting position, on top of the leaf's bundle. Must be `>= MIN_RESERVE` (2 ada, the ledger minimum of the smallest vesting output: one asset, 1.98 ada). A leaf with more assets needs a larger reserve (4 assets: 3.94 ada); the validator cannot compute the minimum, so a reserve that is too small only blocks the claims of the leaves it does not cover, until the sweep. Sponsors must size it for their largest leaf. |
| `allocated` | `List<VestedAsset>` | Total of all leaf bundles: non-empty, at most `MAX_CAMPAIGN_ASSETS` (4) entries, strictly ascending by `(policy_id, asset_name)`, every total `>= 0`, no ada (ada travels as `reserve`). |
| `leaves` | `Int` | Number of leaves in the tree. Must be `>= 1`. |
| `max_claims_per_tx` | `Int` | Upper bound on claims per transaction. Must be in `1 ..= MAX_CLAIMS_CEILING` (12, from the measurements in §8). |

`VestedAsset` is the library type `{ policy, name, total }`.

### 3.3 Leaves

- **Key**: one byte for the credential kind (`0x00` key, `0x01` script) followed by its 28-byte hash. A beneficiary appears at most once per campaign; allocations to the same credential are merged off-chain. (MPF hashes the key itself to place it in the tree.)
- **Value**: `blake2b_256(serialise(bundle))`, where `bundle` is the leaf's `List<VestedAsset>`: non-empty, strictly ascending by `(policy_id, asset_name)`, positive totals, no ada and not the campaign's own thread token (a leaf paying it out would strand the campaign), at most `MAX_ASSETS_PER_LEAF` (4) entries. `allocated` follows the same rules. A leaf whose bundle breaks any of these cannot be claimed.
- **Encoding of `serialise`**: the CBOR of the bundle as a Plutus `Data` value, byte for byte as Aiken's `cbor.serialise` produces it: a non-empty list and the fields of a constructor are indefinite-length (`9f … ff`), `VestedAsset` is constructor 0 (tag 121), byte strings up to 64 bytes are definite-length, and integers use the shortest form. The sponsor's tooling must produce exactly these bytes, or the claim's hash will not match the leaf.
- **Claimed marker**: the single byte `0x00`. It can never equal a 32-byte hash, and no transition leaves it.

**Published leaf list.** The sponsor publishes the leaves as one JSON document, the campaign file that the relayer takes (`spec/api.md`, `POST /v1/campaigns`):

```
{ ref:  { tokenName, seed: { txHash, outputIndex } },
  deps: { vestingScriptHash, settingsPolicy, settingsTokenName, maxCreationFee, maxClaimFee },
  scriptRef?: { txHash, outputIndex },
  leaves: [ { beneficiary: "key:<hash>" | "script:<hash>", bundle: [ { policy, name, total } ] } ] }
```

Hashes, policy IDs and asset names are lowercase hex, amounts are decimal strings. `ref` and `deps` give the campaign's script hash and `leaves` give its root, so anyone can check the document against the chain.

### 3.4 Redeemers

| Purpose | Redeemer | Action |
|---|---|---|
| Spend | `Claim(List<ClaimItem>)` | Move the listed leaves' allocations into new vesting positions. |
| Spend | `Sweep` | Authority recovers the remainder after `claim_deadline`. |
| Mint | `Create` | Mint the thread NFT into a fresh campaign UTxO. |
| Mint | `Close` | Burn the thread NFT (the mint side of `Sweep`). |

`ClaimItem = { beneficiary: Credential, bundle: List<VestedAsset>, proof: Proof }`. Item *k* (from 0) is paid by the output at position *k* after the campaign continuation (§4.2); there is no output index in the redeemer.

### 3.5 Settings datum

Read from the Settings UTxO's `current` value, which the library keeps as opaque `Data` (the generic settings variant): `{ creation_fee: Int, claim_fee: Int, fee_address: Address }`. The validator casts it to this shape; a value of another shape fails the transaction. A fee outside `0 ..= ceiling` (negative, or above `max_creation_fee` / `max_claim_fee`) is treated as the ceiling, so a governance change can never raise the cost above what is compiled in.

## 4. Action set

### 4.1 Create

| | |
|---|---|
| **Inputs** | `seed_utxo`; sponsor funding UTxOs. |
| **Mint** | Exactly one thread NFT (`token_name`) under the campaign policy, redeemer `Create`. |
| **Outputs** | Exactly one **campaign output** carries the NFT: at the campaign script address with no stake credential, an inline `CampaignDatum`, no reference script, and a value covering every `allocated` total, plus `leaves × reserve` lovelace, plus `MIN_CAMPAIGN_LOVELACE` (5 ada, see §10). One **creation fee output** (§5). |
| **Reference inputs** | The Settings UTxO. |
| **Authorization** | `authority`. |
| **Constraints** | The datum is well-formed (§3.2): `root` is 32 bytes, `duration`, `grace`, `max_range_width`, `leaves` and `max_claims_per_tx` are positive, `reserve >= MIN_RESERVE`, `allocated` is a valid non-empty bundle of at most `MAX_CAMPAIGN_ASSETS` (4) entries; `claim_deadline` is later than the upper bound of the creating transaction's validity range, which must be finite; the thread token is minted in quantity exactly one. |

The validator cannot check that `allocated` equals the sum of the leaves: only the root is on-chain. See §7.

### 4.2 Claim

| | |
|---|---|
| **Inputs** | The campaign UTxO. Claimer's UTxOs for fees. |
| **Outputs** | A **campaign continuation**; one **vesting output** per claim item; the **claim fee output** (§5). |
| **Redeemer** | `Claim(items)`, with `1 <= length(items) <= max_claims_per_tx`. |
| **Reference inputs** | The Settings UTxO. |
| **Validity range** | Both bounds finite; `upper - lower <= max_range_width`; `upper <= claim_deadline`. |
| **Authorization** | None. |

The input must carry the thread NFT, so a stray UTxO sent to the script address with a forged datum cannot be claimed against. Vesting outputs are located by position, not by an index the submitter supplies (see I5).

For each item, with `S = upper` (the validity range's upper bound):

1. **Leaf.** `key = kind(beneficiary) ++ hash(beneficiary)`; `value = blake2b_256(serialise(bundle))`. The bundle is strictly ascending with non-negative totals.
2. **Registry update.** The root moves from the item's input root to the next root by `update(key, proof, value, 0x00)`. Items are applied in list order, each starting from the root the previous one produced.
3. **Vesting output** at position *k* after the continuation: address = the `vesting_script_hash` script (no stake credential), inline datum
   `VestingDatum { beneficiary, locker: authority, vesting: bundle, start_time: S, end_time: S + duration, recovery_time: S + duration + grace }`,
   value = `bundle` plus `reserve` lovelace, nothing else, no reference script.
4. **Position.** The outputs are `…, continuation, vesting₀, …, vesting_{n−1}, …`: the vesting output of item *k* is the *k*-th output right after the continuation.

The **campaign continuation** is the only output at the campaign address (a second one fails the transaction), at the same full address as the input, carries the NFT, has the same datum except `root`, which equals the last updated root, no reference script, and its value equals the input value **minus** exactly the sum over items of `bundle` and `reserve`.

### 4.3 Sweep

| | |
|---|---|
| **Inputs** | The campaign UTxO, which must carry the thread NFT. |
| **Mint** | Burn of exactly one thread NFT, redeemer `Close`; the mint side accepts nothing else under this policy. |
| **Outputs** | None required at the campaign address: the remainder flows to the authority. |
| **Validity range** | Lower bound finite and `lower > claim_deadline`. |
| **Authorization** | `authority`. |

## 5. Fees

- **Creation fee**: an output at `fee_address` with at least `creation_fee` lovelace and the inline datum `FeeTag { campaign: policy_id }`, where `policy_id` is the campaign's own policy (the hash of its script, which depends on `seed_utxo` and so is unique per campaign; `token_name` is not).
- **Claim fee**: in a `Claim`, the outputs at `fee_address` whose inline datum is `FeeTag { campaign: policy_id }` carry together at least `claim_fee × length(items)` lovelace.
- The tag binds a fee output to one campaign. Two campaigns spent in the same transaction (for example two shards) cannot share one fee output, because their policy ids differ.
- Fees are not refundable. They are paid by the submitter, not taken from the campaign.

## 6. Invariants

- **I1 — Conservation.** Every unit that leaves a campaign UTxO under `Claim` lands in exactly one vesting output for exactly one leaf (bundle plus reserve). Under `Sweep` it goes to the authority, only after the deadline.
- **I2 — Single claim.** A leaf moves from its allocation commitment to the claimed marker and never back. A second claim of the same leaf fails the update check.
- **I3 — Beneficiary binding.** The vesting output's `beneficiary` equals the credential encoded in the leaf's key. The submitter has no influence on it.
- **I4 — Schedule integrity.** `start_time < end_time < recovery_time` always (`duration > 0`, `grace > 0`), and `start_time` is never earlier than the real time of inclusion.
- **I5 — One output per claim.** Each claim item has its own vesting output, found by position after the campaign's own continuation. Two campaigns spent in one transaction have continuations at different addresses, so their position ranges cannot overlap: the range of one would contain the continuation of the other, which is not a vesting output. A single output never satisfies two items, in one campaign or across campaigns.
- **I6 — Continuation.** The campaign continuation keeps address, NFT, parameters and every datum field except `root`.
- **I7 — Windows.** Claims only while `upper <= claim_deadline`; sweep only when `lower > claim_deadline`. The authority cannot touch funds before the deadline.
- **I8 — Fees.** A claim and a creation each pay their floor, and a floor can never exceed its compiled ceiling.
- **I9 — Bounded work.** A claim carries at least one and at most `max_claims_per_tx` items.
- **I10 — Composability.** The validator asserts only about its own input and continuation, the vesting outputs it requires, the fee outputs tagged for it, the Settings reference input and the validity range. It never asserts total input or output counts or unrelated value.

## 7. Threat model & known assumptions

### Defended

- **Replay of a claim.** Proof of a leaf that is already marked claimed fails the registry update (I2). Tested within one batch and across batches.
- **Forged allocation.** A leaf not in the committed tree, or with a different bundle, does not verify against the root.
- **Redirection.** Beneficiary and amounts come from the leaf, never from the submitter (I3).
- **Shortfall and extra value.** The continuation must drop by exactly the claimed amount; the vesting output must hold exactly the bundle plus the reserve, with no unlisted token (dust) and no reference script.
- **Double satisfaction.** Positional output per item (I5), also across campaigns spent together; fee outputs tagged by policy id (§5); the same pattern ContractsLibrary applies to vesting continuations.
- **Early release and stuck positions.** `start` is the validity upper bound; `duration` and `grace` are positive, so every position is claimable and recoverable. The library's lock is not validated on-chain; ours is.
- **Premature sweep and late claims.** Window checks on the validity range (I7).
- **Fee evasion and fee inflation.** Floors are enforced; ceilings are compiled in.
- **Datum-hash substitution.** Only inline datums are accepted.
- **Unbounded batches.** `max_claims_per_tx` (I9).

### Assumptions / out of scope

- **Funding versus leaves.** Only the root is on-chain, so the chain cannot prove that the sum of the leaves equals `allocated`. If the sponsor commits more than it funded, the last claims fail; nobody can take more than their leaf. Recipients and auditors verify the published leaf list against the root and `allocated` off-chain before relying on a campaign. The sponsor must publish the leaf list.
- **No revocation.** A created vesting position cannot be revoked (ContractsLibrary vesting has no cancel before `recovery_time`). The authority can only recover what a beneficiary leaves after `recovery_time`.
- **Contention and stale proofs.** All claims of a campaign serialise on one UTxO, and a proof goes stale when another claim changes the tree. This hurts liveness, not safety. Relayer batching and sharding (independent campaigns by key prefix) mitigate it.
- **Settings dependency.** `Claim` and `Create` read the Settings UTxO and fail if it is missing, holds more than its NFT and ada, or its `current` does not have the fee shape. A Settings authority that breaks it freezes claims until `claim_deadline`; `Sweep` does not read Settings, so sponsor funds are never stranded. This is a trust assumption on the Settings authority.
- **Forced early claims.** Claims are permissionless, so anyone can start a beneficiary's vesting clock before they want it, and with it the start of `recovery_time`. Interfaces should say so.
- **Zero fees and spam.** With a claim fee of 0, every claim still invalidates the other pending proofs; a spammer pays only network fees. The floors in Settings are the lever.
- **Script authority.** A `Script` authority is satisfied by a withdraw-0 of that script, which one transaction can share across all campaigns of the authority; the script must itself check each action it approves.
- **Sponsor-asserted totals.** `leaves`, `allocated` and `reserve` are asserted by the sponsor and cannot be checked against the tree on-chain (see above); `reserve` is only bounded below.
- **Relayer is untrusted.** If it fails, anyone can claim with a fresh proof; the leaf list is public.
- **Campaign parameters are the sponsor's.** `vesting_script_hash`, `settings_policy` and the fee ceilings are compiled into the campaign script by whoever creates it. A campaign built with a malicious vesting script, or with a Settings NFT it controls, would be a valid campaign for the validator. Frontends and relayers must accept only campaigns whose parameter tuple (equivalently, script hash) they recognise, and show the campaign's policy id to the beneficiary.
- **Extra value in the campaign output.** `Create` requires at least the funding; it does not forbid other tokens in the campaign output. Those raise its ledger minimum above `MIN_CAMPAIGN_LOVELACE`, so the last claims could fail. It only harms the sponsor's own campaign.
- **Credentials are not length-checked.** A malformed `authority` makes the sweep impossible and a malformed beneficiary makes its leaf unclaimable; both are the sponsor's own funds. A `Script` authority or beneficiary acts through a withdraw-0, which needs a registered stake credential.
- **Unbounded sponsor parameters.** `duration`, `grace` and `claim_deadline` have no ceiling; they affect only the sponsor and its beneficiaries.
- **The fee output must go to the exact address in Settings.** Settings records the fee address as `Address { payment, stake }` and the validator compares the fee output's address with it. A wallet's base address (with a stake part) never matches a Settings that records the bare key credential; the fee must go to that key's enterprise address. Found on preprod: the campaign `Create` failed script evaluation until the output used the enterprise address.
- **Every campaign has its own script hash.** The seed UTxO is a script parameter, so the reference script of §8 is per campaign: a sponsor or relayer publishes it once per campaign (a 35 ada output, recoverable by spending it).
- **Output order is a builder contract.** The vesting outputs must follow the continuation in item order. Wallets that reorder outputs break the transaction, never its safety. The reference script (§8) lives in an output of the publisher's wallet; if the wallet spends it, relayers fall back to attaching the script (8 claims at most). Publishing it to a dedicated address avoids that.
- **Time.** `now` is a bound of the validity range, not a clock (as in the library). Width is capped by `max_range_width`.
- **Minimum ada.** The `reserve` ends up with the beneficiary: the library does not protect ada beyond the schedule.
- **No stake credential** on vesting outputs in this version.
- **One leaf per beneficiary** per campaign.
- **Fees by governance.** The Settings authority can change the floors within the ceilings, with the Settings delay. Existing campaigns pay the floors in force at claim time.
- **Dependencies are preview.** ContractsLibrary 0.x is not audited and its script hashes may change between 0.x versions; MPF is a third-party library. Versions are pinned.
- **Network.** The protocol is built for preprod in this repository.

## 8. Costs (measured, 1 000 leaves, Aiken 1.1.24, stdlib v4.0.0, MPF v2.1.0 with proofs from `@aiken-lang/merkle-patricia-forestry` 1.3.1)

| Operation | Memory | CPU | Proof size |
|---|---|---|---|
| Membership check | 141 913 | 39.4 M | 558 bytes (CBOR) |
| Update (claim) | 278 726 | 78.1 M | same proof |

Per-transaction limits: 14 M memory, 10 G CPU, 16 384 bytes.

Whole `Claim` transactions on a devnet (Yaci DevKit, 1 000 leaves, `coinsPerUtxoByte` 4 310), built and submitted by the off-chain code. Size is what binds; memory and CPU stay well below their limits.

| Claims | Size, script attached | Size, script as reference script | Memory | CPU (steps) |
|---|---|---|---|---|
| 1 | 9 364 B | 1 596 B (10 %) | 0.84 M (6 %) | 295 M (3 %) |
| 4 | 11 637 B | 3 869 B (24 %) | 2.54 M (18 %) | 859 M (9 %) |
| 8 | 14 627 B (89 %) | 6 859 B (42 %) | 4.35 M (31 %) | 1 464 M (15 %) |
| 12 | does not fit | 9 564 B (58 %) | 6.54 M (47 %) | 2 198 M (22 %) |

Each claim adds about 680 bytes with the script as a reference script. Sixteen claims would take roughly 12.3 KB (75 %), under the 30 % margin the project asks for, so `MAX_CLAIMS_CEILING` is 12. Without a reference script the limit is 8 claims. Publishing the script costs a 35 ada output (min-UTxO at 4 310 lovelace per byte for a 7.8 KB script), recovered when it is spent.

Ledger minimum UTxO of the outputs the validator constrains (same devnet, 32-byte asset names, the worst case):

| Output | Minimum |
|---|---|
| Vesting position, 1 / 2 / 4 / 6 assets | 1.98 / 2.63 / 3.94 / 5.24 ada |
| Campaign output with the thread token, 1 / 4 / 8 / 16 assets | 2.20 / 4.15 / 6.76 / 11.96 ada |

The integration test `minutxo.integration.test.ts` checks that `MIN_RESERVE` covers the smallest position and `MIN_CAMPAIGN_LOVELACE` the largest campaign output.

## 9. Test obligations

Every defence in §7 has a test that makes it fail, on a real devnet: replayed claim (same batch and later batch); proof of another root; altered beneficiary or bundle; schedule out of order; one vesting output shared by two items; value below or above the bundle; unlisted token; sweep before the deadline; claim after the deadline; unbounded or too wide validity range; missing or reduced fee; fee output reused by two campaigns. To show a test is not vacuous, the defence is patched **in memory**, never by editing the source.

## 10. Open points

- Stake credential for vesting outputs (none in v1).
- Constants measured in §8: `MAX_CLAIMS_CEILING` (12), `MAX_ASSETS_PER_LEAF` (4), `MAX_CAMPAIGN_ASSETS` (4), `MIN_CAMPAIGN_LOVELACE` (5 ada) and `MIN_RESERVE` (2 ada). They were measured on a devnet with preprod's `coinsPerUtxoByte`; they are to be confirmed against preprod's protocol parameters at deployment, and `MIN_CAMPAIGN_LOVELACE` and `MIN_RESERVE` move if those parameters change.