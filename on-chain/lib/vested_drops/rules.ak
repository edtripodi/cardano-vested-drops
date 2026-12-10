use aiken/cbor
use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash, blake2b_256}
use aiken/interval.{Finite}
use aiken/merkle_patricia_forestry.{MerklePatriciaForestry} as mpf
use aiken/primitive/bytearray
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{
  InlineDatum, Output, OutputReference, Transaction, find_input,
}
use contracts_library/authorization.{is_authorized}
use contracts_library/settings/utils.{get_settings_datum}
use contracts_library/vesting/linear.{bundle_well_formed}
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting
use vested_drops/types.{CampaignDatum, ClaimItem, FeeSettings, FeeTag}

/// The value a leaf holds once it has been claimed. No 32-byte hash equals it.
pub const claimed_marker = #"00"

/// Longest validity range a claim may use. The claim's upper bound is the start
/// of every position it creates, so anyone who claims can delay a beneficiary's
/// schedule by up to this much.
pub const max_range_width_ceiling = 3_600_000

/// Ledger minimum of a vesting output, measured on a devnet (4 310 lovelace per
/// byte, 32-byte asset names): 1.98 ada with 1 asset, 3.94 ada with 4, 5.24 with 6.
pub const max_assets_per_leaf = 4

/// The campaign UTxO also carries the thread token and a datum that lists these
/// assets: 4.15 ada with 4 assets, 6.76 with 8 (same measurement).
pub const max_campaign_assets = 4

/// Ada that must stay in the campaign UTxO on top of the per-claim reserves,
/// so the continuation of the last claim still meets the ledger minimum of a
/// campaign with `max_campaign_assets` assets (4.15 ada).
pub const min_campaign_lovelace = 5_000_000

/// Ledger minimum of the smallest vesting output (1 asset, 1.98 ada). A sponsor
/// whose leaves carry more assets needs a larger reserve; the validator cannot
/// compute the minimum, so a reserve that is too small blocks the claims of the
/// leaves it does not cover until the sweep.
pub const min_reserve = 2_000_000

/// Devnet, 1 000 leaves. With the script attached 8 claims take 14 627 of the
/// 16 384 bytes and 12 do not fit. With the script as a reference script 12
/// claims take 9 564 bytes (58%), 6.5 M memory (47%) and 2.2 G steps (22%), about
/// 680 bytes per claim; 16 would leave under 30% of the size limit free.
pub const max_claims_ceiling = 12

pub type Params {
  token_name: AssetName,
  vesting_script_hash: ScriptHash,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  max_creation_fee: Int,
  max_claim_fee: Int,
}

// ---------------------------------- Create -----------------------------------

pub fn validate_create(
  params: Params,
  seed_utxo: OutputReference,
  policy: PolicyId,
  tx: Transaction,
) -> Bool {
  expect [Pair(name, quantity)] = tx.mint
    |> assets.tokens(policy)
    |> dict.to_pairs
  expect Some(_) = list.find(
    tx.inputs,
    fn(input) { input.output_reference == seed_utxo },
  )
  expect [campaign_output] = list.filter(
    tx.outputs,
    fn(output) {
      assets.quantity_of(output.value, policy, params.token_name) == 1
    },
  )
  expect InlineDatum(raw) = campaign_output.datum
  expect datum: CampaignDatum = raw
  let upper = upper_bound(tx)
  let settings = fee_settings(params, tx)
  name == params.token_name && quantity == 1 && campaign_output.address == Address {
    payment_credential: Script(policy),
    stake_credential: None,
  } && campaign_output.reference_script == None && datum_well_formed(
    datum,
    upper,
    policy,
  ) && funded(campaign_output.value, datum) && is_authorized(
    datum.authority,
    tx.extra_signatories,
    tx.withdrawals,
  ) && fees_paid(tx, settings, policy) >= fee_floor(
    settings.creation_fee,
    params.max_creation_fee,
  )
}

fn datum_well_formed(datum: CampaignDatum, upper: Int, policy: PolicyId) -> Bool {
  bytearray.length(datum.root) == 32 && datum.duration > 0 && datum.grace > 0 && datum.max_range_width > 0 && datum.max_range_width <= max_range_width_ceiling && datum.reserve >= min_reserve && datum.leaves >= 1 && datum.max_claims_per_tx >= 1 && datum.max_claims_per_tx <= max_claims_ceiling && datum.claim_deadline > upper && bundle_ok(
    datum.allocated,
    max_campaign_assets,
    policy,
  )
}

fn funded(value: Assets, datum: CampaignDatum) -> Bool {
  assets.lovelace_of(value) >= datum.leaves * datum.reserve + min_campaign_lovelace && list.all(
    datum.allocated,
    fn(asset) {
      assets.quantity_of(value, asset.policy, asset.name) >= asset.total
    },
  )
}

// ---------------------------------- Claim ------------------------------------

pub fn validate_claim(
  params: Params,
  datum: CampaignDatum,
  own_ref: OutputReference,
  items: List<ClaimItem>,
  tx: Transaction,
) -> Bool {
  expect Some(own_input) = find_input(tx.inputs, own_ref)
  let own_address = own_input.output.address
  expect Script(policy) = own_address.payment_credential
  expect
    assets.quantity_of(own_input.output.value, policy, params.token_name) == 1
  let lower = lower_bound(tx)
  let upper = upper_bound(tx)
  let count = list.length(items)
  expect count >= 1 && count <= datum.max_claims_per_tx
  expect upper - lower <= datum.max_range_width && upper <= datum.claim_deadline
  expect [_, ..following] = list.drop_while(
    tx.outputs,
    fn(output) { output.address != own_address },
  )
  let (trie, claimed) = apply_items(
    params,
    policy,
    datum,
    items,
    following,
    upper,
    mpf.from_root(datum.root),
    assets.zero,
  )
  expect [continuation] = list.filter(
    tx.outputs,
    fn(output) { output.address == own_address },
  )
  expect InlineDatum(raw) = continuation.datum
  expect next_datum: CampaignDatum = raw
  let settings = fee_settings(params, tx)
  next_datum == CampaignDatum { ..datum, root: mpf.root(trie) } && continuation.reference_script == None && assets.merge(
    continuation.value,
    claimed,
  ) == own_input.output.value && fees_paid(tx, settings, policy) >= fee_floor(
    settings.claim_fee,
    params.max_claim_fee,
  ) * count
}

