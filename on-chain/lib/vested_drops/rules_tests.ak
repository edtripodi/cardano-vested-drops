use aiken/cbor
use aiken/collection/list
use aiken/crypto.{blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{
  DatumHash, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/vesting/types.{VestedAsset} as vesting
use vested_drops/fixtures
use vested_drops/rules.{validate_claim, validate_create, validate_sweep}
use vested_drops/scenario.{
  authority, bundle, campaign_address, campaign_input, campaign_policy,
  claim_a_tx, claim_ab_tx, claim_fee, continuation, create_tx, creation_fee,
  datum, deadline, fee_output, item_a, item_b, leaf_value, lower, own_ref,
  params, reserve, seed_ref, sweep_tx, token_name, upper, vesting_hash,
  vesting_output,
}
use vested_drops/types.{CampaignDatum, ClaimItem}

fn claim(items: List<ClaimItem>, tx: Transaction) -> Bool {
  validate_claim(params(), datum(fixtures.root_0), own_ref(), items, tx)
}

fn with_output(tx: Transaction, index: Int, replacement: Output) -> Transaction {
  Transaction {
    ..tx,
    outputs: list.indexed_map(
      tx.outputs,
      fn(i, output) {
        if i == index {
          replacement
        } else {
          output
        }
      },
    ),
  }
}

// ----------------------------- encoding contract -----------------------------

test leaf_value_is_the_hash_of_the_serialised_bundle() {
  blake2b_256(cbor.serialise(bundle(fixtures.total_a))) == fixtures.value_a
}

// ------------------------------------ Claim ----------------------------------

test claim_single_leaf() {
  claim([item_a()], claim_a_tx())
}

test claim_batch_of_two_leaves() {
  claim([item_a(), item_b()], claim_ab_tx())
}

test claim_script_beneficiary_cannot_reuse_a_key_leaf() fail {
  let item = ClaimItem { ..item_a(), beneficiary: Script(fixtures.hash_a) }
  claim([item], claim_a_tx())
}

test test_vd04_replay_in_a_later_transaction_is_rejected() fail {
  let replay = ClaimItem { ..item_a(), proof: fixtures.proof_a_1() }
  validate_claim(
    params(),
    datum(fixtures.root_1),
    own_ref(),
    [replay],
    claim_a_tx(),
  )
}

test test_vd04_replay_in_the_same_batch_is_rejected() fail {
  let again = item_a()
  let tx = Transaction {
    ..claim_ab_tx(),
    outputs: [
      continuation(fixtures.root_2, 2 * fixtures.total_a, 2),
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
      fee_output(2 * claim_fee, campaign_policy),
    ],
  }
  claim([item_a(), again], tx)
}

test test_vd06_proof_of_another_root_is_rejected() fail {
  let item = ClaimItem { ..item_a(), proof: fixtures.proof_a_other() }
  claim([item], claim_a_tx())
}

test test_vd06_altered_beneficiary_is_rejected() fail {
  let item = ClaimItem {
    ..item_a(),
    beneficiary: VerificationKey(fixtures.hash_b),
  }
  let tx = with_output(
    claim_a_tx(),
    1,
    vesting_output(VerificationKey(fixtures.hash_b), fixtures.total_a, upper),
  )
  claim([item], tx)
}

test test_vd06_altered_amount_is_rejected() fail {
  let item = ClaimItem { ..item_a(), bundle: bundle(fixtures.total_a + 1) }
  let tx = with_output(
    claim_a_tx(),
    1,
    vesting_output(
      VerificationKey(fixtures.hash_a),
      fixtures.total_a + 1,
      upper,
    ),
  )
  claim([item], tx)
}

test test_vd06_unsorted_bundle_is_rejected() fail {
  let doubled = list.concat(bundle(fixtures.total_a), bundle(fixtures.total_a))
  let item = ClaimItem { ..item_a(), bundle: doubled }
  claim([item], claim_a_tx())
}

test test_vd06_empty_bundle_is_rejected() fail {
  let item = ClaimItem { ..item_a(), bundle: [] }
  claim([item], claim_a_tx())
}

test test_vd06_ada_in_the_bundle_is_rejected() fail {
  let ada = [VestedAsset { policy: "", name: "", total: 1 }]
  let item = ClaimItem { ..item_a(), bundle: ada }
  claim([item], claim_a_tx())
}

test test_vd03_schedule_out_of_order_is_rejected() fail {
  let bad = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    datum: InlineDatum(
      vesting.VestingDatum {
        beneficiary: VerificationKey(fixtures.hash_a),
        locker: authority(),
        vesting: bundle(fixtures.total_a),
        start_time: upper,
        end_time: upper - 1,
        recovery_time: upper + 1,
      },
    ),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, bad))
}

