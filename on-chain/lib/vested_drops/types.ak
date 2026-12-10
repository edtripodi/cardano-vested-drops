use aiken/merkle_patricia_forestry.{Proof}
use cardano/address.{Address, Credential}
use cardano/assets.{PolicyId}
use contracts_library/vesting/types.{VestedAsset} as vesting

/// Inline datum of the campaign UTxO. Only `root` changes between transitions.
pub type CampaignDatum {
  root: ByteArray,
  authority: Credential,
  duration: Int,
  grace: Int,
  claim_deadline: Int,
  max_range_width: Int,
  reserve: Int,
  allocated: List<VestedAsset>,
  leaves: Int,
  max_claims_per_tx: Int,
}

pub type ClaimItem {
  beneficiary: Credential,
  bundle: List<VestedAsset>,
  proof: Proof,
}

pub type SpendAction {
  Claim(List<ClaimItem>)
  Sweep
}

pub type MintAction {
  Create
  Close
}

/// Inline datum on every fee output; binds the fee to one campaign, which the
/// policy id of its thread token identifies.
pub type FeeTag {
  campaign: PolicyId,
}

/// The `current` value of the Settings UTxO.
pub type FeeSettings {
  creation_fee: Int,
  claim_fee: Int,
  fee_address: Address,
}
