# Relayer API — Specification

> Status: Draft · Version: `v1` (registration and deployment added 2026-12-10) · This document defines the HTTP contract between the **relayer** and any client, in particular the claim frontend. The relayer and the frontend are correct insofar as they match this document and the fixtures in [`api-fixtures/`](api-fixtures/), not insofar as they match each other.

## 1. Purpose and trust

The relayer keeps the allocation tree of each campaign, serves the proofs a claim needs, and forwards read requests to the chain provider so that the provider's key never reaches a browser. Its one write is the registration of a campaign's leaves (`POST /v1/campaigns`), which it keeps only after checking them against the chain (§4, §7): a registration gives nobody more than the chain already does.

- It **never signs** and holds no wallet. The claimer builds the transaction, signs it with their own wallet and submits it through that wallet.
- It is **not trusted**. Everything it returns that matters for a claim can be checked by the client (§6), and the validator enforces the rest on-chain: a wrong proof, address or amount makes the transaction fail, never move funds elsewhere.
- Anyone can claim without it: the proofs it serves are computable from the leaf list the sponsor publishes.

## 2. Conventions

| Topic | Rule |
|---|---|
| Base path | `/v1`. A breaking change gets a new prefix. |
| Format | JSON, UTF-8, `Content-Type: application/json`. Every endpoint is `GET` except `POST /v1/campaigns`. |
| Amounts | Decimal **strings** (`"2000000"`), never JSON numbers. Lovelace and token quantities alike. |
| Bytes | Lowercase **hex** strings, no `0x`. Hashes, policy IDs, asset names (empty string allowed), CBOR. |
| Times | Integers, **milliseconds** since the POSIX epoch (UTC). Durations in milliseconds. |
| Counts and indexes | JSON integers. |
| Credentials | `key:<56 hex>` or `script:<56 hex>`. |
| Addresses | Bech32, preprod (`addr_test1…`). |
| Errors | Status code plus `{ "error": { "code": "…", "message": "…" } }`. `code` is a stable upper-case identifier; `message` is human-readable and generic (no URLs, keys, stack traces or provider details). |
| Unknown fields | Clients ignore unknown fields; the relayer never removes or changes the meaning of a field within `v1`. |

## 3. Types

```
OutRef      { txHash: hex, outputIndex: int }
Asset       { policy: hex, name: hex, total: amount }          // a native asset, never ada
Balance     { lovelace: amount, assets: Asset[] }
Utxo        { input: OutRef,
              output: { address, amount: { unit, quantity: amount }[],
                        plutusData?: hex /* inline datum, CBOR */, scriptHash?: hex } }
                                                               // the shape Mesh providers return
Deps        { vestingScriptHash: hex, settingsPolicy: hex, settingsTokenName: hex,
              maxCreationFee: amount, maxClaimFee: amount }    // validator parameters other than the ref
CampaignRef { tokenName: hex, seed: OutRef }
Status      "open" | "closed" | "swept" | "out-of-sync"
ProofStep   { type: "branch", skip: int, neighbors: hex }
            | { type: "fork", skip: int, neighbor: { nibble: int, prefix: hex, root: hex } }
            | { type: "leaf", skip: int, neighbor: { key: hex, value: hex } }
```

`unit` in `Utxo.output.amount` is `"lovelace"` or `policy ‖ name` in hex. `ProofStep` is the JSON the MPF library produces.

`Datum` is the campaign datum of [`vested-drops.md`](vested-drops.md) §3.2, decoded:

```
Datum { root: hex, authority: Credential, durationMs: int, graceMs: int, claimDeadlineMs: int,
        maxRangeWidthMs: int, reserve: amount, allocated: Asset[], leaves: int, maxClaimsPerTx: int }
```

`Settings` carries the fee floors read from the ContractsLibrary Settings UTxO and the fee address:
`{ creationFee: amount, claimFee: amount, feeAddress: address }`.

`Summary` is what lists show:

```
Summary { policyId: hex, address, status: Status, claimDeadlineMs: int,
          leavesTotal: int, leavesClaimed: int, balance: Balance }
```

### Campaign status

Computed by the relayer from the chain and its clock; exactly one value.

