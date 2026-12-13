# cardano-vested-drops

**Ten thousand people are owed tokens that unlock over time. Who pays to create ten thousand vesting positions, and what stops one person from claiming twice?**

Vested Drops is a token distributor for Cardano. A sponsor locks the whole budget behind a single 32-byte commitment to the list of beneficiaries. Each allocation is claimed, once, into a linear vesting position of [ContractsLibrary](https://github.com/input-output-hk/contracts-library) owned by its beneficiary, so there is no UTxO or transaction per recipient up front.

Built for the Cardano DevX Hackathon 2026. Runs on **preprod only**.

## Business model

The buyer is a project that has to hand tokens to many people with a release schedule: a community airdrop, team or investor allocations, contributor rewards. The protocol charges small **fixed** fees in ada, never a percentage of what is distributed.

| Who | Their problem | What they get |
|---|---|---|
| **Sponsor** (the buyer) | One transaction and one position per recipient, paid up front, whether or not they ever show up | One campaign UTxO and one root; what is not claimed comes back |
| **Beneficiary** | Has to trust that the position was created as promised | The validator forces the exact schedule and amount written in the leaf |
| **Protocol operator** | — | A fee per campaign and per claim |

| Fee | Amount on preprod | Paid by | Ceiling compiled into the validator |
|---|---|---|---|
| Campaign creation | 2 ada | the sponsor | 10 ada |
| Claim | 0.5 ada per claimed allocation; 1.2 ada when a transaction claims one or two, because the fee output must hold the ledger minimum | whoever submits the claim | 2 ada |

The fees can be changed through a governed Settings UTxO with a 24-hour delay, never above the ceilings. The sponsor also funds an ada reserve per allocation (2 ada in the demo), which goes to the beneficiary's position.

These are hypotheses: there are no customers yet, a fixed fee means revenue depends only on how many campaigns and claims there are, and that volume is unknown.

## How it works

```mermaid
flowchart LR
    S([Sponsor]) -->|1. create: budget + one root| C[Campaign UTxO]
    C -->|2. claim with a proof| V[Vesting position of the beneficiary]
    V -->|3. withdraw what has unlocked| B([Beneficiary])
    C -->|4. sweep after the claim deadline| S
    V -->|4. recover what is left after the recovery date| S
```

1. **Create.** One UTxO holds the budget and a [Merkle Patricia Forestry](https://github.com/aiken-lang/merkle-patricia-forestry) root over every `(beneficiary, assets)` leaf.
2. **Claim.** Anyone can submit a claim with the leaf's proof. It moves exactly that allocation into a vesting position owned by the beneficiary and rewrites the leaf to a "claimed" marker, so it cannot be claimed again. Up to 12 claims fit in one transaction.
3. **Withdraw.** The beneficiary takes what has unlocked, using ContractsLibrary's `linear_vesting` unmodified. The schedule starts when the claim is made, not when the campaign is.
4. **Close.** After the claim deadline the sponsor sweeps what nobody claimed. After a position's recovery date (end of vesting plus a grace period) the sponsor can also take back what the beneficiary never withdrew.

What this adds on top of the library: the claim registry inside the same tree, a **validated lock** (the library's vesting does not check its lock on-chain; the campaign validator does), and fees with compiled ceilings.

## What is in this version

- **Working on preprod:** create a test campaign with any CIP-30 wallet, claim it, list your positions and withdraw. Claims and withdrawals have been signed with a real Lace wallet.
- **Tested:** every defence has a negative test (about 100 unit checks plus rejection cases on a devnet), and a browser end-to-end test covers claim, withdraw and test-campaign creation. Three internal reviews; **no external audit**.
- **No sweep** in the app or in the deployment script: it is `CampaignContract.sweep` of the off-chain package.
- **No sponsor screen for real campaigns:** the app creates test campaigns only (one allocation, for the connected wallet). Larger ones are made with `deploy campaign --leaf=...`; the relayer accepts up to 20 allocations per uploaded campaign, and the validator has been measured with a tree of 1,000 on a devnet.
- **One key holds the preprod treasury and the Settings authority.** Multisig is on the roadmap.

## Quick start

You need [`just`](https://just.systems) and Node 22+. The compiled blueprint is committed, so running the app does not need Aiken.

```bash
git clone https://github.com/edtripodi/cardano-vested-drops.git
cd cardano-vested-drops
cp relayer/.env.example relayer/.env   # put one provider key in it, or set PROVIDER=koios (no key)
just frontend                          # relayer on 127.0.0.1:8787, app on http://localhost:5173
```

To build and test everything you also need [Aiken](https://aiken-lang.org) v1.1.24 and, for the devnet and end-to-end tests, [Yaci DevKit](https://devkit.yaci.xyz) (`npm install -g @bloxbean/yaci-devkit`; without it those tests are skipped) and Chrome.

```bash
just build    # on-chain (writes blueprint/plutus.json), then off-chain
just test     # Aiken tests, off-chain tests, end-to-end on a throwaway devnet
```

`INDEXER_URL` in the root `.env` must be empty for `just test`. Provider options (Demeter, Blockfrost, Koios): [`guides/preprod.md`](guides/preprod.md#chain-provider).

## Try it

1. Get about 14 test ada from the [faucet](https://docs.cardano.org/cardano-testnets/tools/faucet/) into a preprod wallet.
2. Run `just frontend` and connect the wallet.
3. Press **Try it with your wallet**: it mints a test token, creates a campaign with you as sponsor and only recipient, and lets you claim it. The demo campaign below has no allocation for new wallets.

Of those ada, 7 stay locked (5 in the campaign, 2 in your vesting position) and 4.55 are fees that do not come back. The transactions of our own runs are in [`guides/preprod.md`](guides/preprod.md#tried-on-preprod).

## Preprod deployment

| Item | Value |
|---|---|
| Demo campaign policy ID (= `campaign` script hash) | `4bc0771cbe3bd41155a274610acdced5dbfd8cf4ec9b3d00264e7c57` |
| Demo campaign address | [`addr_test1wp9uqacuhcaagy245f6xzzkdem2ahlvv7nkfk0gqye88c4cwk48xl`](https://preprod.cardanoscan.io/address/addr_test1wp9uqacuhcaagy245f6xzzkdem2ahlvv7nkfk0gqye88c4cwk48xl) |
| Vesting address (ContractsLibrary `linear_vesting`) | [`addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq`](https://preprod.cardanoscan.io/address/addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq) |
| Vesting script hash | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` |
| Settings (ContractsLibrary) policy ID | `2a8520c91f4b12cd7338c79404afde150bcdfabb6b8703d9fd7abbaa` |
| Settings address | [`addr_test1wq4g2gxfra939ntn8rregp90mc2shn06hd4cwq7el4ath2swf48vx`](https://preprod.cardanoscan.io/address/addr_test1wq4g2gxfra939ntn8rregp90mc2shn06hd4cwq7el4ath2swf48vx) |
| Test token `VDROP` policy ID | `17f574c2fdf390f2bfd1b0cec0b5d42419684ed6ad81db864eae338f` |

Demo campaign: two allocations, claim deadline 2027-01-10 22:57 UTC. Settings launch: [`3e9e8243…`](https://preprod.cardanoscan.io/transaction/3e9e82437cd282560ddde656adc95c85645a591adff2577ef111fabbe0236a3e) · `VDROP` mint: [`87f2a636…`](https://preprod.cardanoscan.io/transaction/87f2a636cdd24ff8549f79ed52b366029cc0515346dcfac6c484574d180040fa) · campaign creation: [`8770aa4a…`](https://preprod.cardanoscan.io/transaction/8770aa4a92516f75c1fec8227fcaa2a2d230d131e7356ea10cfe41586dbe4967) · reference script: [`1dedcb09…`](https://preprod.cardanoscan.io/transaction/1dedcb09565efe4ce156a26057f91da19778d3188950b4bf8bca578eb970d1f3). Also recorded in [`off-chain/deployment/preprod.json`](off-chain/deployment/preprod.json). The campaign script hash depends on its seed UTxO, so every campaign has its own address.

## Risks

- ContractsLibrary and the Aiken MPF library are previews and unaudited; script hashes may change in any 0.x release. Versions are pinned.
- `npm audit` reports 13 findings (none critical, 2 high; 7 of them in what ships). None has a fix we can apply: the high and moderate ones sit under Mesh 2.0.1's UTxO RPC client (`undici`, `@fastify/busboy`), which this project never calls (it reads the chain through Mesh's Blockfrost or Koios provider), and the low ones in the browser build's crypto polyfill (`elliptic`). Mesh and ContractsLibrary versions are pinned together, so they are not bumped for this.
- This project has not been audited. It runs on preprod only and must not be used with real funds.
- A claim cannot be reverted and a created vesting position cannot be revoked.
- **Anyone can claim for you**, which starts your vesting clock and, with it, your recovery date.
- **Withdraw before the recovery date.** After it, the sponsor can take back whatever is still in your vesting position.
- Whatever is not claimed before the deadline is swept back to the sponsor.
- Fees are not refunded.
- Lace can lose sync after a transaction that never confirms: it keeps offering an output that was already spent and the node refuses the claim (the app says the wallet is out of sync; other wallets were not tried). Waiting for the pending transaction may be enough; in our run it was not, and restoring the wallet from its seed phrase cleared it.
- A claim's validity range lasts up to ten minutes (the campaign's `max_range_width`), and the vesting starts at its end, so a claim starts to unlock up to nine and a half minutes after it is signed.
- The relayer is a convenience, not an authority: the app only builds claims and campaigns for the deployment listed above and checks the plan against the chain before signing. It still reads whole addresses from the provider, so a flood of unrelated outputs sent to the vesting address or to a campaign's address can slow or break its listings until those are cleared; the campaign registry holds at most 200 uploaded campaigns, and the fee in a plan is not compared with the Settings datum (the validator accepts a higher fee than the minimum).
- Claims serialise on one campaign UTxO; proofs go stale when another claim changes the tree. Anyone can claim by hand with a current proof.

## Learn more

- [Pitch](pitch/vested-drops-pitch.pdf) (PDF): who pays, how it earns and why now.
- [`spec/vested-drops.md`](spec/vested-drops.md): protocol, threat model, invariants and costs.
- [`spec/api.md`](spec/api.md): relayer API.
- [`guides/technical.md`](guides/technical.md): layout, security reviews, measured budget, relayer, accessibility.
- [`guides/preprod.md`](guides/preprod.md): providers, repeating the deployment, recorded transactions.

## Third-party components

Built on a project generated with [`cardano-init`](https://github.com/input-output-hk/cardano-init). ContractsLibrary's vesting and Settings are used unmodified; the campaign validator, off-chain code, relayer and app are new work for this hackathon.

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

## Team

**Kensho**.

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
