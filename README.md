# cardano-vested-drops

Distribute a token budget to thousands of beneficiaries with a single on-chain commitment. Each beneficiary claims their own allocation into a linear vesting position of [ContractsLibrary](https://github.com/input-output-hk/contracts-library), and the sponsor pays no up-front cost per recipient.

Built for the Cardano DevX Hackathon 2026 on a project generated with [`cardano-init`](https://github.com/input-output-hk/cardano-init). Runs on **preprod only**.

## Team

**Kensho** (solo).

## What it does

A sponsor creates a **campaign**: one UTxO that holds the whole budget and a 32-byte [Merkle Patricia Forestry](https://github.com/aiken-lang/merkle-patricia-forestry) root committing to every `(beneficiary, assets)` leaf. Anyone can submit a **claim** for a leaf with its proof. The claim moves exactly that allocation into a new vesting position owned by the beneficiary, using ContractsLibrary's `linear_vesting` unmodified. Claims can be batched (up to 12 per transaction).

What this project adds on top of the library:

1. **A claim registry.** The same tree records which leaves were claimed: a claim rewrites the leaf to a "claimed" marker, so a leaf can be claimed once.
2. **A validated lock.** The library's vesting does not check its lock on-chain. The campaign validator does: the position a claim creates must carry exactly the datum and value the leaf prescribes.
3. **A fee floor.** Creating a campaign and claiming a leaf each pay a small fixed fee in lovelace, read from a governed ContractsLibrary Settings UTxO and bounded by ceilings compiled into the validator. No percentage of the amount distributed.

The vesting schedule is relative to the claim (a late claimer starts late). After `claim_deadline` the authority sweeps whatever was not claimed.

Full protocol, threat model and measurements: [`spec/vested-drops.md`](spec/vested-drops.md).

## Preprod deployment

Recorded in [`off-chain/deployment/preprod.json`](off-chain/deployment/preprod.json).

| Item | Value |
|---|---|
| Settings (ContractsLibrary) policy ID | `2a8520c91f4b12cd7338c79404afde150bcdfabb6b8703d9fd7abbaa` |
| Settings address | `addr_test1wq4g2gxfra939ntn8rregp90mc2shn06hd4cwq7el4ath2swf48vx` |
| Fees | 2 ada per campaign, 0.5 ada per claim (ceilings 10 and 2 ada) |
| Demo campaign policy ID (= `campaign` script hash) | `705bbde148b1b8373e0145cf8726040acaaf73ae2f17dd6ba7c55292` |
| Demo campaign address | `addr_test1wpc9h00pfzcmsde7q9zulpexqs9v4tmn4ch30htt5lz49ys2r0342` |
| Vesting address (ContractsLibrary `linear_vesting`) | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` |
| Vesting script hash | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` |
| Test token `VDROP` policy ID (native script) | `17f574c2fdf390f2bfd1b0cec0b5d42419684ed6ad81db864eae338f` |

Transactions of the demo run:

| Step | Transaction |
|---|---|
| Settings launch | `3e9e82437cd282560ddde656adc95c85645a591adff2577ef111fabbe0236a3e` |
| `VDROP` mint | `87f2a636cdd24ff8549f79ed52b366029cc0515346dcfac6c484574d180040fa` |
| Campaign creation (3 leaves, 10-day claim window) | `47245bc9a3f2a2c0d4f888a4ccd53b9e79ae4de5ce9f4f138d1000ad2bd48702` |
| Reference script for the campaign | `e0567720cd74c6f44bf6a2d74cc24cce0057c4097e3e0cfd1d2a13cab32edd18` |
| Batched claim of all 3 leaves (2,204 bytes) | the three resulting positions sit at the vesting address above |

The campaign script hash depends on its seed UTxO, so each campaign has its own address and its own reference script. The demo campaign's claim deadline is 2026-12-20 16:58 UTC.

## Measured budget

Devnet (Yaci), tree of 1,000 leaves, `coinsPerUtxoByte` 4,310. Limits per transaction: 16,384 bytes, 14 M memory, 10 G CPU.

| Claims per tx | Size, script attached | Size, reference script | Memory | CPU |
|---|---|---|---|---|
| 1 | 9,364 B | 1,596 B (10 %) | 6 % | 3 % |
| 4 | 11,637 B | 3,869 B (24 %) | 18 % | 9 % |
| 8 | 14,627 B (89 %) | 6,859 B (42 %) | 31 % | 15 % |
| 12 | does not fit | 9,564 B (58 %) | 47 % | 22 % |

`max_claims_ceiling` is 12, which keeps at least 30 % margin. Minimum-ada figures were measured against the devnet ledger and have not yet been re-measured with preprod's parameters.

## Run it

Requirements: [`just`](https://just.systems), [Aiken](https://aiken-lang.org) v1.1.24, Node 22+, Docker (for the Yaci DevKit devnet).

`off-chain/`, `relayer/` and `frontend/` are npm workspaces: `just install` (also run by every recipe that needs it) does a single `npm install` at the root.

```bash
just build    # on-chain build (writes blueprint/plutus.json), then off-chain
just test     # Aiken tests, then off-chain tests, then the end-to-end tests on an ephemeral devnet
just clean    # remove build artifacts
```

`just test` starts its own throwaway devnet, so `INDEXER_URL` in the root `.env` must be empty. On that devnet it also runs the claim app in a real browser (Chrome): the page, the relayer and the chain are real, and the wallet is a CIP-30 stand-in that signs with a `MeshWallet`. It skips itself when there is no Chrome. Optionally, `just -f devnet/Justfile dev` runs a persistent devnet and writes its connection details into `.env`.

Against preprod, the off-chain code reads `DEMETER_API_KEY` ([Demeter](https://demeter.run)) from `off-chain/.env`, which is git-ignored. Preprod deployment is staged and records its state:

```bash
just -f off-chain/Justfile deploy settings|token|campaign|refscript|claim [--dry]
```

## Layout

```
on-chain/    Aiken: `campaign` multivalidator (mint Create/Close, spend Claim/Sweep)
off-chain/   MeshJS: campaign bindings, MPF tree helpers, deployment script, tests
relayer/     Hono service: campaign state from the chain, claim plans, read-only chain proxy
devnet/      Yaci DevKit
blueprint/   CIP-57 blueprint (build artifact, produced by `just build`)
spec/        Protocol specification
```

## Security

The validator went through two internal reviews, and every defence has a negative test (about 90 unit checks plus end-to-end rejection cases on a real devnet). The tests were checked against single-defence mutations: none survived. Findings, fixes and the assumptions left documented are in [`spec/vested-drops.md`](spec/vested-drops.md) §7. Not covered: vesting positions whose beneficiary is a script, and trees with a single leaf or none.

## Risks

- ContractsLibrary and the Aiken MPF library are previews and unaudited; script hashes may change in any 0.x release. Versions are pinned.
- This project has not been audited. It runs on preprod only and must not be used with real funds.
- A claim cannot be reverted and a created vesting position cannot be revoked.
- Whatever is not claimed before the deadline is swept back to the sponsor.
- Fees are not refunded.
- Claims serialise on one campaign UTxO; proofs go stale when another claim changes the tree. Anyone can claim by hand with a current proof.

## Status

Done: spec, validator and tests, MeshJS bindings, end-to-end tests on devnet, preprod deployment with a demo campaign and a batched claim, and the relayer (below).

Done: the claim frontend (`frontend/`, run with `just frontend`): wallet connection, campaign screens and the claim itself, which verifies the relayer's plan before signing. A claim was signed with a real wallet on preprod, and the browser E2E covers it on devnet.

Not done yet: profitability pitch PDF.

## Relayer

A read-only service specified in [`spec/api.md`](spec/api.md). It never signs and holds no wallet: it keeps each campaign's allocation tree in sync with the chain, answers the claim plan for a beneficiary, and forwards a fixed allowlist of read requests to the chain provider so that the provider's key never reaches a browser. If it is down, anyone can still claim by hand with a current proof.

- State is derived from the chain, not stored. A campaign whose chain state cannot be reconciled with its tree is reported `out-of-sync` and no plan is served for it. The validator does not limit the outputs of a transaction, so only vesting outputs that follow the campaign continuation and reproduce its root are counted; extra outputs cannot freeze a campaign.
- `GET /v1/health`, `/v1/campaigns`, `/v1/campaigns/{policyId}`, `.../allocations`, `.../claim-plan`, and `GET /v1/chain/*` (ten allowlisted provider routes, each segment validated, the query rebuilt, nothing of the client's headers forwarded, redirects not followed, answers limited to 200 or 404 JSON of at most 5 MB).
- Per-client rate limit; the client is the socket address, and `X-Forwarded-For` is read only with `TRUSTED_PROXY=1`. Cross-origin reads for one configured origin. The request log holds method, path and status only.
- Configuration is validated at start and never printed. Copy `relayer/.env.example` to `relayer/.env` (git-ignored), set `DEMETER_API_KEY`, put one `<policy id>.json` per campaign in `relayer/campaigns/`, then:

```
just -f relayer/Justfile start    # serves on 127.0.0.1:8787
just -f relayer/Justfile test     # 256 tests; the preprod smoke runs when DEMETER_API_KEY is set
```

Known limits: preprod only; the state is rebuilt from the chain at each start; the chain proxy shares the rate limit of the other routes.

## Third-party components

| Component | Use | License |
|---|---|---|
| [`cardano-init`](https://github.com/input-output-hk/cardano-init) 0.6.1 | Project scaffold | Apache-2.0 |
| [`contracts-library-aiken`](https://github.com/input-output-hk/contracts-library) v0.2.0 | `linear_vesting` and Settings, used unmodified | Apache-2.0 |
| [`@contracts-library/meshjs`](https://github.com/input-output-hk/contracts-library) 0.2.0 | Off-chain builders for the library | Apache-2.0 |
| [`aiken-lang/stdlib`](https://github.com/aiken-lang/stdlib) v4.0.0 | Aiken standard library | Apache-2.0 |
| [`aiken-lang/merkle-patricia-forestry`](https://github.com/aiken-lang/merkle-patricia-forestry) v2.1.0 and `@aiken-lang/merkle-patricia-forestry` 1.3.1 | On-chain and off-chain proofs | MPL-2.0 |
| [`@meshsdk/core`](https://meshjs.dev) 2.0.1, `blake2b` 2.1.4 | Transaction building, hashing | see packages |
| [Yaci DevKit](https://devkit.yaci.xyz) | Local devnet | see project |
| [Hono](https://hono.dev) 5.0.1, `@hono/node-server` 2.1.11 | Relayer HTTP server | MIT |
| [Demeter](https://demeter.run) | Preprod provider | service |

Design reference only, no code taken: [`colll78/airdrop-linked-list`](https://github.com/colll78/airdrop-linked-list), a linked-list approach to tracking claimed airdrops, which this project replaces with a tree update.

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
