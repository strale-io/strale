// The n8n workflows on /docs/n8n (public/n8n/*.json): they hold no key, run only tools the page
// names and prices, and offer exactly the countries the page lists. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SUPPLIER_COUNTRIES, n8nWorkflows, supplierCountries } from "../src/content/n8n-workflows.ts";
import type { SiteData } from "../src/lib/types.ts";

const repo = resolve(import.meta.dirname, "../../..");
const dir = resolve(repo, "apps/web/public/n8n");
const PAID: Record<string, number> = { "vat-validate": 3, "uptime-check": 2, "ssl-check": 4, "page-speed-test": 6 };
const slugs = ["iban-validate", ...Object.keys(PAID), ...Object.values(SUPPLIER_COUNTRIES)];

/** A catalogue with made-up prices, so the sums are known. */
function catalogue(without: string[] = [], prices: Record<string, number> = {}): SiteData {
  const capabilities = slugs.filter((s) => !without.includes(s)).map((slug) => ({ slug, name: slug, category: "validation", price_cents: prices[slug] ?? PAID[slug] ?? 7 }));
  return { capabilities, x402: { capabilities: [] }, facts: { capability_counts: { free_tier_slugs: ["iban-validate"] } } } as unknown as SiteData;
}
const files = readdirSync(dir).sort();
const text = (f: string) => readFileSync(resolve(dir, f), "utf8");
const workflow = (f: string) => JSON.parse(text(f)) as { name: string; nodes: any[]; connections: Record<string, { main: { node: string }[][] }>; pinData: object };

test("every workflow file is on the page, and every workflow on the page has its file", () => {
  assert.deepEqual(n8nWorkflows(catalogue()).map((w) => `${w.id}.json`).sort(), files);
});

test("the files hold no key, credential, webhook address or saved data", () => {
  for (const f of files) {
    assert.doesNotMatch(text(f), /sk_(live|test)_|Bearer [\w-]{12,}|webhookId|"credentials"/, f);
    assert.deepEqual(workflow(f).pinData, {}, f);
  }
});

test("every connection leads to a node that exists", () => {
  for (const f of files) {
    const w = workflow(f);
    const names = new Set(w.nodes.map((n) => n.name));
    assert.equal(names.size, w.nodes.length, `${f}: two nodes share a name`);
    for (const [from, { main }] of Object.entries(w.connections)) {
      for (const to of [from, ...main.flat().map((c) => c.node)]) assert.ok(names.has(to), `${f}: ${to}`);
    }
  }
});

test("calls go to the Strale API with a credential, the n8n source mark and a price cap", () => {
  for (const f of files) {
    for (const n of workflow(f).nodes.filter((x) => x.type === "n8n-nodes-base.httpRequest")) {
      const p = n.parameters;
      assert.equal(p.genericAuthType, "httpBearerAuth", `${f}: ${n.name}`);
      if (/\/v1\/transactions\//.test(p.url)) continue;
      assert.equal(p.url, "https://api.strale.io/v1/do?src=n8n", `${f}: ${n.name}`);
      assert.match(JSON.stringify(p), /max_price_cents/, `${f}: ${n.name}`);
    }
  }
});

test("a workflow names only the tools its page entry prices, and each has a manifest", () => {
  for (const w of n8nWorkflows(catalogue())) {
    const priced = new Set(w.checks.flatMap((c) => c.tools.map((t) => t.slug)));
    for (const slug of priced) assert.ok(existsSync(resolve(repo, "manifests", `${slug}.yaml`)), slug);
    for (const slug of readdirSync(resolve(repo, "manifests")).map((m) => m.replace(/\.yaml$/, ""))) {
      if (new RegExp(`['"\\\\]${slug}['"\\\\]`).test(w.json)) assert.ok(priced.has(slug), `${w.id} runs ${slug}, which the page does not price`);
    }
  }
});

test("the supplier form offers exactly the page's countries", () => {
  const form = workflow("supplier-check.json").nodes.find((n) => n.type === "n8n-nodes-base.formTrigger");
  const field = form.parameters.formFields.values.find((v: any) => v.fieldOptions);
  assert.deepEqual(field.fieldOptions.values.map((v: any) => v.option).sort(), Object.keys(SUPPLIER_COUNTRIES).sort());
  assert.ok(Object.values(SUPPLIER_COUNTRIES).every((slug) => text("supplier-check.json").includes(slug)));
});

test("the cost is the sum of the catalogue's prices", () => {
  const [supplier, vat, site] = n8nWorkflows(catalogue());
  assert.deepEqual([supplier.cost, supplier.costWithoutFree, supplier.example.cost], ["€0.10", "€0.17", "€10.00"]);
  assert.deepEqual([vat.cost, vat.costWithoutFree, vat.example.cost], ["€0.03", null, "€3.00"]);
  assert.deepEqual([site.cost, site.example.cost], ["€0.12", "€3.60"]);
  assert.equal(n8nWorkflows(catalogue([], { "polish-company-data": 9 }))[0].cost, "€0.10 to €0.12");
});

test("a tool that is off sale takes its country or its workflow off the page", () => {
  assert.ok(!supplierCountries(catalogue(["polish-company-data"])).includes("Poland"));
  assert.deepEqual(n8nWorkflows(catalogue(["ssl-check"])).map((w) => w.id), ["supplier-check", "vat-recheck"]);
});