/// Item k is paid by the k-th output after the campaign's own continuation, so
/// two campaigns spent together can never point at the same vesting output.
fn apply_items(
  params: Params,
  policy: PolicyId,
  datum: CampaignDatum,
  items: List<ClaimItem>,
  following: List<Output>,
  start: Int,
  trie: MerklePatriciaForestry,
  claimed: Assets,
) -> (MerklePatriciaForestry, Assets) {
  when items is {
    [] -> (trie, claimed)
    [item, ..rest] -> {
      expect [output, ..after] = following
      expect bundle_ok(item.bundle, max_assets_per_leaf, policy)
      expect vesting_output_ok(params, datum, item, start, output)
      let value = blake2b_256(cbor.serialise(item.bundle))
      let next = mpf.update(
        trie,
        leaf_key(item.beneficiary),
        item.proof,
        value,
        claimed_marker,
      )
      apply_items(
        params,
        policy,
        datum,
        rest,
        after,
        start,
        next,
        assets.merge(claimed, leaf_value(item.bundle, datum.reserve)),
      )
    }
  }
}

fn vesting_output_ok(
  params: Params,
  datum: CampaignDatum,
  item: ClaimItem,
  start: Int,
  output: Output,
) -> Bool {
  let end = start + datum.duration
  let expected: Data = VestingDatum {
    beneficiary: item.beneficiary,
    locker: datum.authority,
    vesting: item.bundle,
    start_time: start,
    end_time: end,
    recovery_time: end + datum.grace,
  }
  output.address == Address {
    payment_credential: Script(params.vesting_script_hash),
    stake_credential: None,
  } && output.datum == InlineDatum(expected) && output.reference_script == None && output.value == leaf_value(
    item.bundle,
    datum.reserve,
  )
}

fn leaf_key(beneficiary: Credential) -> ByteArray {
  when beneficiary is {
    VerificationKey(hash) -> bytearray.concat(#"00", hash)
    Script(hash) -> bytearray.concat(#"01", hash)
  }
}

fn leaf_value(bundle: List<VestedAsset>, reserve: Int) -> Assets {
  list.foldl(
    bundle,
    assets.from_lovelace(reserve),
    fn(asset, acc) { assets.add(acc, asset.policy, asset.name, asset.total) },
  )
}

/// Non-empty, well ordered, bounded, and without ada: ada travels as `reserve`.
/// A bundle is non-empty, within `max_length`, well formed, and holds only
/// assets with a positive total that are neither ada nor the campaign's own
/// thread token (a leaf paying out the token would strand the campaign).
pub fn bundle_ok(
  bundle: List<VestedAsset>,
  max_length: Int,
  own_policy: PolicyId,
) -> Bool {
  bundle != [] && list.length(bundle) <= max_length && bundle_well_formed(
    bundle,
  ) && list.all(
    bundle,
    fn(asset) {
      asset.policy != assets.ada_policy_id && asset.policy != own_policy && asset.total > 0
    },
  )
}

// ---------------------------------- Sweep ------------------------------------

pub fn validate_sweep(
  params: Params,
  datum: CampaignDatum,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(own_input) = find_input(tx.inputs, own_ref)
  expect Script(policy) = own_input.output.address.payment_credential
  expect
    assets.quantity_of(own_input.output.value, policy, params.token_name) == 1
  lower_bound(tx) > datum.claim_deadline && is_authorized(
    datum.authority,
    tx.extra_signatories,
    tx.withdrawals,
  ) && assets.quantity_of(tx.mint, policy, params.token_name) == -1
}

pub fn validate_close(params: Params, policy: PolicyId, tx: Transaction) -> Bool {
  expect [Pair(name, quantity)] = tx.mint
    |> assets.tokens(policy)
    |> dict.to_pairs
  name == params.token_name && quantity == -1
}

// ---------------------------------- Shared -----------------------------------

fn lower_bound(tx: Transaction) -> Int {
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type
  lower
}

fn upper_bound(tx: Transaction) -> Int {
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  upper
}

fn fee_settings(params: Params, tx: Transaction) -> FeeSettings {
  let settings = get_settings_datum(
    tx,
    params.settings_policy,
    params.settings_token_name,
  )
  expect fee_settings: FeeSettings = settings.current
  fee_settings
}

/// A floor outside `0..=ceiling` counts as the ceiling.
fn fee_floor(fee: Int, ceiling: Int) -> Int {
  if fee < 0 || fee > ceiling {
    ceiling
  } else {
    fee
  }
}

fn fees_paid(tx: Transaction, settings: FeeSettings, policy: PolicyId) -> Int {
  let tag: Data = FeeTag { campaign: policy }
  list.foldl(
    tx.outputs,
    0,
    fn(output, total) {
      if output.address == settings.fee_address && output.datum == InlineDatum(
        tag,
      ) {
        total + assets.lovelace_of(output.value)
      } else {
        total
      }
    },
  )
}
