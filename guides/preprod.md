# Preprod: provider, deployment and recorded runs

Back to the [README](../README.md).

## Chain provider

`PROVIDER` picks the provider, `demeter` by default. Only the key of the chosen one is read; a wrong or missing one stops the start with the name of the variable.

| `PROVIDER` | Key variable | Get it at | Works with `just frontend` |
|---|---|---|---|
| `demeter` | `DEMETER_API_KEY` | [demeter.run](https://demeter.run) (a preprod key) | yes |
| `blockfrost` | `BLOCKFROST_PROJECT_ID` | [blockfrost.io](https://blockfrost.io): on 11 December 2026 its sign-up page said it no longer accepts new accounts, so only an existing project works | yes |
| `koios` | none: the public API needs no key; `KOIOS_TOKEN` is optional | [koios.rest](https://koios.rest) | yes |

The browser reads the chain through the relayer, so the provider's key never reaches it, and the relayer forwards only the few routes the app needs, rebuilt from validated values ([`spec/api.md`](../spec/api.md)). Koios cannot be read from a browser directly (its answers carry no CORS header), which is why its routes go through the relayer too. With no key at all, `PROVIDER=koios just frontend` is the way to try the app.

What was run: the demo and the runs below used Demeter. Koios was run read-only against preprod, without a token: the relayer's sync of the demo campaign gives the same state as with Demeter, a dry run of the deployment script builds the same transaction, and Mesh's Koios provider reading through the relayer's proxy returns the same UTxOs, protocol parameters and transaction outputs as reading Koios directly. A claim and a withdrawal signed with a real wallet through the Koios path were run on preprod on 2026-12-11 (see [Tried on preprod](#tried-on-preprod)); submitting a transaction through Koios was not (the wallet submits). Blockfrost was run only against a local stand-in server, not against its real API.

## Repeat the deployment

Optional: it creates your own Settings, token and campaign instead of using ours.

1. Copy `off-chain/.env.example` to `off-chain/.env`. Put the key of your provider and the `MNEMONIC` of a **throwaway** preprod wallet funded from the faucet; never a wallet with real funds. Leave `INDEXER_URL` empty in the root `.env`.
2. [`off-chain/deployment/preprod.json`](../off-chain/deployment/preprod.json) records our deployment, and each stage skips itself when its result is recorded there. Delete it first (`git restore` brings it back), or the stages build on our Settings and our `VDROP` token.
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

## Transactions of the demo deployment

| Step | Transaction |
|---|---|
| Settings launch | `3e9e82437cd282560ddde656adc95c85645a591adff2577ef111fabbe0236a3e` |
| `VDROP` mint | `87f2a636cdd24ff8549f79ed52b366029cc0515346dcfac6c484574d180040fa` |
| Campaign creation (2 leaves, 30-day claim window) | `8770aa4a92516f75c1fec8227fcaa2a2d230d131e7356ea10cfe41586dbe4967` |
| Reference script for the campaign | `1dedcb09565efe4ce156a26057f91da19778d3188950b4bf8bca578eb970d1f3` |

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

On 2026-12-11 the same wallet claimed its leaf of the current demo campaign (1,200 VDROP, 1 of 2 allocations) with the app reading the chain through Koios, and then withdrew the unlocked part of that position: the wallet received 1,000 VDROP, 200 stayed in the vesting position, and the protocol took no fee on the withdrawal. Two of three claim attempts before that failed with `SUBMIT_FAILED`: Lace had listed an output that an earlier, unconfirmed transaction of its own had already spent. Restoring the wallet from its seed phrase fixed it (see [Risks](../README.md#risks)).

On 2026-12-12 a test campaign was created and claimed with the same wallet to check the current claim window: transaction `5144e66032659147c78af2e7952293e64258694f44ca8ed674d78bdc1dac6ec9` has a validity range of exactly ten minutes (600 slots), and the vesting position it created starts at the end of that range.
