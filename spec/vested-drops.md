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
- **Relayer** (off-chain): keeps the tree, serves fresh proofs and batches claims. Not trusted; anyone can claim without it.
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
| `max_range_width` | `Int` (ms) | Maximum width of a claim's validity range. Must be `> 0`. |
| `reserve` | `Int` (lovelace) | Ada added to every vesting position, on top of the leaf's bundle. |
| `allocated` | `List<VestedAsset>` | Total of all leaf bundles, strictly ascending by `(policy_id, asset_name)`, every total `>= 0`. |
| `leaves` | `Int` | Number of leaves in the tree. Must be `>= 1`. |
| `max_claims_per_tx` | `Int` | Upper bound on claims per transaction. Must be `>= 1`. |

`VestedAsset` is the library type `{ policy, name, total }`.

### 3.3 Leaves

- **Key**: one byte for the credential kind (`0x00` key, `0x01` script) followed by its 28-byte hash. A beneficiary appears at most once per campaign; allocations to the same credential are merged off-chain. (MPF hashes the key itself to place it in the tree.)
- **Value**: `blake2b_256(serialise(bundle))`, where `bundle` is the leaf's `List<VestedAsset>`: strictly ascending, non-negative totals, at most `MAX_ASSETS_PER_LEAF` entries.
- **Claimed marker**: the single byte `0x00`. It can never equal a 32-byte hash, and no transition leaves it.

### 3.4 Redeemers

| Purpose | Redeemer | Action |
|---|---|---|
| Spend | `Claim(List<ClaimItem>)` | Move the listed leaves' allocations into new vesting positions. |
| Spend | `Sweep` | Authority recovers the remainder after `claim_deadline`. |
| Mint | `Create` | Mint the thread NFT into a fresh campaign UTxO. |
| Mint | `Close` | Burn the thread NFT (the mint side of `Sweep`). |

`ClaimItem = { beneficiary: Credential, bundle: List<VestedAsset>, proof: Proof, out_ix: Int }`, where `out_ix` locates the vesting output created for this item.

### 3.5 Settings datum

Read from the Settings UTxO's `current` value: `{ creation_fee: Int, claim_fee: Int, fee_address: Address }`, with `0 <= creation_fee <= max_creation_fee` and `0 <= claim_fee <= max_claim_fee`. A value outside the ceilings is treated as the ceiling.

## 4. Action set

### 4.1 Create

| | |
|---|---|
| **Inputs** | `seed_utxo`; sponsor funding UTxOs. |
| **Mint** | Exactly one thread NFT (`token_name`) under the campaign policy, redeemer `Create`. |
| **Outputs** | One **campaign output** at the campaign script address carrying the NFT, an inline `CampaignDatum`, no reference script, and a value covering `allocated` plus `leaves × reserve` lovelace plus min-UTxO. One **creation fee output** (§5). |
| **Reference inputs** | The Settings UTxO. |
| **Authorization** | `authority`. |
| **Constraints** | The datum is well-formed (§3.2); `allocated` is a valid bundle; `claim_deadline` is later than the upper bound of the creating transaction's validity range; the value covers the funding above. |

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

