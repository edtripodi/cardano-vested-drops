# cardano-vested-drops

Distribute a token budget to thousands of beneficiaries with a single on-chain commitment. Each allocation is claimed into a linear vesting position of [ContractsLibrary](https://github.com/input-output-hk/contracts-library) owned by its beneficiary, with no UTxO or transaction per recipient up front. The sponsor funds the ada reserve of every allocation (2 ada each in the demo) when the campaign is created.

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
| Fees | 2 ada per campaign, 0.5 ada per claimed leaf (ceilings 10 and 2 ada). The claim fee output must also hold the ledger minimum for its address and datum, so a claim of one or two leaves pays 1.2 ada |
| Demo campaign policy ID (= `campaign` script hash) | `4bc0771cbe3bd41155a274610acdced5dbfd8cf4ec9b3d00264e7c57` |
| Demo campaign address | `addr_test1wp9uqacuhcaagy245f6xzzkdem2ahlvv7nkfk0gqye88c4cwk48xl` |
| Vesting address (ContractsLibrary `linear_vesting`) | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` |
| Vesting script hash | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` |
| Test token `VDROP` policy ID (native script) | `17f574c2fdf390f2bfd1b0cec0b5d42419684ed6ad81db864eae338f` |

Transactions of the demo run:

| Step | Transaction |
|---|---|
| Settings launch | `3e9e82437cd282560ddde656adc95c85645a591adff2577ef111fabbe0236a3e` |
| `VDROP` mint | `87f2a636cdd24ff8549f79ed52b366029cc0515346dcfac6c484574d180040fa` |
| Campaign creation (2 leaves, 30-day claim window) | `8770aa4a92516f75c1fec8227fcaa2a2d230d131e7356ea10cfe41586dbe4967` |
| Reference script for the campaign | `1dedcb09565efe4ce156a26057f91da19778d3188950b4bf8bca578eb970d1f3` |
The campaign script hash depends on its seed UTxO, so each campaign has its own address and its own reference script. The demo campaign's claim deadline is 2027-01-10 22:57 UTC.

## Measured budget

Devnet (Yaci), tree of 1,000 leaves, `coinsPerUtxoByte` 4,310. Limits per transaction: 16,384 bytes, 14 M memory, 10 G CPU.

| Claims per tx | Size, script attached | Size, reference script | Memory | CPU |
|---|---|---|---|---|
| 1 | 9,364 B | 1,596 B (10 %) | 6 % | 3 % |
| 4 | 11,637 B | 3,869 B (24 %) | 18 % | 9 % |
| 8 | 14,627 B (89 %) | 6,859 B (42 %) | 31 % | 15 % |
| 12 | does not fit | 9,564 B (58 %) | 47 % | 22 % |

`max_claims_ceiling` is 12, which keeps at least 30 % margin. Minimum-ada figures were measured against the devnet ledger. On preprod they are confirmed only by valid transactions with one asset per allocation; allocations of several assets have not been run there.

## Run it

Requirements: [`just`](https://just.systems), [Aiken](https://aiken-lang.org) v1.1.24, Node 22+, Docker (for the Yaci DevKit devnet).

`off-chain/`, `relayer/` and `frontend/` are npm workspaces: `just install` (also run by every recipe that needs it) does a single `npm install` at the root.

```bash
just build    # on-chain build (writes blueprint/plutus.json), then off-chain
just test     # Aiken tests, then off-chain tests, then the end-to-end tests on an ephemeral devnet
just clean    # remove build artifacts
```

`just test` starts its own throwaway devnet, so `INDEXER_URL` in the root `.env` must be empty. On that devnet it also runs the claim app in a real browser (Chrome): the page, the relayer and the chain are real, and the wallet is a CIP-30 stand-in that signs with a `MeshWallet`. It skips itself when there is no Chrome. Optionally, `just -f devnet/Justfile dev` runs a persistent devnet and writes its connection details into `.env`.

To use preprod instead of a devnet, see [Reproduce it on preprod](#reproduce-it-on-preprod).

### Accessibility checks

The frontend is checked for accessibility with [axe-core](https://github.com/dequelabs/axe-core) at three levels:

- `npm test` (in `frontend/`) renders nine screens and dialogs with a fake relayer and runs axe on each; it also checks that axe really reports a missing button name and a missing image text. jsdom has no stylesheet, so colour contrast is not checked there.
- `npm run a11y` (in `frontend/`) opens the running app in Chrome, with the relayer on `--relayer` and a stand-in wallet, and scans the seven routes at 420 and 1280 px wide, in light and dark. It exits with 1 on any violation; "incomplete" results are printed and do not fail it. `--only=/wallets` limits it to one route, `--positions` serves the positions fixture to `/me` and also scans its withdraw dialog, `--json` prints the raw result, and `E2E_BROWSER=<path>` picks another Chromium-based browser (the E2E uses the same variable). Its logic lives in `scripts/a11y-scan-lib.mjs`, tested by `scripts/a11y-scan.test.mjs`.
- The browser E2E of `just test` runs axe on the claim, withdraw and test-campaign dialogs after opening them, contrast included, and checks that a campaign link keeps the campaign ID in its name on narrow screens. `E2E_BROWSER` selects the browser binary.

Not covered: no real screen reader was used, and the contrast of the dark theme inside the dialogs is not measured by the E2E (it runs in the light scheme).

## Reproduce it on preprod

### Try the app

Nothing has to be deployed to try it, and Aiken is not needed: the compiled blueprint is committed. You need [`just`](https://just.systems) and Node 22+. The demo campaign above ships in [`relayer/campaigns/`](relayer/campaigns/), and the test-campaign form works with any preprod wallet on the Settings and vesting script that are already deployed.

1. Copy `relayer/.env.example` to `relayer/.env` and put one provider key in it (next section).
2. Run `just frontend`. It starts the relayer on `127.0.0.1:8787` and the app on <http://localhost:5173>.
3. Connect a preprod wallet. The demo campaign has no allocation left for a new wallet, so press **Try it with your wallet** on the first page to make a campaign of your own and claim it. Creating and claiming a test campaign takes about 14 test ada from the [faucet](https://docs.cardano.org/cardano-testnets/tools/faucet/); 7 of them stay locked and 4.55 are fees (see [Tried on preprod](#tried-on-preprod)).

### Chain provider

`PROVIDER` picks the provider, `demeter` by default. Only the key of the chosen one is read; a wrong or missing one stops the start with the name of the variable.

| `PROVIDER` | Key variable | Get it at | Works with `just frontend` |
|---|---|---|---|
| `demeter` | `DEMETER_API_KEY` | [demeter.run](https://demeter.run) (a preprod key) | yes |
| `blockfrost` | `BLOCKFROST_PROJECT_ID` | [blockfrost.io](https://blockfrost.io): on 11 December 2026 its sign-up page said it no longer accepts new accounts, so only an existing project works | yes |
| `koios` | none: the public API needs no key; `KOIOS_TOKEN` is optional | [koios.rest](https://koios.rest) | yes |

The browser reads the chain through the relayer, so the provider's key never reaches it, and the relayer forwards only the few routes the app needs, rebuilt from validated values ([`spec/api.md`](spec/api.md)). Koios cannot be read from a browser directly (its answers carry no CORS header), which is why its routes go through the relayer too. With no key at all, `PROVIDER=koios just frontend` is the way to try the app.

What was run: the demo and the runs below used Demeter. Koios was run read-only against preprod, without a token: the relayer's sync of the demo campaign gives the same state as with Demeter, a dry run of the deployment script builds the same transaction, and Mesh's Koios provider reading through the relayer's proxy returns the same UTxOs, protocol parameters and transaction outputs as reading Koios directly. A claim and a withdrawal signed with a real wallet through the Koios path were run on preprod on 2026-12-11 (see [Tried on preprod](#tried-on-preprod)); submitting a transaction through Koios was not (the wallet submits). Blockfrost was run only against a local stand-in server, not against its real API.

### Repeat the deployment

Optional: it creates your own Settings, token and campaign instead of using ours.

1. Copy `off-chain/.env.example` to `off-chain/.env`. Put the key of your provider and the `MNEMONIC` of a **throwaway** preprod wallet funded from the faucet; never a wallet with real funds. Leave `INDEXER_URL` empty in the root `.env`.
2. [`off-chain/deployment/preprod.json`](off-chain/deployment/preprod.json) records our deployment, and each stage skips itself when its result is recorded there. Delete it first (`git restore` brings it back), or the stages build on our Settings and our `VDROP` token.
3. Run the stages in order. `--dry` builds and prints the size and fee without sending anything.

```bash
rm off-chain/deployment/preprod.json
just -f off-chain/Justfile deploy settings
just -f off-chain/Justfile deploy token
just -f off-chain/Justfile deploy campaign        # three leaves: your wallet and two random keys
just -f off-chain/Justfile deploy refscript
just -f off-chain/Justfile deploy relayer-file    # writes relayer/campaigns/<policy id>.json
just -f off-chain/Justfile deploy claim           # claims all the leaves in one batched transaction
```

For other leaves, run `deploy campaign --fresh --leaf=<key hash|self|random>:<amount> --leaf=...` (at least two) in place of the `campaign` line. Then `just frontend` serves your campaign next to ours.

## My positions and Wallets

The app has two more pages. **Wallets** (`/wallets`) lists the CIP-30 wallets the browser has, connects and disconnects one, and links to install Lace or Eternl when none is found. **My positions** (`/me`) lists the vesting positions the connected wallet owns, shows how much has unlocked, and withdraws it with one signed transaction. The positions come from `GET /v1/positions/{beneficiary}` ([`spec/api.md`](spec/api.md)); how much can be withdrawn is worked out in the browser from the clock, using the same code the tests run.

Three limits:

- **The read is capped.** The relayer reads at most 1,000 outputs of the vesting address. Anyone can send outputs to a script address, so they can fill those 1,000 and push a position out of view. The answer then says `truncated: true`, and an empty list means "not seen", not "none".
- **The ada reserve comes back last.** A position that stays after a partial withdrawal keeps all its ada, so it always meets the ledger minimum. That ada is paid out with the final withdrawal.
- **No withdrawal for script beneficiaries.** A position whose beneficiary is a script is listed, but the app cannot withdraw from it: that needs the script's own authorisation.

## Layout

```
on-chain/    Aiken: `campaign` multivalidator (mint Create/Close, spend Claim/Sweep)
off-chain/   MeshJS: campaign bindings, MPF tree helpers, deployment script, tests
relayer/     Hono service: campaign state from the chain, claim plans, read-only chain proxy
frontend/    Vite + React claim app
devnet/      Yaci DevKit
blueprint/   CIP-57 blueprint (committed; `just build` rewrites it, `just check-blueprint` checks it)
spec/        Protocol specification
```

## Security

The validator went through three internal reviews, and every defence has a negative test (about 100 unit checks plus end-to-end rejection cases on a real devnet). The tests were checked against single-defence mutations: none survived, except for the nine tests added in the last review (datum hash, missing datum, stake credential, a second output at the campaign address, a creation without an upper bound, a negative fee in Settings), which were not run through that check. Findings, fixes and the assumptions left documented are in [`spec/vested-drops.md`](spec/vested-drops.md) §7. Not covered: withdrawing from vesting positions whose beneficiary is a script, and trees with a single leaf or none.

## Not in this version

- **No sweep in the app or in the deployment script.** After the deadline the authority sweeps with `CampaignContract.sweep` of the off-chain package.
- **No sponsor screen for real campaigns.** The app creates test campaigns only (one allocation, for the connected wallet). Campaigns with several allocations are made with `deploy campaign --leaf=...`, and the relayer accepts up to 20 allocations per uploaded campaign.
- **One key holds the preprod treasury and the Settings authority.** Roadmap: multisig. The library's Settings takes a script credential; the off-chain builder here takes a key only.

## Risks

- ContractsLibrary and the Aiken MPF library are previews and unaudited; script hashes may change in any 0.x release. Versions are pinned.
- `npm audit` reports 13 findings (none critical, 2 high; 7 of them in what ships). None has a fix we can apply: the high and moderate ones sit under Mesh 2.0.1's UTxO RPC client (`undici`, `@fastify/busboy`), which this project never calls (it reads the chain through Mesh's Blockfrost or Koios provider), and the low ones in the browser build's crypto polyfill (`elliptic`). Mesh and ContractsLibrary versions are pinned together, so they are not bumped for this.
- This project has not been audited. It runs on preprod only and must not be used with real funds.
- A claim cannot be reverted and a created vesting position cannot be revoked.
- Whatever is not claimed before the deadline is swept back to the sponsor.
- Fees are not refunded.
- Lace can lose sync after a transaction that never confirms: it keeps offering an output that was already spent and the node refuses the claim (the app says the wallet is out of sync; other wallets were not tried). Waiting for the pending transaction may be enough; in our run it was not, and restoring the wallet from its seed phrase cleared it.
- A claim's validity range lasts up to ten minutes (the campaign's `max_range_width`), and the vesting starts at its end, so a claim starts to unlock up to nine and a half minutes after it is signed.
- The relayer is a convenience, not an authority: the app only builds claims and campaigns for the deployment listed above and checks the plan against the chain before signing. It still reads whole addresses from the provider, so a flood of unrelated outputs sent to the vesting address or to a campaign's address can slow or break its listings until those are cleared; the campaign registry holds at most 200 uploaded campaigns, and the fee in a plan is not compared with the Settings datum (the validator accepts a higher fee than the minimum).
- Claims serialise on one campaign UTxO; proofs go stale when another claim changes the tree. Anyone can claim by hand with a current proof.

## Status

Done: spec, validator and tests, MeshJS bindings, end-to-end tests on devnet, preprod deployment with a demo campaign, and the relayer (below).

Done: the claim frontend (`frontend/`, run with `just frontend`): wallet connection, campaign screens and the claim itself, which verifies the relayer's plan before signing. A claim was signed with a real wallet on preprod, and the browser E2E covers it on devnet.

Done: a test-campaign flow for any preprod wallet, a modal (a drawer on narrow screens) opened from the campaign list at `/sponsor/new`: it mints a test token with the wallet's own key, creates a campaign with the wallet as sponsor and only recipient, and registers the leaves with the relayer, so anyone can try create-then-claim. The browser E2E covers it on devnet.

Done: the **My positions** page (list, unlocked amount, withdraw, tested end to end on devnet) and the **Wallets** page (connect, disconnect, install links; also tested in a browser on devnet and with a real Lace). See [My positions and Wallets](#my-positions-and-wallets). A partial withdrawal signed with a real Lace wallet on preprod was run on the demo campaign (see [Tried on preprod](#tried-on-preprod)).

Done: an accessibility pass over every screen (axe in unit tests, a scan script and the browser E2E; see [Accessibility checks](#accessibility-checks)): link underlines in notices, unique names for the withdraw buttons, the account menu's `aria-controls`, and the campaign ID kept in a card link's name on narrow screens.

Done: the campaign list is paged and searched on the server (four per page, a search box by name or campaign ID), the campaign card is a full-width row on wide screens, and the pages use 90 % of the viewport width. The campaign page folds its details on narrow screens so that a key screen fits without vertical scrolling.

## Tried on preprod

On 2026-12-10 the test-campaign flow was run on preprod with a Lace wallet: first from the page that the modal replaced (the table below), then from the modal itself (see after the list). Three transactions, all valid, checked against the chain:

| Step | Transaction | Network fee | Cost to the wallet |
|---|---|---|---|
| Mint 500 test tokens | `279edf4f46aa4ad7f355912b42d420915eac589cceb8fca12d95bc2ca78a7742` | 0.170517 ADA | 0.17 ADA |
| Create the campaign | `7513c8ca25acb87e4067e57e60a9dfae002f26ee1685c755f26dd23fbbbdbab8` | 0.577674 ADA | 9.58 ADA |
| Claim | `c9d498ea4b45bac32f210d0703ab1009125bf40891f409634b96270a3f3410b3` | 0.598649 ADA | 1.80 ADA |

- The whole flow cost 11.547 ADA (a devnet run measured 11.545), of which 7 ADA stay locked (5 in the campaign, 2 in the vesting position) and 4.55 ADA are fees that do not come back (1.35 network fees, the 2 ADA creation fee and the 1.2 ADA claim fee output, which holds the ledger minimum rather than 0.5). The form tells the user to have about 14 ADA. The wallet went from 4989.378564 to 4977.831724 test ADA.
- The claim created a vesting position of 500 test tokens whose datum names the claiming wallet as beneficiary, and the relayer then served the campaign as `open` with 1 of 1 allocations claimed. A campaign made this way is reachable by its ID and is not in the list.
- The second run, from the modal, made a campaign of 250 test tokens (`b4efee75a9ba8c80f2f8709d631946f1ff8297b8a1c03d73a124b3e0`) and claimed it in `02c486eed25b759dd79ac484dc70628ce16085d32d53cd5f714cd979880d0131` (valid, 0.598473 ADA network fee, 8991 bytes), which left a vesting position of 250 test tokens. The wallet went from 4977.831724 to 4966.285280 test ADA, 11.546 ADA for the three transactions, the same as the first run.

On 2026-12-11 the same wallet claimed its leaf of the current demo campaign (1,200 VDROP, 1 of 2 allocations) with the app reading the chain through Koios, and then withdrew the unlocked part of that position: the wallet received 1,000 VDROP, 200 stayed in the vesting position, and the protocol took no fee on the withdrawal. Two of three claim attempts before that failed with `SUBMIT_FAILED`: Lace had listed an output that an earlier, unconfirmed transaction of its own had already spent. Restoring the wallet from its seed phrase fixed it (see Risks).

On 2026-12-12 a test campaign was created and claimed with the same wallet to check the current claim window: transaction `5144e66032659147c78af2e7952293e64258694f44ca8ed674d78bdc1dac6ec9` has a validity range of exactly ten minutes (600 slots), and the vesting position it created starts at the end of that range.

Done: the chain provider is a choice (`PROVIDER`: Demeter, Blockfrost or Koios), and the demo campaign ships with the repository so a fresh clone lists it. See [Reproduce it on preprod](#reproduce-it-on-preprod).

Not done yet: profitability pitch PDF.

## Relayer

A service specified in [`spec/api.md`](spec/api.md). It never signs and holds no wallet; its one write is registering the leaves of a campaign a sponsor just created, which it keeps only after checking them against the chain. It keeps each campaign's allocation tree in sync with the chain, answers the claim plan for a beneficiary, and forwards a fixed allowlist of read requests to the chain provider so that the provider's key never reaches a browser. If it is down, anyone can still claim by hand with a current proof.

- State is derived from the chain, not stored. A campaign whose chain state cannot be reconciled with its tree is reported `out-of-sync` and no plan is served for it. The validator does not limit the outputs of a transaction, so only vesting outputs that follow the campaign continuation and reproduce its root are counted; extra outputs cannot freeze a campaign.
- `POST /v1/campaigns` takes a campaign file (at most 64 KiB and 20 leaves) and keeps it only if the campaign is on the chain, built on this deployment's Settings and vesting script, and holds the root of exactly those leaves. Registered campaigns are served by policy ID, are not listed, are capped in number, and live in `relayer/uploads/` (git-ignored). `GET /v1/deployment` gives a client what it needs to build one.
- `GET /v1/campaigns` is paged and searchable on the server: `limit` (1 to 50, default 20), `offset` and `q` (policy ID or asset name, up to 64 printable characters). It answers `totalCampaigns` too, and reads from the chain only the campaigns of the page.
- `GET /v1/health`, `/v1/campaigns`, `/v1/campaigns/{policyId}`, `.../allocations`, `.../claim-plan`, `GET /v1/positions/{beneficiary}` (a page of the vesting positions of a payment-key hash, read from the vesting address at most once in 10 seconds), and `GET /v1/chain/*` (ten allowlisted provider routes, each segment validated, the query rebuilt, nothing of the client's headers forwarded, redirects not followed, answers limited to 200 or 404 JSON of at most 5 MB).
- Per-client rate limit; the client is the socket address, and `X-Forwarded-For` is read only with `TRUSTED_PROXY=1`. Cross-origin reads for one configured origin. The request log holds method, path and status only.
- Configuration is validated at start and never printed. Copy `relayer/.env.example` to `relayer/.env` (git-ignored) and set the key of your provider (see [Chain provider](#chain-provider)). `relayer/campaigns/` already holds the demo campaign and takes one `<policy id>.json` per campaign. Then:

```
just -f relayer/Justfile start    # serves on 127.0.0.1:8787
just -f relayer/Justfile test     # the preprod smoke runs only when DEMETER_API_KEY is set
```

Known limits: preprod only; the state is rebuilt from the chain at each start; the chain proxy shares the rate limit of the other routes, and each provider kind (Blockfrost-compatible or Koios) has its own short list of routes.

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
| [axe-core](https://github.com/dequelabs/axe-core) 4.14.1 | Accessibility checks of the frontend, development only | MPL-2.0 |
| [Hono](https://hono.dev) 5.0.1, `@hono/node-server` 2.1.11 | Relayer HTTP server | MIT |
| [React](https://react.dev) 19.3.1, React DOM, [React Router](https://reactrouter.com) 8.5.4, [TanStack Query](https://tanstack.com/query) 5.108.7, [Zod](https://zod.dev) 4.6.7 | Claim app | MIT |
| [dotenv](https://github.com/motdotla/dotenv) 16.6.1 | Loads `.env` in the off-chain scripts | BSD-2-Clause |
| [Vite](https://vite.dev) 8.4.2 (with `@vitejs/plugin-react`, `vite-plugin-node-polyfills`), [Tailwind CSS](https://tailwindcss.com) 4.3.5 | Frontend build | MIT |
| [Vitest](https://vitest.dev) 5.1.2, Testing Library, jsdom 31.1.0, [tsx](https://tsx.is) 4.23.15 | Tests and scripts, development only | MIT |
| [TypeScript](https://www.typescriptlang.org) 5.9.3, `playwright-core` 1.65.2 | Language and browser end-to-end tests, development only | Apache-2.0 |
| [Demeter](https://demeter.run), [Blockfrost](https://blockfrost.io), [Koios](https://koios.rest) | Preprod chain providers, chosen with `PROVIDER` | services |

Design reference only, no code taken: [`colll78/airdrop-linked-list`](https://github.com/colll78/airdrop-linked-list), a linked-list approach to tracking claimed airdrops, which this project replaces with a tree update.

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