test test_vd03_start_earlier_than_the_validity_bound_is_rejected() fail {
  let early = vesting_output(
    VerificationKey(fixtures.hash_a),
    fixtures.total_a,
    lower,
  )
  claim([item_a()], with_output(claim_a_tx(), 1, early))
}

test test_vd06_positions_in_the_wrong_order_are_rejected() fail {
  let swapped = Transaction {
    ..claim_ab_tx(),
    outputs: [
      continuation(fixtures.root_2, fixtures.total_a + fixtures.total_b, 2),
      vesting_output(VerificationKey(fixtures.hash_b), fixtures.total_b, upper),
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
      fee_output(2 * claim_fee, campaign_policy),
    ],
  }
  claim([item_a(), item_b()], swapped)
}

test test_vd06_vesting_value_below_the_bundle_is_rejected() fail {
  let short = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    value: leaf_value(fixtures.total_a - 1),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, short))
}

test test_vd06_vesting_value_above_the_bundle_is_rejected() fail {
  let rich = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    value: assets.add(leaf_value(fixtures.total_a), "", "", 1),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, rich))
}

test test_vd06_unlisted_token_in_the_vesting_output_is_rejected() fail {
  let dust = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    value: assets.add(leaf_value(fixtures.total_a), fixtures.policy, "DUST", 1),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, dust))
}

test test_vd06_reference_script_on_the_vesting_output_is_rejected() fail {
  let scripted = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    reference_script: Some(vesting_hash),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, scripted))
}

test test_vd06_vesting_output_at_another_address_is_rejected() fail {
  let elsewhere = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    address: campaign_address(),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, elsewhere))
}

test test_vd06_continuation_that_drops_more_than_claimed_is_rejected() fail {
  let greedy = continuation(fixtures.root_1, fixtures.total_a + 1, 1)
  claim([item_a()], with_output(claim_a_tx(), 0, greedy))
}

test test_vd06_continuation_that_drops_less_than_claimed_is_rejected() fail {
  let stingy = continuation(fixtures.root_1, fixtures.total_a - 1, 1)
  claim([item_a()], with_output(claim_a_tx(), 0, stingy))
}

test test_vd06_continuation_with_a_stale_root_is_rejected() fail {
  let stale = continuation(fixtures.root_0, fixtures.total_a, 1)
  claim([item_a()], with_output(claim_a_tx(), 0, stale))
}

test test_vd06_continuation_with_another_authority_is_rejected() fail {
  let swapped = Output {
    ..continuation(fixtures.root_1, fixtures.total_a, 1),
    datum: InlineDatum(
      CampaignDatum {
        ..datum(fixtures.root_1),
        authority: VerificationKey(fixtures.hash_a),
      },
    ),
  }
  claim([item_a()], with_output(claim_a_tx(), 0, swapped))
}

test test_vd06_missing_continuation_is_rejected() fail {
  let tx = Transaction {
    ..claim_a_tx(),
    outputs: [
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
      fee_output(claim_fee, campaign_policy),
    ],
  }
  claim([item_a()], tx)
}

fn claim_ending_at(end: Int) -> Transaction {
  Transaction {
    ..claim_a_tx(),
    outputs: [
      continuation(fixtures.root_1, fixtures.total_a, 1),
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, end),
      fee_output(claim_fee, campaign_policy),
    ],
    validity_range: interval.between(end - 10, end),
  }
}

test claim_ending_exactly_at_the_deadline() {
  claim([item_a()], claim_ending_at(deadline))
}

test test_vd07_claim_after_the_deadline_is_rejected() fail {
  claim([item_a()], claim_ending_at(deadline + 1))
}

