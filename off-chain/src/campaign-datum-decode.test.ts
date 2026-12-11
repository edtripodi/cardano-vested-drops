import { mConStr0, mConStr1, mConStr2, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  type CampaignDatum,
  type Credential,
  DatumDecodeError,
  bundleData,
  campaignDatumData,
  credentialData,
  decodeCampaignDatum,
  decodeSettingsDatum,
  decodeVestingDatum,
  settingsDatumData,
  vestingDatumData,
} from "./campaign-data.js";

const policy = "11".repeat(28);
const key = (byte: string): Credential => ({ kind: "key", hash: byte.repeat(28) });
const script = (byte: string): Credential => ({ kind: "script", hash: byte.repeat(28) });

const datum: CampaignDatum = {
  root: "ab".repeat(32),
  authority: key("cd"),
  durationMs: 600_000,
  graceMs: 300_000,
  claimDeadlineMs: 1_797_000_000_000,
  maxRangeWidthMs: 3_600_000,
  reserve: 2_000_000n,
  allocated: [
    { policy, name: "544f4b", total: 3_500n },
    { policy: "22".repeat(28), name: "", total: 18_446_744_073_709_551_615n },
  ],
  leaves: 3,
  maxClaimsPerTx: 12,
};

const encode = (d: CampaignDatum) => serializeData(campaignDatumData(d));
const fieldsOf = (d: CampaignDatum): unknown[] => [...campaignDatumData(d).fields];
const withField = (index: number, value: unknown) => {
  const fields = fieldsOf(datum);
  fields[index] = value;
  return serializeData(mConStr0(fields as never[]));
};

describe("decodeCampaignDatum", () => {
  it("returns what campaignDatumData encoded", () => {
    expect(decodeCampaignDatum(encode(datum))).toEqual(datum);
  });

  it("reads a script authority and an empty allocation", () => {
    const other = { ...datum, authority: script("ee"), allocated: [] };
    expect(decodeCampaignDatum(encode(other))).toEqual(other);
  });

  it("rejects garbage that is not CBOR", () => {
    expect(() => decodeCampaignDatum("zz")).toThrow(DatumDecodeError);
  });

  it("rejects the wrong constructor", () => {
    const hex = serializeData(mConStr1(fieldsOf(datum) as never[]));
    expect(() => decodeCampaignDatum(hex)).toThrow(DatumDecodeError);
  });

  it("rejects a missing or an extra field", () => {
    const fields = fieldsOf(datum);
    expect(() => decodeCampaignDatum(serializeData(mConStr0(fields.slice(0, 9) as never[])))).toThrow(
      DatumDecodeError,
    );
    expect(() => decodeCampaignDatum(serializeData(mConStr0([...fields, 1] as never[])))).toThrow(
      DatumDecodeError,
    );
  });

  it("rejects a root that is not 32 bytes", () => {
    expect(() => decodeCampaignDatum(withField(0, "ab".repeat(31)))).toThrow(DatumDecodeError);
  });

  it("rejects a credential with an unknown constructor or a short hash", () => {
    expect(() => decodeCampaignDatum(withField(1, mConStr2(["cd".repeat(28)])))).toThrow(DatumDecodeError);
    expect(() => decodeCampaignDatum(withField(1, mConStr0(["cd".repeat(27)])))).toThrow(DatumDecodeError);
  });

  it("rejects bytes where an integer belongs and the other way round", () => {
    expect(() => decodeCampaignDatum(withField(2, "00"))).toThrow(DatumDecodeError);
    expect(() => decodeCampaignDatum(withField(0, 5))).toThrow(DatumDecodeError);
  });

  it("rejects negative integers", () => {
    expect(() => decodeCampaignDatum(withField(2, -1))).toThrow(DatumDecodeError);
    expect(() => decodeCampaignDatum(withField(6, -1))).toThrow(DatumDecodeError);
    expect(() => decodeCampaignDatum(withField(9, -1))).toThrow(DatumDecodeError);
  });

  it("rejects a time or a count that a JavaScript number cannot hold exactly", () => {
    expect(() => decodeCampaignDatum(withField(4, 2n ** 60n))).toThrow(DatumDecodeError);
  });

  it("rejects a malformed bundle entry", () => {
    expect(() => decodeCampaignDatum(withField(7, [mConStr0([policy, "544f4b"])]))).toThrow(DatumDecodeError);
    expect(() => decodeCampaignDatum(withField(7, [mConStr0([policy, "544f4b", -1])]))).toThrow(
      DatumDecodeError,
    );
    expect(() => decodeCampaignDatum(withField(7, mConStr0([])))).toThrow(DatumDecodeError);
  });
});