| `status` | Meaning |
|---|---|
| `open` | Before `claimDeadlineMs`, and the campaign UTxO exists. Claims are accepted. |
| `closed` | The deadline passed and the campaign UTxO still exists (not swept yet). |
| `swept` | The thread token was burned and the remainder returned to the authority. |
| `out-of-sync` | The campaign root on-chain does not match the relayer's tree. No proofs are served (§5). |

## 4. Endpoints

### `GET /v1/health`

`{ status: "ok" | "degraded", network: "preprod", chain: "proxy" | "koios", tipSlot: int, nowMs: int }`. `degraded` when the provider is unreachable. `chain` is the API of the relayer's provider, which `GET /v1/chain/{path}` below speaks and so decides which requests a browser builds for it: `proxy` is Blockfrost-compatible (Demeter, Blockfrost), `koios` is Koios. Fixture: `health.json`.

### `GET /v1/campaigns`

`{ campaigns: Summary[], totalCampaigns: int, limit: int, offset: int }`: one page of the campaigns the operator curates, in ascending policy ID order. Query, each parameter at most once, anything else in the query ignored:

| Parameter | Meaning | Default | Allowed |
|---|---|---|---|
| `limit` | campaigns in the page | 20 | integer 1 to 50 |
| `offset` | campaigns to skip | 0 | integer 0 to 1000000 |
| `q` | search text | none | up to 64 printable ASCII characters |

`q` (blanks at both ends dropped, case ignored) keeps the campaigns whose policy ID contains it or whose distributed assets have a name that contains it. `totalCampaigns` counts the campaigns that match, not those in the page. The order and the search come from the campaign files, so only the campaigns of the page are read from the chain. A value outside the table, a repeated parameter or an unreadable `q` is `BAD_REQUEST` (400); an `offset` past the end is an empty page. Fixture: `campaigns.json`.

### `POST /v1/campaigns`

Registers a campaign a sponsor just created, so the relayer can serve its proofs. The body is the campaign file, the same JSON the operator puts in `relayer/campaigns/` (`Content-Type: application/json`, at most 64 KiB, at most `limits.maxLeaves` leaves):

```
{ ref: CampaignRef,
  deps: { vestingScriptHash, settingsPolicy, settingsTokenName, maxCreationFee, maxClaimFee },
  scriptRef?: OutRef,
  leaves: { beneficiary: Credential, bundle: Asset[] }[] }
```

The relayer keeps the file only if **all** of these hold: the body parses against this schema and no field is unknown; `deps` are those of `GET /v1/deployment` (a campaign built on other Settings or another vesting script is not served); the campaign UTxO exists on the chain at the address `ref` and `deps` give, and the root it holds is the root of these leaves. A registered campaign is reachable by its policy ID but is **not** in `GET /v1/campaigns`, which lists only the campaigns the operator curates.

Answers the `Summary` of the campaign (status `200`), also when it was already registered: registering twice changes nothing. A client that has just seen its creating transaction confirmed may get `CAMPAIGN_MISMATCH` while the provider catches up, and retries after a short wait. Errors: `BAD_REQUEST` (400, malformed body, unknown field, no leaves, a repeated beneficiary, more leaves than allowed), `PAYLOAD_TOO_LARGE` (413), `CAMPAIGN_MISMATCH` (422), `REGISTRY_FULL` (503), `RATE_LIMITED` (429, a lower limit than the reads: each registration reads the chain), `UPSTREAM_UNAVAILABLE` (502). Fixture of the answer: an element of `campaigns.json`; of the error: `error-campaign-mismatch.json`.

### `GET /v1/deployment`

What a client needs to build a campaign of this deployment: the validator parameters other than the reference, the Settings UTxO with its fees, and the limits of a registration.

```
{ deps: Deps,
  settings: Settings & { utxo: Utxo },
  vestingAddress: address,
  limits: { maxLeaves: int } }
```

Absent (`404 NOT_FOUND`, like `POST /v1/campaigns`) when the relayer has no deployment to take registrations for. Fixture: `deployment.json`.

### `GET /v1/campaigns/{policyId}`

Summary plus everything a client needs to recompute the scripts and show the campaign:

