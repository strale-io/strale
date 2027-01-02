// What the invoice and payment bundles say about their bank check: it tests the IBAN, not the owner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repo = resolve(import.meta.dirname, "../../..");

test("an invoice check says it tests the IBAN's format, not who owns the account", async () => {
  const { BUNDLE_FAMILIES } = await import("../src/content/bundles.ts");
  const { USE_CASES } = await import("../src/content/use-cases.ts");
  assert.match(BUNDLE_FAMILIES.find((f) => f.prefix === "invoice-verify")!.line, /IBAN’s format, not who owns the account/);
  const invoice = USE_CASES.find((u) => u.slug === "invoice-issuer")!;
  for (const line of [invoice.line, invoice.lead]) {
    assert.match(line, /IBAN’s format \(not who owns the account\)/);
    assert.doesNotMatch(line, /bank details/);
  }
});

test("every bundle with an IBAN step says so beside its price", async () => {
  const { checksIban } = await import("../src/content/bundles.ts");
  assert.ok(checksIban(["vat-validate", "iban-validate"]));
  assert.ok(!checksIban(["vat-validate"]));
  const catalogue = readFileSync(resolve(repo, "apps/api/src/db/solution-catalogue.ts"), "utf8");
  for (const slug of ["payment-validate", "sepa-readiness", "invoice-process", "vendor-onboard"]) {
    const entry = catalogue.split(`slug: "${slug}"`)[1].split(/\n    slug: "/)[0];
    assert.match(entry, /capabilitySlug: "iban-validate"/, slug);
  }
  assert.match(readFileSync(resolve(repo, "apps/web/src/pages/solutions/[slug].astro"), "utf8"), /checksIban\(solution\.capabilities\) && <p[^>]*>\{IBAN_CHECK_LIMIT\}/);
});