describe("decodeVestingDatum", () => {
  const leaf = { beneficiary: key("aa"), bundle: [{ policy, name: "544f4b", total: 1_000n }] };
  const locker = script("cc");
  const encodeVesting = () => serializeData(vestingDatumData(leaf, locker, 1_000, 600_000, 300_000));

  it("reads the beneficiary, the locker, the bundle and the three times", () => {
    expect(decodeVestingDatum(encodeVesting())).toEqual({
      beneficiary: leaf.beneficiary,
      locker,
      vesting: leaf.bundle,
      startMs: 1_000,
      endMs: 601_000,
      recoveryMs: 901_000,
    });
  });

  it("rejects a datum that does not have the shape of a vesting position", () => {
    expect(() => decodeVestingDatum(encode(datum))).toThrow(DatumDecodeError);
    const fields = [
      credentialData(leaf.beneficiary),
      credentialData(locker),
      bundleData(leaf.bundle),
      1_000,
      601_000,
    ];
    expect(() => decodeVestingDatum(serializeData(mConStr0(fields as never[])))).toThrow(DatumDecodeError);
    expect(() => decodeVestingDatum(serializeData(mConStr1(fields as never[])))).toThrow(DatumDecodeError);
  });

  it("rejects a vesting datum whose tail is not made of times", () => {
    const fields = [
      credentialData(leaf.beneficiary),
      credentialData(locker),
      bundleData(leaf.bundle),
      "00",
      601_000,
      901_000,
    ];
    expect(() => decodeVestingDatum(serializeData(mConStr0(fields as never[])))).toThrow(DatumDecodeError);
  });
});

describe("decodeSettingsDatum", () => {
  const settings = { creationFee: 10_000_000n, claimFee: 2_000_000n, feeAddress: key("ee") };
  const encode = (s = settings) => serializeData(settingsDatumData(s));

  it("returns the fee floors and the credential that receives them", () => {
    expect(decodeSettingsDatum(encode())).toEqual(settings);
  });

  it("reads a script fee address", () => {
    const other = { ...settings, feeAddress: script("ff") };
    expect(decodeSettingsDatum(encode(other))).toEqual(other);
  });

  it("rejects a fee address with a stake part, which the validator does not pay to", () => {
    const withStake = mConStr0([
      mConStr0([
        settings.creationFee,
        settings.claimFee,
        mConStr0([credentialData(settings.feeAddress), mConStr0([mConStr0([credentialData(key("aa"))])])]),
      ]),
      mConStr1([]),
      mConStr1([]),
    ]);
    expect(() => decodeSettingsDatum(serializeData(withStake))).toThrow(DatumDecodeError);
  });

  it("rejects negative fees and a datum of another shape", () => {
    expect(() => decodeSettingsDatum(encode({ ...settings, claimFee: -1n }))).toThrow(DatumDecodeError);
    expect(() => decodeSettingsDatum(serializeData(mConStr0([])))).toThrow(DatumDecodeError);
    expect(() => decodeSettingsDatum(serializeData(campaignDatumData(datum)))).toThrow(DatumDecodeError);
  });
});