test test_vd03_claim_without_an_upper_bound_is_rejected() fail {
  let open = Transaction {
    ..claim_a_tx(),
    validity_range: interval.after(lower),
  }
  claim([item_a()], open)
}

test test_vd03_claim_without_a_lower_bound_is_rejected() fail {
  let open = Transaction {
    ..claim_a_tx(),
    validity_range: interval.before(upper),
  }
  claim([item_a()], open)
}

test test_vd03_range_wider_than_allowed_is_rejected() fail {
  let wide = Transaction {
    ..claim_a_tx(),
    validity_range: interval.between(upper - 101, upper),
  }
  claim([item_a()], wide)
}

test test_vd09_claim_without_the_fee_is_rejected() fail {
  let free = Transaction {
    ..claim_a_tx(),
    outputs: [
      continuation(fixtures.root_1, fixtures.total_a, 1),
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    ],
  }
  claim([item_a()], free)
}

test test_vd09_claim_with_a_reduced_fee_is_rejected() fail {
  claim(
    [item_a()],
    with_output(claim_a_tx(), 2, fee_output(claim_fee - 1, campaign_policy)),
  )
}

test test_vd09_one_fee_for_two_claims_is_rejected() fail {
  let tx = with_output(claim_ab_tx(), 3, fee_output(claim_fee, campaign_policy))
  claim([item_a(), item_b()], tx)
}

test test_vd09_fee_tagged_for_another_campaign_is_rejected() fail {
  claim(
    [item_a()],
    with_output(claim_a_tx(), 2, fee_output(claim_fee, "OTHER")),
  )
}

test test_vd09_fee_paid_to_another_address_is_rejected() fail {
  let misdirected = Output {
    ..fee_output(claim_fee, campaign_policy),
    address: address.from_verification_key(scenario.authority_hash),
  }
  claim([item_a()], with_output(claim_a_tx(), 2, misdirected))
}

test test_vd06_a_batch_over_the_limit_is_rejected() fail {
  let small = CampaignDatum { ..datum(fixtures.root_0), max_claims_per_tx: 1 }
  let cont = Output {
    ..continuation(fixtures.root_2, fixtures.total_a + fixtures.total_b, 2),
    datum: InlineDatum(
      CampaignDatum { ..datum(fixtures.root_2), max_claims_per_tx: 1 },
    ),
  }
  validate_claim(
    params(),
    small,
    own_ref(),
    [item_a(), item_b()],
    with_output(claim_ab_tx(), 0, cont),
  )
}

test test_vd06_an_empty_batch_is_rejected() fail {
  let idle = Transaction {
    ..claim_a_tx(),
    outputs: [continuation(fixtures.root_0, 0, 0)],
  }
  claim([], idle)
}

test test_vd06_a_campaign_utxo_without_the_thread_token_is_rejected() fail {
  let nft = assets.from_asset(campaign_policy, token_name, 1)
  let bare_input = Input {
    ..campaign_input(),
    output: Output {
      ..campaign_input().output,
      value: assets.merge(campaign_input().output.value, assets.negate(nft)),
    },
  }
  let cont = continuation(fixtures.root_1, fixtures.total_a, 1)
  let bare_cont = Output {
    ..cont,
    value: assets.merge(cont.value, assets.negate(nft)),
  }
  claim(
    [item_a()],
    Transaction {
      ..with_output(claim_a_tx(), 0, bare_cont),
      inputs: [bare_input],
    },
  )
}

test test_vd06_a_leaf_that_commits_ada_is_rejected() fail {
  let ada_bundle = [
    VestedAsset { policy: "", name: "", total: fixtures.total_e },
  ]
  let schedule: Data = vesting.VestingDatum {
    beneficiary: VerificationKey(fixtures.hash_e),
    locker: authority(),
    vesting: ada_bundle,
    start_time: upper,
    end_time: upper + scenario.duration,
    recovery_time: upper + scenario.duration + scenario.grace,
  }
  let position = Output {
    address: scenario.vesting_address(),
    value: assets.from_lovelace(reserve + fixtures.total_e),
    datum: InlineDatum(schedule),
    reference_script: None,
  }
  let cont = Output {
    ..continuation(fixtures.root_e, 0, 0),
    value: assets.merge(
      scenario.campaign_value(),
      assets.negate(assets.from_lovelace(reserve + fixtures.total_e)),
    ),
  }
  let item = ClaimItem {
    beneficiary: VerificationKey(fixtures.hash_e),
    bundle: ada_bundle,
    proof: fixtures.proof_e_0(),
  }
  claim(
    [item],
    Transaction {
      ..claim_a_tx(),
      outputs: [cont, position, fee_output(claim_fee, campaign_policy)],
    },
  )
}

