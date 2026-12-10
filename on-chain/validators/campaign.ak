use aiken/crypto.{ScriptHash}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use vested_drops/rules.{
  Params, validate_claim, validate_close, validate_create, validate_sweep,
}
use vested_drops/types.{
  CampaignDatum, Claim, Close, Create, MintAction, SpendAction, Sweep,
}

/// Vested Drops campaign: mint side creates and closes the thread NFT, spend
/// side moves claimed leaves into vesting positions or sweeps the remainder.
/// See `spec/vested-drops.md`.
validator campaign(
  seed_utxo: OutputReference,
  token_name: AssetName,
  vesting_script_hash: ScriptHash,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  max_creation_fee: Int,
  max_claim_fee: Int,
) {
  mint(redeemer: MintAction, policy_id: PolicyId, tx: Transaction) {
    let params = Params {
      token_name,
      vesting_script_hash,
      settings_policy,
      settings_token_name,
      max_creation_fee,
      max_claim_fee,
    }
    when redeemer is {
      Create -> validate_create(params, seed_utxo, policy_id, tx)
      Close -> validate_close(params, policy_id, tx)
    }
  }

  spend(
    datum: Option<CampaignDatum>,
    redeemer: SpendAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    let params = Params {
      token_name,
      vesting_script_hash,
      settings_policy,
      settings_token_name,
      max_creation_fee,
      max_claim_fee,
    }
    when redeemer is {
      Claim(items) -> validate_claim(params, datum, own_ref, items, tx)
      Sweep -> validate_sweep(params, datum, own_ref, tx)
    }
  }

  else(_) {
    fail
  }
}
