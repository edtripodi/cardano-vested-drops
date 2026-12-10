//// Execution budget of `Claim` over a 1 000-leaf tree: each test claims the
//// first `k` leaves in one transaction. The numbers are read from
//// `aiken check` (ex-units per test); they cover the validator only, not the
//// ledger's size and fee rules.

use aiken/collection/list
use aiken/interval
use cardano/address.{VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{InlineDatum, Input, Output, Transaction, placeholder}
use vested_drops/budget_fixtures as tree
use vested_drops/fixtures
use vested_drops/rules.{validate_claim}
use vested_drops/scenario.{
  bundle, campaign_address, campaign_policy, claim_fee, datum, fee_output, lower,
  own_ref, params, settings_input, token_name, upper, vesting_output,
}
use vested_drops/types.{CampaignDatum, ClaimItem}

fn bench_datum(root: ByteArray) -> CampaignDatum {
  CampaignDatum {
    ..datum(root),
    leaves: tree.leaf_count,
    allocated: bundle(tree.total_allocated),
    max_claims_per_tx: 16,
  }
}

fn bench_value() -> Assets {
  assets.from_lovelace(5_000_000_000)
    |> assets.add(fixtures.policy, fixtures.asset_name, tree.total_allocated)
    |> assets.add(campaign_policy, token_name, 1)
}

fn item(i: Int) -> ClaimItem {
  ClaimItem {
    beneficiary: VerificationKey(tree.hash_of(i)),
    bundle: bundle(tree.total_of(i)),
    proof: tree.proof_of(i),
  }
}

fn claim_first(k: Int) -> Bool {
  let ids = list.range(0, k - 1)
  let items = list.map(ids, item)
  let claimed_total = list.foldl(ids, 0, fn(i, acc) { acc + tree.total_of(i) })
  let claimed = assets.from_lovelace(k * scenario.reserve)
    |> assets.add(fixtures.policy, fixtures.asset_name, claimed_total)
  let input = Input {
    output_reference: own_ref(),
    output: Output {
      address: campaign_address(),
      value: bench_value(),
      datum: InlineDatum(bench_datum(tree.root_before(0))),
      reference_script: None,
    },
  }
  let continuation = Output {
    address: campaign_address(),
    value: assets.merge(bench_value(), assets.negate(claimed)),
    datum: InlineDatum(bench_datum(tree.root_before(k))),
    reference_script: None,
  }
  let positions = list.map(
    ids,
    fn(i) {
      vesting_output(VerificationKey(tree.hash_of(i)), tree.total_of(i), upper)
    },
  )
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    reference_inputs: [settings_input()],
    outputs: list.concat(
      [continuation, ..positions],
      [fee_output(k * claim_fee, campaign_policy)],
    ),
    validity_range: interval.between(lower, upper),
  }
  validate_claim(
    params(),
    bench_datum(tree.root_before(0)),
    own_ref(),
    items,
    tx,
  )
}

test budget_claims_1() {
  claim_first(1)
}

test budget_claims_2() {
  claim_first(2)
}

test budget_claims_4() {
  claim_first(4)
}

test budget_claims_8() {
  claim_first(8)
}

test budget_claims_12() {
  claim_first(12)
}

test budget_claims_16() {
  claim_first(16)
}
