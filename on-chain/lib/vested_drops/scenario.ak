//// Test scenario: a valid campaign, claim, sweep and create, to be mutated one
//// defence at a time by the tests.

use aiken/interval
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting
use vested_drops/fixtures
use vested_drops/rules.{Params}
use vested_drops/types.{CampaignDatum, ClaimItem, FeeSettings, FeeTag} as vd

pub const campaign_policy =
  #"c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0"

pub const token_name = "DROP"

pub const vesting_hash =
  #"e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5"

pub const settings_policy =
  #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e"

pub const settings_token = "SET"

pub const authority_hash =
  #"a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0"

pub const claim_fee = 500_000

pub const creation_fee = 1_000_000

pub const reserve = 2_000_000

pub const duration = 1_000

pub const grace = 500

pub const deadline = 10_000

pub const max_width = 100

pub const max_claims = 3

pub const lower = 1_000

pub const upper = 1_050

pub fn params() -> Params {
  Params {
    token_name,
    vesting_script_hash: vesting_hash,
    settings_policy,
    settings_token_name: settings_token,
    max_creation_fee: 2_000_000,
    max_claim_fee: 1_000_000,
  }
}

pub fn authority() -> Credential {
  VerificationKey(authority_hash)
}

pub fn campaign_address() -> Address {
  Address {
    payment_credential: Script(campaign_policy),
    stake_credential: None,
  }
}

pub fn vesting_address() -> Address {
  Address { payment_credential: Script(vesting_hash), stake_credential: None }
}

pub fn fee_address() -> Address {
  address.from_verification_key(
    #"fefefefefefefefefefefefefefefefefefefefefefefefefefefefe",
  )
}

pub fn own_ref() -> OutputReference {
  OutputReference { transaction_id: #"01", output_index: 0 }
}

pub fn seed_ref() -> OutputReference {
  OutputReference { transaction_id: #"02", output_index: 1 }
}

pub fn bundle(total: Int) -> List<VestedAsset> {
  [VestedAsset { policy: fixtures.policy, name: fixtures.asset_name, total }]
}

pub fn datum(root: ByteArray) -> CampaignDatum {
  CampaignDatum {
    root,
    authority: authority(),
    duration,
    grace,
    claim_deadline: deadline,
    max_range_width: max_width,
    reserve,
    allocated: bundle(fixtures.total_a + fixtures.total_b + fixtures.total_c),
    leaves: 3,
    max_claims_per_tx: max_claims,
  }
}

fn tokens(value: Assets, total: Int) -> Assets {
  assets.add(value, fixtures.policy, fixtures.asset_name, total)
}

/// What the campaign UTxO holds right after creation.
pub fn campaign_value() -> Assets {
  assets.from_lovelace(30_000_000)
    |> tokens(fixtures.total_a + fixtures.total_b + fixtures.total_c)
    |> assets.add(campaign_policy, token_name, 1)
}

/// What a vesting output must hold for a leaf of `total` tokens.
pub fn leaf_value(total: Int) -> Assets {
  assets.from_lovelace(reserve) |> tokens(total)
}

pub fn campaign_input() -> Input {
  Input {
    output_reference: own_ref(),
    output: Output {
      address: campaign_address(),
      value: campaign_value(),
      datum: InlineDatum(datum(fixtures.root_0)),
      reference_script: None,
    },
  }
}

pub fn settings_input() -> Input {
  settings_with(creation_fee, claim_fee)
}

pub fn settings_with(creation: Int, claim: Int) -> Input {
  let current: Data = FeeSettings {
    creation_fee: creation,
    claim_fee: claim,
    fee_address: fee_address(),
  }
  let settings_datum: Data = SettingsDatum {
    current,
    next: None,
    next_apply: None,
  }
  Input {
    output_reference: OutputReference { transaction_id: #"03", output_index: 0 },
    output: Output {
      address: address.from_script(
        #"5757575757575757575757575757575757575757575757575757575757",
      ),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(settings_policy, settings_token, 1),
      datum: InlineDatum(settings_datum),
      reference_script: None,
    },
  }
}

pub fn vesting_output(beneficiary: Credential, total: Int, start: Int) -> Output {
  let vesting_datum: Data = VestingDatum {
    beneficiary,
    locker: authority(),
    vesting: bundle(total),
    start_time: start,
    end_time: start + duration,
    recovery_time: start + duration + grace,
  }
  Output {
    address: vesting_address(),
    value: leaf_value(total),
    datum: InlineDatum(vesting_datum),
    reference_script: None,
  }
}

pub fn continuation(root: ByteArray, claimed_total: Int, claims: Int) -> Output {
  let claimed = assets.from_lovelace(claims * reserve) |> tokens(claimed_total)
  Output {
    address: campaign_address(),
    value: assets.merge(campaign_value(), assets.negate(claimed)),
    datum: InlineDatum(datum(root)),
    reference_script: None,
  }
}

pub fn fee_output(lovelace: Int, campaign: ByteArray) -> Output {
  let tag: Data = FeeTag { campaign }
  Output {
    address: fee_address(),
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

pub fn item_a() -> ClaimItem {
  ClaimItem {
    beneficiary: VerificationKey(fixtures.hash_a),
    bundle: bundle(fixtures.total_a),
    proof: fixtures.proof_a_0(),
  }
}

/// Leaf b claimed after leaf a, so its proof is against `root_1`.
pub fn item_b() -> ClaimItem {
  ClaimItem {
    beneficiary: VerificationKey(fixtures.hash_b),
    bundle: bundle(fixtures.total_b),
    proof: fixtures.proof_b_1(),
  }
}

pub fn claim_a_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [campaign_input()],
    reference_inputs: [settings_input()],
    outputs: [
      continuation(fixtures.root_1, fixtures.total_a, 1),
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
      fee_output(claim_fee, campaign_policy),
    ],
    validity_range: interval.between(lower, upper),
  }
}

pub fn claim_ab_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [campaign_input()],
    reference_inputs: [settings_input()],
    outputs: [
      continuation(fixtures.root_2, fixtures.total_a + fixtures.total_b, 2),
      vesting_output(VerificationKey(fixtures.hash_a), fixtures.total_a, upper),
      vesting_output(VerificationKey(fixtures.hash_b), fixtures.total_b, upper),
      fee_output(2 * claim_fee, campaign_policy),
    ],
    validity_range: interval.between(lower, upper),
  }
}

pub fn sweep_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [campaign_input()],
    mint: assets.from_asset(campaign_policy, token_name, -1),
    extra_signatories: [authority_hash],
    validity_range: interval.after(deadline + 1),
  }
}

