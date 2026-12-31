import { expect, it } from "vitest";
import { getNestedValue } from "./nested-value.js";
import { checkGuaranteedFieldsPresent } from "./guaranteed-fields-sentinel.js";

it("resolves dotted objects and numeric array indices with runner presence semantics", () => {
  const output = { records: [{ value: 0 }], no: false, empty: [], absent: null };
  expect(getNestedValue(output, "records.0.value")).toBe(0);
  expect(getNestedValue(output, "records.1.value")).toBeUndefined();
  expect(checkGuaranteedFieldsPresent(output, { "records.0.value": "guaranteed", no: "guaranteed", empty: "guaranteed", absent: "guaranteed", optional: "common", missing: "guaranteed" }).missingFields).toEqual(["missing"]);
});
