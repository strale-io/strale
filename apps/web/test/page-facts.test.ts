// Facts and limits the pages state beside what they sell, and the example a visitor can copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

process.env.STRALE_SITE_DATA = "manifests";
const repo = resolve(import.meta.dirname, "../../..");
const text = (file: string) => readFileSync(resolve(repo, file), "utf8");

test("an invoice check says it tests the IBAN's format, not who owns the account", async () => {
  const { BUNDLE_FAMILIES, checksInvoiceIban } = await import("../src/content/bundles.ts");
  const { USE_CASES } = await import("../src/content/use-cases.ts");
  assert.match(BUNDLE_FAMILIES.find((f) => f.prefix === "invoice-verify")!.line, /IBAN’s format, not who owns the account/);
  const invoice = USE_CASES.find((u) => u.slug === "invoice-issuer")!;
  for (const line of [invoice.line, invoice.lead]) {
    assert.match(line, /IBAN’s format \(not who owns the account\)/);
    assert.doesNotMatch(line, /bank details/);
  }
  for (const slug of ["invoice-verify-uk", "invoice-process"]) assert.ok(checksInvoiceIban(slug), slug);
  assert.ok(!checksInvoiceIban("kyb-complete-uk"));
  assert.match(text("apps/web/src/pages/solutions/[slug].astro"), /checksInvoiceIban\(slug\) && <p[^>]*>\{IBAN_CHECK_LIMIT\}/);
});

test("pricing states the trial amount, the hourly limit and where refunds are set out", () => {
  const page = text("apps/web/src/pages/pricing.astro");
  assert.match(page, /can start with \{formatEur\(TRIAL_CREDITS_CENTS\)\} of trial credit/);
  assert.match(page, /\{formatEur\(HOURLY_SPEND_CAP_CENTS\)\} by default/);
  assert.match(page, /href="\/terms#billing"/);
});

test("the docs state both per-key limits, read from the routes", async () => {
  const facts = await import("../src/content/docs-facts.ts");
  assert.equal(facts.KEY_REQUESTS_PER_SECOND, 10);
  assert.equal(facts.KEY_ACCOUNT_REQUESTS_PER_SECOND, 5);
  for (const page of ["index", "api"]) assert.match(text(`apps/web/src/pages/docs/${page}.astro`), /\{KEY_ACCOUNT_REQUESTS_PER_SECOND\} for wallet and history, counted together for each key/);
});

test("the docs' bundled-check example is the cheapest with an example input", () => {
  assert.match(text("apps/web/src/pages/docs/api.astro"), /const bundle = data\.solutions\s+\.filter\(\(s\) => s\.detail\?\.example_input\)\s+\.sort\(\(a, b\) => a\.price_cents - b\.price_cents/);
});

test("the footer links to the price changes", () => {
  assert.match(text("apps/web/src/components/Footer.astro"), /\["Price changes", "\/pricing#price-changes"\]/);
});

test("the published example of the payee check is not a test call; its test fixture still is", async () => {
  const { getSiteData } = await import("../src/lib/site-data.ts");
  const data = await getSiteData();
  const example = data.manifests.get("uk-cop-check")!.example_input!;
  assert.ok(example.sort_code);
  assert.ok(!("test_outcome" in example));
  const manifest = parse(text("manifests/uk-cop-check.yaml"));
  assert.equal(manifest.test_fixtures.known_answer.input.test_outcome, "MATCHED");
  assert.equal(manifest.test_fixtures.health_check_input.test_outcome, "MATCHED");
  assert.ok(manifest.limitations.some((l: { text: string }) => /test_outcome gets a fixed test answer/.test(l.text)));
});

test("skill gap analysis does not say an AI assesses the skills", () => {
  for (const file of ["manifests/skill-gap-analyze.yaml", "apps/api/src/db/seed-limitations.ts"]) {
    assert.doesNotMatch(text(file), /AI assessment of skill/);
    assert.match(text(file), /Compares skill names with fuzzy matching; it does not measure proficiency or certification\./);
  }
});