For each item, with `S = upper` (the validity range's upper bound):

1. **Leaf.** `key = kind(beneficiary) ++ hash(beneficiary)`; `value = blake2b_256(serialise(bundle))`. The bundle is strictly ascending with non-negative totals.
2. **Registry update.** The root moves from the item's input root to the next root by `update(key, proof, value, 0x00)`. Items are applied in list order, each starting from the root the previous one produced.
3. **Vesting output** at index `out_ix`: address = the `vesting_script_hash` script (no stake credential), inline datum
   `VestingDatum { beneficiary, locker: authority, vesting: bundle, start_time: S, end_time: S + duration, recovery_time: S + duration + grace }`,
   value = `bundle` plus `reserve` lovelace, nothing else, no reference script.
4. **Distinct outputs.** No two items use the same `out_ix`.

The **campaign continuation** is at the same full address, carries the NFT, has the same datum except `root`, which equals the last updated root, no reference script, and its value equals the input value **minus** exactly the sum over items of `bundle` and `reserve`.

### 4.3 Sweep

| | |
|---|---|
| **Inputs** | The campaign UTxO. |
| **Mint** | Burn of the thread NFT, redeemer `Close`. |
| **Outputs** | None required at the campaign address: the remainder flows to the authority. |
| **Validity range** | Lower bound finite and `lower > claim_deadline`. |
| **Authorization** | `authority`. |

## 5. Fees

- **Creation fee**: an output at `fee_address` with at least `creation_fee` lovelace and the inline datum `FeeTag { campaign: token_name }`.
- **Claim fee**: in a `Claim`, the outputs at `fee_address` whose inline datum is `FeeTag { campaign: token_name }` carry together at least `claim_fee × length(items)` lovelace.
- The tag binds a fee output to one campaign. Two campaigns spent in the same transaction (for example two shards) cannot share one fee output.
- Fees are not refundable. They are paid by the submitter, not taken from the campaign.

## 6. Invariants

- **I1 — Conservation.** Every unit that leaves a campaign UTxO under `Claim` lands in exactly one vesting output for exactly one leaf (bundle plus reserve). Under `Sweep` it goes to the authority, only after the deadline.
- **I2 — Single claim.** A leaf moves from its allocation commitment to the claimed marker and never back. A second claim of the same leaf fails the update check.
- **I3 — Beneficiary binding.** The vesting output's `beneficiary` equals the credential encoded in the leaf's key. The submitter has no influence on it.
- **I4 — Schedule integrity.** `start_time < end_time < recovery_time` always (`duration > 0`, `grace > 0`), and `start_time` is never earlier than the real time of inclusion.
- **I5 — One output per claim.** Each claim item has its own vesting output; a single output never satisfies two items, even for identical leaves in one batch.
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
- **Double satisfaction.** Distinct output per item (I5); fee outputs tagged per campaign (§5); the same pattern ContractsLibrary applies to vesting continuations.
- **Early release and stuck positions.** `start` is the validity upper bound; `duration` and `grace` are positive, so every position is claimable and recoverable. The library's lock is not validated on-chain; ours is.
- **Premature sweep and late claims.** Window checks on the validity range (I7).
- **Fee evasion and fee inflation.** Floors are enforced; ceilings are compiled in.
- **Datum-hash substitution.** Only inline datums are accepted.
- **Unbounded batches.** `max_claims_per_tx` (I9).

### Assumptions / out of scope

- **Funding versus leaves.** Only the root is on-chain, so the chain cannot prove that the sum of the leaves equals `allocated`. If the sponsor commits more than it funded, the last claims fail; nobody can take more than their leaf. Recipients and auditors verify the published leaf list against the root and `allocated` off-chain before relying on a campaign. The sponsor must publish the leaf list.
- **No revocation.** A created vesting position cannot be revoked (ContractsLibrary vesting has no cancel before `recovery_time`). The authority can only recover what a beneficiary leaves after `recovery_time`.
- **Contention and stale proofs.** All claims of a campaign serialise on one UTxO, and a proof goes stale when another claim changes the tree. This hurts liveness, not safety. Relayer batching and sharding (independent campaigns by key prefix) mitigate it.
- **Relayer is untrusted.** If it fails, anyone can claim with a fresh proof; the leaf list is public.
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

Per-transaction limits: 14 M memory, 10 G CPU, 16 384 bytes. One claim's registry update is about 2 % of the memory budget. The practical batch size is bounded by transaction size and the rest of the validator, and is set by measurement (not yet measured).

## 9. Test obligations

Every defence in §7 has a test that makes it fail, on a real devnet: replayed claim (same batch and later batch); proof of another root; altered beneficiary or bundle; schedule out of order; one vesting output shared by two items; value below or above the bundle; unlisted token; sweep before the deadline; claim after the deadline; unbounded or too wide validity range; missing or reduced fee; fee output reused by two campaigns. To show a test is not vacuous, the defence is patched **in memory**, never by editing the source.

## 10. Open points

- Stake credential for vesting outputs (none in v1).
- `max_claims_per_tx` and `MAX_ASSETS_PER_LEAF` values, set after measuring on devnet and preprod.
- Publication format for the leaf list.
- Whether the Settings value uses the library's typed variant or the generic one.
