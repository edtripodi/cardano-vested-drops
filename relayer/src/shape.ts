// Compares a response with the fixture of spec/api-fixtures/: same fields, same
// kind of value in each, and the conventions of spec/api.md §2. It checks the
// shape, never the values, so any campaign passes if it is built like the
// example.

const HEX = /^[0-9a-f]*$/;
const CREDENTIAL = /^(key|script):[0-9a-f]{56}$/;
const ADDRESS = /^addr_test1[0-9a-z]+$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function stringErrors(actual: unknown, fixture: string, path: string): string[] {
  if (typeof actual !== "string") return [`${path}: expected a string`];
  if (CREDENTIAL.test(fixture) && !CREDENTIAL.test(actual)) return [`${path}: expected a credential, key:<hex> or script:<hex>`];
  if (fixture.startsWith("addr_test1") && !ADDRESS.test(actual)) return [`${path}: expected a preprod address`];
  if (HEX.test(fixture) && !HEX.test(actual)) return [`${path}: expected lowercase hex or a decimal string`];
  return [];
}

function arrayErrors(actual: unknown, fixture: unknown[], path: string): string[] {
  if (!Array.isArray(actual)) return [`${path}: expected an array`];
  if (fixture.length === 0) return [];
  return actual.flatMap((element) => shapeErrors(element, fixture[0], `${path}[]`));
}

function objectErrors(actual: unknown, fixture: Record<string, unknown>, path: string): string[] {
  if (!isRecord(actual)) return [`${path}: expected an object`];
  const missing = Object.keys(fixture).filter((k) => !(k in actual)).map((k) => `${path}.${k}: missing`);
  const extra = Object.keys(actual).filter((k) => !(k in fixture)).map((k) => `${path}.${k}: unexpected`);
  const inner = Object.keys(fixture)
    .filter((k) => k in actual)
    .flatMap((k) => shapeErrors(actual[k], fixture[k], `${path}.${k}`));
  return [...missing, ...extra, ...inner];
}

/** What is wrong with `actual` compared with `fixture`; empty when it has the same shape. */
export function shapeErrors(actual: unknown, fixture: unknown, path = "$"): string[] {
  if (fixture === null) return actual === null ? [] : [`${path}: expected null`];
  if (Array.isArray(fixture)) return arrayErrors(actual, fixture, path);
  if (typeof fixture === "string") return stringErrors(actual, fixture, path);
  if (typeof fixture === "number") return Number.isInteger(actual) ? [] : [`${path}: expected an integer`];
  if (typeof fixture === "boolean") return typeof actual === "boolean" ? [] : [`${path}: expected a boolean`];
  return objectErrors(actual, fixture as Record<string, unknown>, path);
}
