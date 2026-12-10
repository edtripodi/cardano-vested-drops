//// Generated MPF fixtures for the tests: leaves a, b, c and e over one asset.
//// Leaf key = kind byte ++ credential hash; value = blake2b_256(CBOR(bundle)).

use aiken/merkle_patricia_forestry.{Branch, Proof}

pub const policy = #"11111111111111111111111111111111111111111111111111111111"

pub const asset_name = "TOK"

pub const hash_a = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const hash_b = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const hash_c = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const hash_e = #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

/// Leaf e commits a bundle of 5 lovelace, which the protocol must refuse.
pub const total_e = 5

pub const total_a = 1000

pub const total_b = 2500

pub const total_c = 700

pub const value_a =
  #"b4f6e881f952422fd2c395e9220398da4347635dd55795159d61e31858295b59"

pub const value_b =
  #"5e4819f6f9ac8c3f9b66b31b3cb774b212c88ee6e1edb9da5f9727f01521092b"

/// Root of the full tree.
pub const root_0 =
  #"c59314837be1fce2ecc5829a31f0065487c785af2a5dc7f5caaf25cd65a2ec62"

/// After leaf a is claimed.
pub const root_1 =
  #"e6d7b329e37bd80350e24badb282ad047e593e759d7696fa2806947f67f29e8e"

/// After leaves a and b are claimed.
pub const root_2 =
  #"6fe80421971498b2e18a30a9e51fe411080bddf33c177687484568c9db831889"

/// After leaf e is claimed (from `root_0`).
pub const root_e =
  #"597851adca7d574d9d0c6230ab504d35f28e096eb0e1eea72dbe5e8ba0706a98"

/// A tree that commits a different bundle for leaf b: same leaf a, other siblings.
pub const root_other =
  #"1503b1f44ac0a27107a5c51fe32e443b8e13caed2f30ec8e2e72a581bac3b2a8"

/// Leaf a against `root_0`.
pub fn proof_a_0() -> Proof {
  [
    Branch {
      skip: 0,
      neighbors: #"f7f5abc2807c871f5f1044b08a31403e2719c6ec34a853b725f3585cc8fb83a8186f708a22733f4849f919c3d5c21de8a35a02fb63ec73380454981935a4395a0eb923b0cbd24df54401d998531feead35a47a99f4deed205de4af81120f9761f3397c40dbd91b3f313ce52f6736669f4cc1e35f9ca854226e2d3ede10ff3830",
    },
  ]
}

/// Leaf e against `root_0`.
pub fn proof_e_0() -> Proof {
  [
    Branch {
      skip: 0,
      neighbors: #"ab63a7c55598b641a96a9be30470e5a509146acc00a917ce629bf2af9444182885c09af929492a871e4fae32d9d5c36e352471cd659bcdb61de08f1722acc3b10eb923b0cbd24df54401d998531feead35a47a99f4deed205de4af81120f97610000000000000000000000000000000000000000000000000000000000000000",
    },
  ]
}

/// Leaf b against `root_0`.
pub fn proof_b_0() -> Proof {
  [
    Branch {
      skip: 0,
      neighbors: #"f7f5abc2807c871f5f1044b08a31403e2719c6ec34a853b725f3585cc8fb83a8186f708a22733f4849f919c3d5c21de8a35a02fb63ec73380454981935a4395a0eb923b0cbd24df54401d998531feead35a47a99f4deed205de4af81120f976149adba7e244886f46be10ff3aacd84f7873d3e3fe7a7c4d2bd5337427f83b5a0",
    },
  ]
}

/// Leaf b against `root_1`.
pub fn proof_b_1() -> Proof {
  [
    Branch {
      skip: 0,
      neighbors: #"f7f5abc2807c871f5f1044b08a31403e2719c6ec34a853b725f3585cc8fb83a8186f708a22733f4849f919c3d5c21de8a35a02fb63ec73380454981935a4395a0eb923b0cbd24df54401d998531feead35a47a99f4deed205de4af81120f97613de51698565011ecc387a90026debfb0d542fbce0fcdfb5ea68630b42c331548",
    },
  ]
}

/// Leaf a against `root_1`, where it already holds the claimed marker.
pub fn proof_a_1() -> Proof {
  [
    Branch {
      skip: 0,
      neighbors: #"f7f5abc2807c871f5f1044b08a31403e2719c6ec34a853b725f3585cc8fb83a8186f708a22733f4849f919c3d5c21de8a35a02fb63ec73380454981935a4395a0eb923b0cbd24df54401d998531feead35a47a99f4deed205de4af81120f9761f3397c40dbd91b3f313ce52f6736669f4cc1e35f9ca854226e2d3ede10ff3830",
    },
  ]
}

/// Leaf a against `root_other`.
pub fn proof_a_other() -> Proof {
  [
    Branch {
      skip: 0,
      neighbors: #"f7f5abc2807c871f5f1044b08a31403e2719c6ec34a853b725f3585cc8fb83a8186f708a22733f4849f919c3d5c21de8a35a02fb63ec73380454981935a4395a0eb923b0cbd24df54401d998531feead35a47a99f4deed205de4af81120f9761a05835d87eae2778c610c86d65d5e8f575e7b07777a58a772b473764fe059709",
    },
  ]
}