```
Summary & { ref: CampaignRef, deps: Deps, datum: Datum, settings: Settings,
            vestingAddress: address, scriptRef: OutRef | null }
```

`datum` is absent from the response when `status` is `swept`. Fixture: `campaign.json`. Errors: `CAMPAIGN_NOT_FOUND` (404).

### `GET /v1/campaigns/{policyId}/allocations/{credential}`

The allocation of one beneficiary: `{ policyId, beneficiary: Credential, bundle: Asset[], claimed: bool }`. There is deliberately no endpoint that lists all leaves. Fixtures: `allocation.json`, `allocation-claimed.json`. Errors: `CAMPAIGN_NOT_FOUND`, `ALLOCATION_NOT_FOUND` (404), `BAD_REQUEST` (400, malformed credential), `TREE_OUT_OF_SYNC` (503: whether a leaf was claimed cannot be told while the campaign is out of sync).

### `GET /v1/campaigns/{policyId}/claim-plan?beneficiary={credential}[&beneficiary=…]`

One to `maxClaimsPerTx` (12) beneficiaries, each at most once. Returns a **single atomic snapshot** of everything `CampaignContract.claim` needs, so the proofs and the UTxO they were computed against cannot disagree:

```
{ policyId, address, ref: CampaignRef, deps: Deps,
  root: hex,              // the root in `utxo`'s datum; proofs are valid against it
  nextRoot: hex,          // the root after all `items` are claimed
  utxo: Utxo, datum: Datum,
  settings: Settings & { utxo: Utxo },
  scriptUtxo: Utxo | null,   // the reference script output, if the campaign has one
  items: { beneficiary: Credential, bundle: Asset[], proof: ProofStep[] }[] }
```

`items` follow the order of the request and are **sequential**: the proof of item *k* is valid against the root left by items *0 … k-1* (the on-chain validator folds the claims in order). Fixture: `claim-plan.json`.

Errors: `CAMPAIGN_NOT_FOUND` (404), `ALLOCATION_NOT_FOUND` (404), `ALLOCATION_ALREADY_CLAIMED` (409), `CAMPAIGN_NOT_OPEN` (409, status is not `open`), `TREE_OUT_OF_SYNC` (503), `BAD_REQUEST` (400: none, repeated or more than 12 beneficiaries, malformed credential).

### `GET /v1/positions/{beneficiary}`

The vesting positions of one beneficiary, across every campaign of the deployment (they all pay to the one vesting address). `{beneficiary}` is a payment-key hash, 56 lowercase hex characters: the credential of a wallet, not a `key:` credential. Query, each parameter at most once, anything else in the query ignored:

| Parameter | Meaning | Default | Allowed |
|---|---|---|---|
| `limit` | positions in the page | 50 | integer 1 to 50 |
| `offset` | positions to skip | 0 | integer 0 to 1000 |

A path or a value outside this, or a repeated parameter, is `BAD_REQUEST` (400) and the chain is not read. `total` counts all the positions found for the beneficiary, not those in the page; an `offset` past the end is an empty page.

```
{ positions: Position[], total: int, limit: int, offset: int, truncated: bool }
Position { utxo: OutRef,
           value: { unit, quantity: amount }[],               // what the output holds: ada and the vesting assets
           vesting: { unit, total: amount }[],                // what the schedule releases; `unit` is `"lovelace"` or `policy ‖ name`
           beneficiary: { kind: "key" | "script", hash: hex }, // who may withdraw; `script` has no withdraw in this client
           locker: { kind: "key" | "script", hash: hex },     // who locked it; may recover it after `recoveryMs`
           startMs: int, endMs: int, recoveryMs: int }
```

The server returns what the chain says and nothing computed from the time: how much has unlocked, what is still locked and what can be withdrawn depend on the clock, so the client works them out (`withdrawable` of the off-chain package). That is also what keeps the answer the same for everyone and cacheable.