test test_vd06_vesting_output_at_a_key_address_is_rejected() fail {
  let wrong = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    address: scenario.fee_address(),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, wrong))
}

test test_vd06_vesting_output_with_a_datum_hash_is_rejected() fail {
  let hashed = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    datum: DatumHash(#"aa"),
  }
  claim([item_a()], with_output(claim_a_tx(), 1, hashed))
}

test test_vd06_vesting_output_without_a_datum_is_rejected() fail {
  let bare = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    datum: NoDatum,
  }
  claim([item_a()], with_output(claim_a_tx(), 1, bare))
}

test test_vd06_vesting_output_with_a_stake_credential_is_rejected() fail {
  let staked = Output {
    ..vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
    address: Address {
      payment_credential: Script(vesting_hash),
      stake_credential: Some(address.Inline(VerificationKey(fixtures.hash_b))),
    },
  }
  claim([item_a()], with_output(claim_a_tx(), 1, staked))
}

test test_vd06_a_second_output_at_the_campaign_address_is_rejected() fail {
  let tx = claim_a_tx()
  claim(
    [item_a()],
    Transaction {
      ..tx,
      outputs: list.concat(
        tx.outputs,
        [continuation(fixtures.root_1, fixtures.total_a, 1)],
      ),
    },
  )
}

