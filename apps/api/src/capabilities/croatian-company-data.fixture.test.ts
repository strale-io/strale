/**
 * The stored known answer must be what the Croatian court register says.
 * Hrvatski Telekom's registered e-mail address changed (decision Tt-26/33844-2
 * of 2026-10-08, published 2026-10-10) and the old address stayed in the
 * manifest, so a correct answer scored 0% on 2026-12-24. The address is a `rare`
 * field and changes, so the scheduled known answer no longer checks it; only the
 * published example is held to the register here. The values below were
 * read on 2026-12-24 from the register's own public page:
 * https://sudreg.pravosudje.hr/ords/r/esudreg/public/28?p28_sbt_mbs=080266256
 */
import { readFileSync } from "node:fs";
import * as yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const IDENTIFIERS = { oib: "81793146560", potpuni_mbs: "080266256" };
const EMAIL = "HTregistar@t.ht.hr";

type Check = { field: string; operator: string; value?: unknown };
const manifest = yaml.load(
  readFileSync(new URL("../../../../manifests/croatian-company-data.yaml", import.meta.url), "utf8"),
) as {
  output_schema: { example: Record<string, unknown> };
  output_field_reliability: Record<string, string>;
  test_fixtures: { known_answer: { input: Record<string, unknown>; expected_fields: Check[] } };
};

describe("croatian-company-data known answer", () => {
  it.each(Object.entries(IDENTIFIERS))("%s matches the court register, in the check and the example", (field, value) => {
    const check = manifest.test_fixtures.known_answer.expected_fields.find((c) => c.field === field);
    expect(check).toMatchObject({ operator: "equals", value });
    expect(manifest.output_schema.example[field]).toBe(value);
  });

  it("shows the registered e-mail in the example, and never asserts it in the known answer", () => {
    expect(manifest.output_schema.example.email).toBe(EMAIL);
    expect(manifest.output_field_reliability.email).toBe("rare");
    expect(manifest.test_fixtures.known_answer.expected_fields.map((c) => c.field)).not.toContain("email");
  });
});