- **Order**: ascending `recoveryMs` (the most urgent first), ties by `txHash`, then `outputIndex` as a number; fixed by the server so that a page of the client is stable.
- **Which outputs**: the unspent outputs at the vesting address (one per distinct `vestingScriptHash` among the campaigns the relayer holds; with no campaign, nothing is read and the answer is empty) whose inline datum is a vesting datum with this beneficiary. Outputs with no datum or a datum of another shape are not positions and are left out. Everything is listed, including positions fully unlocked or past their recovery date.
- **Limits**: the relayer reads at most 1000 outputs of the vesting address (in `txHash`, `outputIndex` order) and lists the positions among them. `truncated` is `true` if that read left outputs out, or if the address holds 1000 outputs or more (a provider that cuts its own list at the limit looks the same as one that has exactly that many); then `total` counts only what was read, and an empty page with `truncated: true` means "not seen", not "none". Anyone can send outputs to a script address, so the 1000 can be filled by others; paging reaches every position among those read, but not one beyond them.
- **Script beneficiaries**: positions are matched by the hash alone, so a position whose beneficiary is a script is listed too, with `beneficiary.kind` `"script"`. A wallet's payment-key hash is not a script hash, so asking with a wallet's hash finds key beneficiaries; a client shows a `script` position without a withdraw action, because withdrawing needs that script's authorisation, which this API does not model.
- **Freshness**: the relayer reads the outputs of the vesting address at most once in 10 seconds, whoever asks and whatever hash they ask for (so a flood of different hashes costs the provider one read), so a position that was just withdrawn may still be listed for up to 10 seconds. If the provider fails, the failure is also kept for 2 seconds, so a slow provider is not asked again by every request. A client waits for its own transaction by asking again until the output it spent is gone or its value changed, and never shows a withdrawal as confirmed before that.

Fixture: `positions.json`. Errors: `BAD_REQUEST` (400), `UPSTREAM_UNAVAILABLE` (502).

### `/v1/chain/{path}`

A read-only proxy to the chain provider's API, so a browser can use Mesh's provider without holding a key. Which API it speaks is `chain` of `GET /v1/health`. Only the routes below pass; anything else answers `ROUTE_NOT_ALLOWED` (403). Every request to the provider is rebuilt from the values that passed, never forwarded as it came, and the client's headers do not travel. Responses are the provider's, unchanged. Upstream failures answer `UPSTREAM_UNAVAILABLE` (502) without revealing the provider URL.

**`chain: "proxy"`**, only `GET`: a `POST` answers `ROUTE_NOT_ALLOWED`, and a `404` of the provider (an address with nothing on it) comes back as it is. Initial allowlist (to be confirmed by measurement when the claim is built end to end):
`addresses/{address}/utxos`, `txs/{hash}`, `txs/{hash}/utxos`, `epochs/latest/parameters`, `epochs/{n}/parameters`, `blocks/latest`, `blocks/{hash}`, `assets/{unit}`, `assets/{unit}/addresses`, `accounts/{stake}`.

**`chain: "koios"`**, measured by building a campaign through Mesh's Koios provider. Koios answers its browser preflight but sends no `Access-Control-Allow-Origin` on the real answers, so a browser cannot read it directly: this proxy is the way in, and it needs no key from the client or, for the public API, from the operator.

| Method and path | Request |
|---|---|
| `GET tip` | no query |
| `GET epoch_params` | query `_epoch_no={n}` and nothing else |
| `POST address_info` | body `{ "_addresses": [address] }`, one preprod address |
| `POST tx_info` | body `{ "_tx_hashes": [hash] }`, one hash, and optionally `_assets`, `_scripts`, `_bytecode` as booleans |

Only a `200` comes back: Koios answers an address with nothing on it with an empty list, so there is no `404` to pass. A `POST` carries `Content-Type: application/json` (otherwise `BAD_REQUEST`), at most 1 KiB (`PAYLOAD_TOO_LARGE`, 413), no query, and no field beyond those of its row (`BAD_REQUEST`, 400).

The proxy has no cache and no cap on concurrent requests to the provider; the only brake is the per-client rate limit.

Transactions are **not** submitted through the relayer: the claimer's wallet submits them.

## 5. Errors