pub fn create_tx() -> Transaction {
  let fresh = Output {
    address: campaign_address(),
    value: campaign_value(),
    datum: InlineDatum(datum(fixtures.root_0)),
    reference_script: None,
  }
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: seed_ref(),
        output: Output {
          address: fee_address(),
          value: assets.from_lovelace(50_000_000),
          datum: transaction.NoDatum,
          reference_script: None,
        },
      },
    ],
    reference_inputs: [settings_input()],
    outputs: [fresh, fee_output(creation_fee, campaign_policy)],
    mint: assets.from_asset(campaign_policy, token_name, 1),
    extra_signatories: [authority_hash],
    validity_range: interval.between(lower, upper),
  }
}

/// A second campaign of the same sponsor: same parameters, other thread token.
pub const campaign_policy_b =
  #"b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0"

pub fn campaign_address_b() -> Address {
  Address {
    payment_credential: Script(campaign_policy_b),
    stake_credential: None,
  }
}

pub fn own_ref_b() -> OutputReference {
  OutputReference { transaction_id: #"04", output_index: 0 }
}

pub fn campaign_input_b() -> Input {
  let value = assets.merge(
    campaign_value(),
    assets.negate(assets.from_asset(campaign_policy, token_name, 1)),
  )
    |> assets.add(campaign_policy_b, token_name, 1)
  Input {
    output_reference: own_ref_b(),
    output: Output {
      address: campaign_address_b(),
      value,
      datum: InlineDatum(datum(fixtures.root_0)),
      reference_script: None,
    },
  }
}

pub fn continuation_b(
  root: ByteArray,
  claimed_total: Int,
  claims: Int,
) -> Output {
  let cont = continuation(root, claimed_total, claims)
  let value = assets.merge(
    cont.value,
    assets.negate(assets.from_asset(campaign_policy, token_name, 1)),
  )
    |> assets.add(campaign_policy_b, token_name, 1)
  Output { ..cont, address: campaign_address_b(), value }
}
