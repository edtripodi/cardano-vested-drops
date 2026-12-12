# Technical notes

Back to the [README](../README.md). The protocol itself is in [`spec/vested-drops.md`](../spec/vested-drops.md) and the relayer API in [`spec/api.md`](../spec/api.md).

## Layout

```
on-chain/    Aiken: `campaign` multivalidator (mint Create/Close, spend Claim/Sweep)
off-chain/   MeshJS: campaign bindings, MPF tree helpers, deployment script, tests
relayer/     Hono service: campaign state from the chain, claim plans, read-only chain proxy
frontend/    Vite + React claim app
devnet/      Yaci DevKit
blueprint/   CIP-57 blueprint (committed; `just build` rewrites it, `just check-blueprint` checks it)
spec/        Protocol specification
guides/      Preprod and technical notes
```

`off-chain/`, `relayer/` and `frontend/` are npm workspaces: `just install` (also run by every recipe that needs it) does a single `npm install` at the root.

## Security reviews and tests

The validator went through three internal reviews, and every defence has a negative test (about 100 unit checks plus end-to-end rejection cases on a real devnet). The tests were checked against single-defence mutations: none survived, except for the nine tests added in the last review (datum hash, missing datum, stake credential, a second output at the campaign address, a creation without an upper bound, a negative fee in Settings), which were not run through that check. Findings, fixes and the assumptions left documented are in [`spec/vested-drops.md`](../spec/vested-drops.md) §7. Not covered: withdrawing from vesting positions whose beneficiary is a script, and trees with a single leaf or none.

## Measured budget

Devnet (Yaci), tree of 1,000 leaves, `coinsPerUtxoByte` 4,310. Limits per transaction: 16,384 bytes, 14 M memory, 10 G CPU.

| Claims per tx | Size, script attached | Size, reference script | Memory | CPU |
|---|---|---|---|---|
| 1 | 9,364 B | 1,596 B (10 %) | 6 % | 3 % |
| 4 | 11,637 B | 3,869 B (24 %) | 18 % | 9 % |
| 8 | 14,627 B (89 %) | 6,859 B (42 %) | 31 % | 15 % |
| 12 | does not fit | 9,564 B (58 %) | 47 % | 22 % |

`max_claims_ceiling` is 12, which keeps at least 30 % margin. Minimum-ada figures were measured against the devnet ledger. On preprod they are confirmed only by valid transactions with one asset per allocation; allocations of several assets have not been run there.

## Relayer

A service specified in [`spec/api.md`](../spec/api.md). It never signs and holds no wallet; its one write is registering the leaves of a campaign a sponsor just created, which it keeps only after checking them against the chain. It keeps each campaign's allocation tree in sync with the chain, answers the claim plan for a beneficiary, and forwards a fixed allowlist of read requests to the chain provider so that the provider's key never reaches a browser. If it is down, anyone can still claim by hand with a current proof.

- State is derived from the chain, not stored. A campaign whose chain state cannot be reconciled with its tree is reported `out-of-sync` and no plan is served for it. The validator does not limit the outputs of a transaction, so only vesting outputs that follow the campaign continuation and reproduce its root are counted; extra outputs cannot freeze a campaign.
- `POST /v1/campaigns` takes a campaign file (at most 64 KiB and 20 leaves) and keeps it only if the campaign is on the chain, built on this deployment's Settings and vesting script, and holds the root of exactly those leaves. Registered campaigns are served by policy ID, are not listed, are capped in number, and live in `relayer/uploads/` (git-ignored). `GET /v1/deployment` gives a client what it needs to build one.
- `GET /v1/campaigns` is paged and searchable on the server: `limit` (1 to 50, default 20), `offset` and `q` (policy ID or asset name, up to 64 printable characters). It answers `totalCampaigns` too, and reads from the chain only the campaigns of the page.
- `GET /v1/health`, `/v1/campaigns`, `/v1/campaigns/{policyId}`, `.../allocations`, `.../claim-plan`, `GET /v1/positions/{beneficiary}` (a page of the vesting positions of a payment-key hash, read from the vesting address at most once in 10 seconds), and `GET /v1/chain/*` (ten allowlisted provider routes, each segment validated, the query rebuilt, nothing of the client's headers forwarded, redirects not followed, answers limited to 200 or 404 JSON of at most 5 MB).
- Per-client rate limit; the client is the socket address, and `X-Forwarded-For` is read only with `TRUSTED_PROXY=1`. Cross-origin reads for one configured origin. The request log holds method, path and status only.
- Configuration is validated at start and never printed. Copy `relayer/.env.example` to `relayer/.env` (git-ignored) and set the key of your provider (see [Chain provider](preprod.md#chain-provider)). `relayer/campaigns/` already holds the demo campaign and takes one `<policy id>.json` per campaign. Then:

```
just -f relayer/Justfile start    # serves on 127.0.0.1:8787
just -f relayer/Justfile test     # the preprod smoke runs only when DEMETER_API_KEY is set
```

Known limits: preprod only; the state is rebuilt from the chain at each start; the chain proxy shares the rate limit of the other routes, and each provider kind (Blockfrost-compatible or Koios) has its own short list of routes.

## My positions and Wallets

The app has two more pages. **Wallets** (`/wallets`) lists the CIP-30 wallets the browser has, connects and disconnects one, and links to install Lace or Eternl when none is found. **My positions** (`/me`) lists the vesting positions the connected wallet owns, shows how much has unlocked, and withdraws it with one signed transaction. The positions come from `GET /v1/positions/{beneficiary}` ([`spec/api.md`](../spec/api.md)); how much can be withdrawn is worked out in the browser from the clock, using the same code the tests run.

Three limits:

- **The read is capped.** The relayer reads at most 1,000 outputs of the vesting address. Anyone can send outputs to a script address, so they can fill those 1,000 and push a position out of view. The answer then says `truncated: true`, and an empty list means "not seen", not "none".
- **The ada reserve comes back last.** A position that stays after a partial withdrawal keeps all its ada, so it always meets the ledger minimum. That ada is paid out with the final withdrawal.
- **No withdrawal for script beneficiaries.** A position whose beneficiary is a script is listed, but the app cannot withdraw from it: that needs the script's own authorisation.

## Accessibility checks

The frontend is checked for accessibility with [axe-core](https://github.com/dequelabs/axe-core) at three levels:

- `npm test` (in `frontend/`) renders nine screens and dialogs with a fake relayer and runs axe on each; it also checks that axe really reports a missing button name and a missing image text. jsdom has no stylesheet, so colour contrast is not checked there.
- `npm run a11y` (in `frontend/`) opens the running app in Chrome, with the relayer on `--relayer` and a stand-in wallet, and scans the seven routes at 420 and 1280 px wide, in light and dark. It exits with 1 on any violation; "incomplete" results are printed and do not fail it. `--only=/wallets` limits it to one route, `--positions` serves the positions fixture to `/me` and also scans its withdraw dialog, `--json` prints the raw result, and `E2E_BROWSER=<path>` picks another Chromium-based browser (the E2E uses the same variable). Its logic lives in `scripts/a11y-scan-lib.mjs`, tested by `scripts/a11y-scan.test.mjs`.
- The browser E2E of `just test` runs axe on the claim, withdraw and test-campaign dialogs after opening them, contrast included, and checks that a campaign link keeps the campaign ID in its name on narrow screens. `E2E_BROWSER` selects the browser binary.

Not covered: no real screen reader was used, and the contrast of the dark theme inside the dialogs is not measured by the E2E (it runs in the light scheme).