| HTTP | `code` | When |
|---|---|---|
| 400 | `BAD_REQUEST` | Malformed path or query. |
| 403 | `ROUTE_NOT_ALLOWED` | `/v1/chain` path outside the allowlist. |
| 404 | `NOT_FOUND` | Unknown route. |
| 404 | `CAMPAIGN_NOT_FOUND` | Unknown policy ID. |
| 404 | `ALLOCATION_NOT_FOUND` | The credential is not a leaf of the campaign. |
| 409 | `ALLOCATION_ALREADY_CLAIMED` | The leaf was already claimed. |
| 409 | `CAMPAIGN_NOT_OPEN` | A claim plan was requested for a campaign that is not `open`. |
| 413 | `PAYLOAD_TOO_LARGE` | A registration body over the limit, or a `/v1/chain` POST over 1 KiB. |
| 422 | `CAMPAIGN_MISMATCH` | A registration whose campaign is not on the chain as the file says: not found, another root, or built on other parameters than the deployment's. |
| 429 | `RATE_LIMITED` | Too many requests from one client. |
| 500 | `INTERNAL_ERROR` | An unexpected failure of the relayer. The body is always the generic one; the cause is only in the relayer's log. |
| 502 | `UPSTREAM_UNAVAILABLE` | The chain provider failed. |
| 503 | `REGISTRY_FULL` | The relayer already holds as many registered campaigns as it takes. |
| 503 | `TREE_OUT_OF_SYNC` | The relayer's tree does not match the campaign on-chain. The relayer never serves a proof it cannot tie to the chain; a retry after a short wait usually resolves it. |

Fixtures: `error-not-found.json`, `error-out-of-sync.json`.

## 6. What a client must check

A client treats the relayer as an untrusted source and, before asking the user to sign:

1. Recomputes the policy ID and address from `ref` and `deps` with the campaign blueprint, and requires them to equal `policyId`, `address` and `utxo.output.address`, and the thread token (`policyId ‖ ref.tokenName`) to be in `utxo.output.amount`.
2. Requires `datum.root` to equal `root`, and the datum encoded in `utxo.output.plutusData` to carry the same root.
3. Parses every response against a schema (types and conventions of §2 and §3) and rejects anything that does not fit.
4. Never shows a claim as confirmed until the transaction is seen on the chain.

Item 1 makes a relayer that lies about the campaign detectable; the validator makes one that lies about proofs or amounts harmless.

## 7. Operational rules

- No endpoint signs or accepts a secret. The only write is `POST /v1/campaigns`, and what it keeps is a leaf list that was verified against the chain, in a directory apart from the curated campaigns, with a cap on how many it holds. The provider key lives only in the relayer's environment.
- Rate limiting per client address on every route; limits are configuration, the `RATE_LIMITED` response is the contract.
- Error bodies and logs never contain keys, provider URLs or raw upstream errors.
- The relayer derives which leaves were claimed from the chain (the campaign root and the claims seen at its address), not from a store of its own. If it cannot tie its tree to the on-chain root, the campaign is `out-of-sync`.

## 8. Fixtures and conformance

[`api-fixtures/`](api-fixtures/) holds one example response per endpoint and error. They are real, not hand-written: the claim plan contains proofs that verify against its root and chain into `nextRoot`, and the campaign UTxO's datum is the datum of the plan. The campaign identifiers (reference, policy ID, address, reference script) are those of the preprod demo campaign; allocations, amounts, the tree and the UTxO are illustrative.

| Fixture | Endpoint |
|---|---|
| `health.json` | `GET /v1/health` |
| `campaigns.json` | `GET /v1/campaigns` |
| `campaign.json` | `GET /v1/campaigns/{policyId}` |
| `allocation.json`, `allocation-claimed.json` | `GET …/allocations/{credential}` |
| `claim-plan.json` | `GET …/claim-plan` |
| `positions.json` | `GET /v1/positions/{beneficiary}` |
| `deployment.json` | `GET /v1/deployment` |
| `error-not-found.json`, `error-out-of-sync.json`, `error-campaign-mismatch.json` | error bodies |

An implementation conforms when every response it can produce for these cases has the structure and value rules of these fixtures. The package `off-chain` tests the fixtures themselves (conventions, proof chain, script recomputation); the relayer tests that its responses match them, and the frontend that it parses them.
