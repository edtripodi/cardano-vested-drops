import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { shapeErrors } from "./shape.js";

const dir = new URL("../../spec/api-fixtures/", import.meta.url);
const names = readdirSync(dir).filter((f) => f.endsWith(".json"));
const load = (name: string): unknown => JSON.parse(readFileSync(new URL(name, dir), "utf8"));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const claimPlan = () => clone(load("claim-plan.json")) as Record<string, any>;

describe("shapeErrors", () => {
  it("finds the fixtures of the API contract", () => {
    expect(names.length).toBeGreaterThanOrEqual(8);
  });

  it.each(names)("accepts %s against itself", (name) => {
    expect(shapeErrors(load(name), load(name))).toEqual([]);
  });

  it("accepts other values of the same shape", () => {
    const other = claimPlan();
    other.items[0].bundle[0].total = "999";
    other.root = "ff".repeat(32);
    other.datum.claimDeadlineMs = 1;
    expect(shapeErrors(other, load("claim-plan.json"))).toEqual([]);
  });

  it("accepts an array of any length whose elements have the shape of the first fixture element", () => {
    const other = claimPlan();
    other.items = [other.items[0], other.items[0], other.items[0]];
    expect(shapeErrors(other, load("claim-plan.json"))).toEqual([]);
    other.items = [];
    expect(shapeErrors(other, load("claim-plan.json"))).toEqual([]);
  });

  it.each([
    ["an amount written as a JSON number", (p: any) => (p.items[0].bundle[0].total = 1000), "$.items[].bundle[].total"],
    ["a missing field", (p: any) => delete p.nextRoot, "$.nextRoot"],
    ["an extra field", (p: any) => (p.extra = "x"), "$.extra"],
    ["upper-case hex", (p: any) => (p.root = p.root.toUpperCase()), "$.root"],
    ["a credential without its prefix", (p: any) => (p.items[0].beneficiary = "2bd806c9".padEnd(56, "0")), "$.items[].beneficiary"],
    ["a time that is not an integer", (p: any) => (p.datum.claimDeadlineMs = 1.5), "$.datum.claimDeadlineMs"],
    ["a string where an object belongs", (p: any) => (p.utxo = "x"), "$.utxo"],
    ["an element of the wrong shape inside an array", (p: any) => (p.items[1].proof = "x"), "$.items[].proof"],
    ["a mainnet address", (p: any) => (p.address = "addr1" + p.address.slice(10)), "$.address"],
    ["null where a value belongs", (p: any) => (p.policyId = null), "$.policyId"],
  ])("rejects %s", (_what, mutate, path) => {
    const plan = claimPlan();
    mutate(plan);
    const errors = shapeErrors(plan, load("claim-plan.json"));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join("\n")).toContain(path);
  });
});