test test_vd09_fee_output_with_a_datum_hash_is_rejected() fail {
  let hashed = Output {
    ..fee_output(claim_fee, campaign_policy),
    datum: DatumHash(#"aa"),
  }
  claim([item_a()], with_output(claim_a_tx(), 2, hashed))
}

test test_vd09_fee_output_without_a_datum_is_rejected() fail {
  let bare = Output { ..fee_output(claim_fee, campaign_policy), datum: NoDatum }
  claim([item_a()], with_output(claim_a_tx(), 2, bare))
}

test a_negative_settings_fee_is_charged_at_the_ceiling() {
  let tx = Transaction {
    ..with_output(claim_a_tx(), 2, fee_output(1_000_000, campaign_policy)),
    reference_inputs: [scenario.settings_with(creation_fee, -1)],
  }
  claim([item_a()], tx)
}

test test_vd09_a_negative_settings_fee_counts_as_the_ceiling() fail {
  let tx = Transaction {
    ..with_output(claim_a_tx(), 2, fee_output(999_999, campaign_policy)),
    reference_inputs: [scenario.settings_with(creation_fee, -1)],
  }
  claim([item_a()], tx)
}

test test_vd05_create_without_an_upper_bound_is_rejected() fail {
  create(Transaction { ..create_tx(), validity_range: interval.after(lower) })
}

test test_vd06_continuation_with_a_reference_script_is_rejected() fail {
  let scripted = Output {
    ..continuation(fixtures.root_1, fixtures.total_a, 1),
    reference_script: Some(vesting_hash),
  }
  claim([item_a()], with_output(claim_a_tx(), 0, scripted))
}

test claim_fee_is_capped_at_the_compiled_ceiling() {
  let tx = Transaction {
    ..with_output(claim_a_tx(), 2, fee_output(1_000_000, campaign_policy)),
    reference_inputs: [scenario.settings_with(creation_fee, 5_000_000)],
  }
  claim([item_a()], tx)
}

test test_vd09_a_fee_below_the_ceiling_is_rejected_when_settings_exceed_it() fail {
  let tx = Transaction {
    ..with_output(claim_a_tx(), 2, fee_output(999_999, campaign_policy)),
    reference_inputs: [scenario.settings_with(creation_fee, 5_000_000)],
  }
  claim([item_a()], tx)
}

// ------------------------------------ Close ----------------------------------

fn close(quantity: Int, name: ByteArray) -> Bool {
  rules.validate_close(
    params(),
    campaign_policy,
    Transaction {
      ..sweep_tx(),
      mint: assets.from_asset(campaign_policy, name, quantity),
    },
  )
}

test close_burns_the_thread_token() {
  close(-1, token_name)
}

test test_vd07_close_that_mints_is_rejected() fail {
  close(1, token_name)
}

test test_vd07_close_of_another_token_is_rejected() fail {
  close(-1, "OTHER")
}

// ------------------------------------ Bundles --------------------------------

fn asset(policy: ByteArray, name: ByteArray) -> VestedAsset {
  VestedAsset { policy, name, total: 1 }
}

test bundle_of_one_asset_is_ok() {
  rules.bundle_ok([asset(fixtures.policy, "A")], 8, campaign_policy)
}

test test_vd06_empty_bundle_is_not_ok() fail {
  rules.bundle_ok([], 8, campaign_policy)
}

test test_vd06_bundle_with_ada_is_not_ok() fail {
  rules.bundle_ok([asset("", "")], 8, campaign_policy)
}

test test_vd06_bundle_out_of_order_is_not_ok() fail {
  rules.bundle_ok(
    [asset(fixtures.policy, "B"), asset(fixtures.policy, "A")],
    8,
    campaign_policy,
  )
}

test test_vd06_bundle_with_a_repeated_asset_is_not_ok() fail {
  rules.bundle_ok(
    [asset(fixtures.policy, "A"), asset(fixtures.policy, "A")],
    8,
    campaign_policy,
  )
}

test test_vd06_bundle_over_the_length_cap_is_not_ok() fail {
  rules.bundle_ok(
    [asset(fixtures.policy, "A"), asset(fixtures.policy, "B")],
    1,
    campaign_policy,
  )
}

test test_vd06_bundle_with_a_negative_total_is_not_ok() fail {
  rules.bundle_ok(
    [VestedAsset { policy: fixtures.policy, name: "A", total: -1 }],
    8,
    campaign_policy,
  )
}

test test_vd06_bundle_with_a_zero_total_is_not_ok() fail {
  rules.bundle_ok(
    [VestedAsset { policy: fixtures.policy, name: "A", total: 0 }],
    8,
    campaign_policy,
  )
}

test test_vd06_bundle_with_the_thread_token_is_not_ok() fail {
  rules.bundle_ok([asset(campaign_policy, token_name)], 8, campaign_policy)
}

// ------------------------------------ Sweep ----------------------------------

fn sweep(tx: Transaction) -> Bool {
  validate_sweep(params(), datum(fixtures.root_0), own_ref(), tx)
}

test sweep_after_the_deadline() {
  sweep(sweep_tx())
}

test test_vd07_sweep_before_the_deadline_is_rejected() fail {
  sweep(
    Transaction { ..sweep_tx(), validity_range: interval.after(deadline - 1) },
  )
}

test test_vd07_sweep_at_the_deadline_is_rejected() fail {
  sweep(Transaction { ..sweep_tx(), validity_range: interval.after(deadline) })
}

test test_vd07_sweep_without_a_lower_bound_is_rejected() fail {
  sweep(Transaction { ..sweep_tx(), validity_range: interval.everything })
}

test test_vd08_sweep_without_the_authority_is_rejected() fail {
  sweep(Transaction { ..sweep_tx(), extra_signatories: [] })
}

test test_vd08_sweep_signed_by_someone_else_is_rejected() fail {
  sweep(Transaction { ..sweep_tx(), extra_signatories: [fixtures.hash_a] })
}

test test_vd07_sweep_that_keeps_the_thread_token_is_rejected() fail {
  sweep(Transaction { ..sweep_tx(), mint: assets.zero })
}

// ------------------------------------ Create ---------------------------------

fn create(tx: Transaction) -> Bool {
  validate_create(params(), seed_ref(), campaign_policy, tx)
}

fn created(tx: Transaction, replacement: Output) -> Transaction {
  with_output(tx, 0, replacement)
}

test create_a_funded_campaign() {
  create(create_tx())
}

test test_vd05_create_without_spending_the_seed_is_rejected() fail {
  validate_create(
    params(),
    OutputReference { transaction_id: #"99", output_index: 0 },
    campaign_policy,
    create_tx(),
  )
}

test test_vd05_minting_two_thread_tokens_is_rejected() fail {
  create(
    Transaction {
      ..create_tx(),
      mint: assets.from_asset(campaign_policy, token_name, 2),
    },
  )
}

test test_vd05_create_without_the_authority_is_rejected() fail {
  create(Transaction { ..create_tx(), extra_signatories: [] })
}

test test_vd05_underfunded_tokens_are_rejected() fail {
  let poor = Output {
    ..scenario_campaign_output(),
    value: assets.from_lovelace(30_000_000)
      |> assets.add(fixtures.policy, fixtures.asset_name, 1)
      |> assets.add(campaign_policy, token_name, 1),
  }
  create(created(create_tx(), poor))
}

test test_vd05_underfunded_reserves_are_rejected() fail {
  let poor = Output {
    ..scenario_campaign_output(),
    value: assets.from_lovelace(3 * reserve)
      |> assets.add(
          fixtures.policy,
          fixtures.asset_name,
          fixtures.total_a + fixtures.total_b + fixtures.total_c,
        )
      |> assets.add(campaign_policy, token_name, 1),
  }
  create(created(create_tx(), poor))
}

test test_vd05_zero_duration_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(CampaignDatum { ..datum(fixtures.root_0), duration: 0 }),
    ),
  )
}

