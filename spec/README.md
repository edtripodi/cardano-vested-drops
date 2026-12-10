# Protocol specification

This folder holds the **specification** of cardano-vested-drops: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature (e.g. `vested-drops.md`). Add new ones next
  to it and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`vested-drops.md`](vested-drops.md): the Vested Drops protocol (campaigns, claims into ContractsLibrary vesting, fees). Source of truth for the validators.
- [`api.md`](api.md): the HTTP contract of the relayer, with example responses in [`api-fixtures/`](api-fixtures/). Source of truth for the relayer and the claim frontend.
