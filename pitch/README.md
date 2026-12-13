# Pitch

- [`vested-drops-pitch.pdf`](vested-drops-pitch.pdf): the deck, 19 slides.
- [`pitch.html`](pitch.html): its source. To print it again, from this folder:

```bash
google-chrome --headless --no-pdf-header-footer --print-to-pdf=vested-drops-pitch.pdf pitch.html
```

## Where the numbers come from

| Slide content | Kind | Source |
|---|---|---|
| Outputs created up front, one per recipient against one | Follows from the design | [`spec/vested-drops.md`](../spec/vested-drops.md) |
| Token release by claim date | Illustrative example (1,000 tokens, 12 months) | — |
| Size, memory and CPU for 1 to 12 claims | Measured on a devnet, 1,000 allocations, reference script | [`guides/technical.md`](../guides/technical.md#measured-budget) |
| Cost of a complete run, 11.55 ada | Real preprod transactions | [`guides/preprod.md`](../guides/preprod.md#tried-on-preprod) |
| Fee per claim by batch size | Protocol fee rules: 0.5 ada per claim, 1.2 ada minimum per fee output | [`spec/vested-drops.md`](../spec/vested-drops.md) |
| Scenarios from month 1 to 12 | **Assumptions, not a forecast** (below) | — |
| NIGHT distribution schedule | Third party | [Midnight's redemption guide](https://midnight.network/blog/guide-to-the-night-token-launch-and-redemption) |
| Airdrops with vesting and a flat claim fee on EVM chains | Third party | [Sablier pricing](https://sablier.com/pricing) |

## Scenario assumptions

Months count from a mainnet launch, which needs an external audit first. There are no customers and no demand data.

| Scenario | Claims per campaign | Campaigns launched by month 1 / 3 / 6 / 12 |
|---|---|---|
| Low | 200 | 1 / 1 / 2 / 3 |
| Base | 500 | 1 / 2 / 4 / 10 |
| High | 1,000 | 1 / 4 / 10 / 25 |

Protocol fees are 2 ada per campaign plus, per claim, 0.5 ada when claims are batched (the lower bound) or 1.2 ada when each recipient claims alone (the upper bound). At month 12 that is 306 to 726 ada (low), 2,520 to 6,020 (base) and 12,550 to 30,050 (high). These are gross fees: audit and hosting costs are not estimated, and the managed service has no price.