test test_vd05_zero_grace_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(CampaignDatum { ..datum(fixtures.root_0), grace: 0 }),
    ),
  )
}

test test_vd05_deadline_in_the_past_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(
        CampaignDatum { ..datum(fixtures.root_0), claim_deadline: upper },
      ),
    ),
  )
}

test test_vd05_zero_range_width_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(CampaignDatum { ..datum(fixtures.root_0), max_range_width: 0 }),
    ),
  )
}

test test_vd05_a_root_of_the_wrong_length_is_rejected() fail {
  create(created(create_tx(), with_datum(datum(#"00"))))
}

test test_vd05_zero_leaves_are_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(CampaignDatum { ..datum(fixtures.root_0), leaves: 0 }),
    ),
  )
}

test test_vd05_a_zero_batch_limit_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(
        CampaignDatum { ..datum(fixtures.root_0), max_claims_per_tx: 0 },
      ),
    ),
  )
}

test test_vd05_negative_reserve_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(CampaignDatum { ..datum(fixtures.root_0), reserve: -1 }),
    ),
  )
}

test test_vd05_campaign_at_another_address_is_rejected() fail {
  create(
    created(
      create_tx(),
      Output {
        ..scenario_campaign_output(),
        address: address.from_script(vesting_hash),
      },
    ),
  )
}

test test_vd05_campaign_with_a_reference_script_is_rejected() fail {
  create(
    created(
      create_tx(),
      Output {
        ..scenario_campaign_output(),
        reference_script: Some(vesting_hash),
      },
    ),
  )
}

test test_vd09_create_without_the_fee_is_rejected() fail {
  create(Transaction { ..create_tx(), outputs: [scenario_campaign_output()] })
}

test test_vd09_create_with_a_reduced_fee_is_rejected() fail {
  create(
    with_output(create_tx(), 1, fee_output(creation_fee - 1, campaign_policy)),
  )
}

fn scenario_campaign_output() -> Output {
  Output {
    address: campaign_address(),
    value: scenario.campaign_value(),
    datum: InlineDatum(datum(fixtures.root_0)),
    reference_script: None,
  }
}

fn with_datum(d: CampaignDatum) -> Output {
  Output { ..scenario_campaign_output(), datum: InlineDatum(d) }
}

// ------------------------- Two campaigns in one transaction ------------------

fn claim_from(ref: OutputReference, tx: Transaction) -> Bool {
  validate_claim(params(), datum(fixtures.root_0), ref, [item_a()], tx)
}

fn position() -> Output {
  vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper)
}

/// Two campaigns of one sponsor (same parameters, other thread token) spent
/// together, each claiming the same leaf bundle for the same beneficiary.
fn two_campaigns(outputs: List<Output>) -> Transaction {
  Transaction {
    ..claim_a_tx(),
    inputs: [campaign_input(), scenario.campaign_input_b()],
    outputs,
  }
}

fn cont_a() -> Output {
  continuation(fixtures.root_1, fixtures.total_a, 1)
}

fn cont_b() -> Output {
  scenario.continuation_b(fixtures.root_1, fixtures.total_a, 1)
}

fn fee_a() -> Output {
  fee_output(claim_fee, campaign_policy)
}

fn fee_b() -> Output {
  fee_output(claim_fee, scenario.campaign_policy_b)
}

fn both_accept(tx: Transaction) -> Bool {
  claim_from(own_ref(), tx) && claim_from(scenario.own_ref_b(), tx)
}

test two_campaigns_each_with_its_own_position_and_fee() {
  both_accept(
    two_campaigns(
      [cont_a(), position(), cont_b(), position(), fee_a(), fee_b()],
    ),
  )
}

test test_vd06_two_campaigns_cannot_share_one_vesting_output() fail {
  both_accept(two_campaigns([cont_a(), position(), cont_b(), fee_a(), fee_b()]))
}

test test_vd06_two_campaigns_cannot_share_one_vesting_output_in_any_order() fail {
  both_accept(two_campaigns([cont_a(), cont_b(), position(), fee_a(), fee_b()]))
}

test test_vd09_two_campaigns_cannot_share_one_fee_output() fail {
  both_accept(
    two_campaigns([cont_a(), position(), cont_b(), position(), fee_a()]),
  )
}

test test_vd07_sweep_of_a_utxo_without_the_thread_token_is_rejected() fail {
  let nft = assets.from_asset(campaign_policy, token_name, 1)
  let bare = Input {
    ..campaign_input(),
    output: Output {
      ..campaign_input().output,
      value: assets.merge(campaign_input().output.value, assets.negate(nft)),
    },
  }
  sweep(Transaction { ..sweep_tx(), inputs: [bare] })
}

test test_vd05_reserve_below_the_floor_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(CampaignDatum { ..datum(fixtures.root_0), reserve: 1_999_999 }),
    ),
  )
}

test test_vd05_batch_limit_above_the_ceiling_is_rejected() fail {
  create(
    created(
      create_tx(),
      with_datum(
        CampaignDatum { ..datum(fixtures.root_0), max_claims_per_tx: 13 },
      ),
    ),
  )
}

test create_with_the_smallest_allowed_reserve_and_the_largest_batch() {
  create(
    created(
      create_tx(),
      with_datum(
        CampaignDatum {
          ..datum(fixtures.root_0),
          reserve: 2_000_000,
          max_claims_per_tx: 12,
        },
      ),
    ),
  )
}

// ------------------------------ Campaign assets ------------------------------

fn kinds(count: Int) -> List<VestedAsset> {
  list.map(
    list.range(1, count),
    fn(i) {
      VestedAsset {
        policy: fixtures.policy,
        name: bytearray.push("", i),
        total: 1,
      }
    },
  )
}

fn campaign_of(count: Int) -> Transaction {
  let held = list.foldl(
    kinds(count),
    assets.from_lovelace(30_000_000)
      |> assets.add(campaign_policy, token_name, 1),
    fn(asset, acc) { assets.add(acc, asset.policy, asset.name, asset.total) },
  )
  created(
    create_tx(),
    Output {
      ..with_datum(
        CampaignDatum { ..datum(fixtures.root_0), allocated: kinds(count) },
      ),
      value: held,
    },
  )
}

test create_with_the_most_campaign_assets() {
  create(campaign_of(4))
}

test test_vd05_too_many_campaign_assets_are_rejected() fail {
  create(campaign_of(5))
}

// ------------------------------ Validity range width -------------------------

fn with_width(width: Int) -> Transaction {
  created(
    create_tx(),
    with_datum(
      CampaignDatum { ..datum(fixtures.root_0), max_range_width: width },
    ),
  )
}

test create_with_the_widest_allowed_range() {
  create(with_width(3_600_000))
}

test test_vd05_range_width_above_the_ceiling_is_rejected() fail {
  create(with_width(3_600_001))
}
