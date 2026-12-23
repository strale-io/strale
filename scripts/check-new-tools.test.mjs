import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml, stringify } from "yaml";
import { run } from "./check-new-tools.mjs";
import { testedCases } from "./new-tools-lib.mjs";

const REPO = resolve(import.meta.dirname, "..");
const SLUG = "demo-registry-check";
const roots = [];
after(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })));

const git = (root, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
const write = (root, path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

const MANIFEST = {
  slug: SLUG, name: "Demo Registry Check", category: "company-data", price_cents: 5, cost_class: "free_unlimited",
  description: "Look up a company in the demo register by its number and return its name and status.",
  search_tags: ["demo register", "company number", "company status"],
  data_access: { lane: "preferred", acquisition_method: "direct_api" },
  input_schema: { type: "object", required: ["number"], properties: { number: { type: "string" } } },
  test_fixtures: { known_answer: { input: { number: "1" }, expected_fields: [{ field: "name", operator: "not_null", reliability: "guaranteed" }] }, health_check_input: { number: "1" } },
};
const TERMS = {
  vendor: "Demo Register", hosts: ["register.example-gov.net"], capabilities: [SLUG], resale: "permitted",
  terms_url: "https://register.example-gov.net/terms", accessed: "2026-12-01",
  deciding_quote: "You may copy, adapt and sell the data for any purpose.",
};
const EXECUTOR = `import { registerCapability } from "./index.js";
registerCapability("${SLUG}", async (input) => {
  const res = await fetch(\`https://register.example-gov.net/v1/\${input.number}\`);
  return { output: await res.json(), provenance: { source: "demo", fetched_at: "" } };
});`;
const cases = (...tags) => `// ${SLUG}\n${tags.map(t => `it("[${t}] works", async () => { expect(1).toBe(1); });`).join("\n")}\n`;

/** A small repository whose main has one old, non-compliant tool, and whose branch adds a tool that meets every condition. */
function repo(change = {}) {
  const root = mkdtempSync(join(tmpdir(), "new-tools-"));
  roots.push(root);
  for (const path of ["apps/web/src/content/jobs.ts", "apps/web/src/content/countries.ts"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true }); copyFileSync(join(REPO, path), join(root, path));
  }
  write(root, "manifests/old-tool.yaml", "slug: old-tool\nname: Old\nprice_cents: 1\n");
  write(root, "apps/api/src/capabilities/index.ts", "export function registerCapability(slug: string, run: unknown) {}\n");
  write(root, "apps/api/src/capabilities/auto-register.ts", `const DEACTIVATED = new Map<string, string>([["gone-tool", "why"], ...["gone-too"].map((s): [string, string] => [s, "why"])]);\n`);
  write(root, "apps/api/src/lib/dependency-manifest.ts", `export const PROVIDERS = [{ name: "p", authType: "api-key-header", healthProbe: { path: "/", skipAuth: true }, capabilities: ["probed-tool"] }, { name: "q", authType: "api-key-header", healthProbe: { path: "/" }, capabilities: ["${SLUG}"] }];\n`);
  write(root, "apps/api/src/lib/vendor-terms.data.json", "[]");
  write(root, "packages/strale-capabilities/capabilities.json", `{"capabilities":[{"slug":"old-tool"}]}`);
  write(root, "packages/mcp-server/src/entry-points.ts", "export const lists = [];\n");
  write(root, "docs/release/pending-tool-releases.yaml", "tools: []\n");
  git(root, "init", "-q", "-b", "main"); git(root, "add", "-A"); git(root, "commit", "-qm", "base");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD"); git(root, "checkout", "-qb", "branch");

  const manifest = { ...structuredClone(MANIFEST), ...change.manifest };
  for (const key of Object.keys(manifest)) if (manifest[key] === undefined) delete manifest[key];
  write(root, `manifests/${manifest.slug}.yaml`, stringify(manifest));
  write(root, "apps/api/src/lib/vendor-terms.data.json", JSON.stringify([{ ...TERMS, ...change.terms }]));
  if (change.executor !== null) write(root, `apps/api/src/capabilities/${SLUG}.ts`, change.executor ?? EXECUTOR);
  if (change.tests !== null) write(root, `apps/api/src/capabilities/${SLUG}.test.ts`, change.tests ?? cases("success", "not-found", "upstream-failure"));
  write(root, "docs/release/pending-tool-releases.yaml", change.pending ?? `tools:\n  - slug: ${SLUG}\n    needs: [strale-capabilities]\n`);
  for (const [path, text] of Object.entries(change.files ?? {})) write(root, path, text);
  git(root, "add", "-A"); git(root, "commit", "-qm", "add tool");
  return root;
}

const COMPUTED = { data_access: { lane: "not_applicable", acquisition_method: "computed" } };
const PURE = `import { registerCapability } from "./index.js";\nregisterCapability("${SLUG}", async () => ({ output: {} }));`;

test("a new tool that meets every condition passes, and an old one is never checked", async () => {
  const { ok, lines } = await run(repo());
  assert.ok(ok, lines.join("\n"));
  assert.match(lines.at(-1), /1 new, 0 problems/);
  assert.ok(!lines.some(l => l.includes("old-tool")));
});

test("a computed tool passes without a terms record", async () => {
  const { ok, lines } = await run(repo({ manifest: COMPUTED, executor: PURE, tests: cases("success", "bad-input") }));
  assert.ok(ok, lines.join("\n"));
});

const manifest = fields => ({ manifest: fields });
const PLANTED = {
  // 1. terms
  "TERMS NO_EXECUTOR": { executor: null },
  "TERMS NO_TERMS_RECORD": { terms: { hosts: ["elsewhere.example-gov.net"] } },
  "TERMS RESALE_NOT_PERMITTED": [{ terms: { resale: "unverified" } }, { terms: { resale: "prohibited" } }],
  "TERMS TERMS_INCOMPLETE": [{ terms: { terms_url: undefined } }, { terms: { accessed: undefined } }, { terms: { accessed: "2026-02-30" } }, { terms: { accessed: "2999-01-01" } }],
  "TERMS NO_DECIDING_QUOTE": [{ terms: { deciding_quote: undefined } }, { terms: { deciding_quote: "ok" } }],
  "TERMS NOT_ON_TERMS_RECORD": { terms: { capabilities: ["old-tool"] } },
  "TERMS NO_DATA_ACCESS": manifest({ data_access: undefined }),
  "TERMS CHECKS_PENDING": manifest({ data_access: { lane: "allowed_with_checks", acquisition_method: "vendor_api", checks: "pending" } }),
  "TERMS COMPUTED_CALLS_OUT": [manifest(COMPUTED),
    { manifest: COMPUTED, executor: `import { registerCapability } from "./index.js";\nregisterCapability("${SLUG}", async (i) => fetch(i.url));` }],
  "TERMS NO_UPSTREAM_FOUND": { executor: `import { registerCapability } from "./index.js";\nregisterCapability("${SLUG}", async (i) => fetch(i.url));` },
  "TERMS HOST_UNKNOWN": { executor: EXECUTOR.replace("register.example-gov.net", "${process.pid}.example-gov.net") },
  // 2. tests
  "TESTS NO_TEST_FILE": { tests: null },
  "TESTS TEST_CASES_MISSING": [{ tests: cases("success", "not-found") }, { tests: cases("success", "upstream-failure") }, { tests: cases("not-found", "upstream-failure") }],
  "TESTS TEST_NOT_ABOUT_TOOL": { tests: cases("success", "not-found", "upstream-failure").replace(SLUG, "other") },
  "TESTS NO_KNOWN_ANSWER": [manifest({ test_fixtures: { health_check_input: { number: "1" } } }), manifest({ test_fixtures: { known_answer: { input: {}, expected_fields: MANIFEST.test_fixtures.known_answer.expected_fields } } }),
    manifest({ test_fixtures: { known_answer: { input: { number: "1" }, expected_fields: [{ field: "name", operator: "not_null", reliability: "rare" }] } } })],
  "TESTS NO_COST_CLASS": [manifest({ cost_class: undefined }), manifest({ cost_class: "cheap" })],
  "TESTS NO_QUOTA_CAP": manifest({ cost_class: "free_quota" }),
  "TESTS COST_CLASS_WRONG": manifest({ external_cost_cents: 1 }),
  "TESTS PAID_NOT_PROBED": manifest({ cost_class: "paid_prepaid", external_cost_cents: 1 }),
  // 3. website
  "WEBSITE NO_JOB_GROUP": manifest({ category: "a-new-category" }),
  "WEBSITE HIDDEN": [manifest({ visible: false }), manifest({ marketplace_eligible: false })],
  "WEBSITE DEACTIVATED": [manifest({ slug: "gone-tool" }), manifest({ slug: "gone-too" })],
  "WEBSITE NO_COUNTRY": manifest({ slug: "atlantean-company-data" }),
  "WEBSITE INTERNAL_SLUG": manifest({ slug: "zzz-demo" }),
  // 4. external text
  "TEXT NAME": manifest({ name: "" }),
  "TEXT DESCRIPTION": [manifest({ description: "Too short." }), manifest({ description: "x".repeat(161) }), manifest({ description: undefined })],
  "TEXT SEARCH_TERMS": [manifest({ search_tags: undefined }), manifest({ search_tags: ["a", "A ", "b"] })],
  "TEXT PACKAGED_CATALOGUE": { pending: "tools: []\n" },
  "TEXT PACKAGE_RELEASE": { files: { "packages/mcp-server/src/entry-points.ts": `export const lists = ["${SLUG}"];\n` } },
  // the price floor
  "PRICE BELOW_FLOOR": [manifest({ price_cents: 1 }), manifest({ price_cents: undefined }), manifest({ price_cents: 2.5 })],
  "PRICE FREE_TOOL": manifest({ is_free_tier: true }),
  "PRICE COST_UNKNOWN": manifest({ cost_class: "paid_prepaid" }),
  "PRICE NOT_ABOVE_COST": manifest({ cost_class: "paid_prepaid", external_cost_cents: 5 }),
};
for (const [expected, changes] of Object.entries(PLANTED)) {
  test(`refused: ${expected}`, async () => {
    for (const change of [changes].flat()) {
      const { ok, lines } = await run(repo(change));
      assert.equal(ok, false, JSON.stringify(change));
      assert.ok(lines.some(l => l.startsWith(`  ${expected}: `)), `${JSON.stringify(change)}\n${lines.join("\n")}`);
    }
  });
}

test("the price has a floor and no ceiling", async () => {
  for (const price_cents of [2, 100, 101, 2500]) assert.ok((await run(repo(manifest({ price_cents })))).ok, `${price_cents}`);
});

test("an upstream reached through a shared module or another tool is found", async () => {
  const shared = { executor: `import { registerCapability } from "./index.js";\nimport { get } from "../lib/other-client.js";\nregisterCapability("${SLUG}", async () => get());`,
    files: { "apps/api/src/lib/other-client.ts": `export const get = () => fetch("https://unrecorded.example-gov.net/v1");\n` } };
  const { lines } = await run(repo(shared));
  assert.ok(lines.some(l => l.includes("unrecorded.example-gov.net (in apps/api/src/lib/other-client.ts)")), lines.join("\n"));
});

test("moving an old manifest is not a new tool; changing its slug is", async () => {
  const moved = repo();
  renameSync(join(moved, "manifests/old-tool.yaml"), join(moved, "manifests/older-tool.yaml"));
  assert.match((await run(moved)).lines.at(-1), /1 new, 0 problems/);
  write(moved, "manifests/older-tool.yaml", "slug: renamed-tool\nname: Old\nprice_cents: 1\n");
  assert.equal((await run(moved)).ok, false);
});

test("it stops when it cannot see main, rather than finding nothing new", async () => {
  const root = repo();
  git(root, "update-ref", "-d", "refs/remotes/origin/main");
  await assert.rejects(run(root), /git fetch origin main/);
});

test("the pending-release list may only name real tools and packages", async () => {
  for (const [row, wanted] of [["{ slug: nobody, needs: [strale-capabilities] }", /"nobody" has no manifest/], ["{ slug: old-tool, needs: [nope] }", /unknown package "nope"/], ["{ slug: old-tool }", /lists no package/]]) {
    const { ok, lines } = await run(repo({ pending: `tools:\n  - { slug: ${SLUG}, needs: [strale-capabilities] }\n  - ${row}\n` }));
    assert.equal(ok, false); assert.match(lines.join("\n"), wanted);
  }
});

test("a tag counts only on a test that runs and asserts", () => {
  const found = source => [...testedCases(source)];
  assert.deepEqual(found(`describe("[success]", () => { it("a", () => { expect(1); }); });`), ["success"]);
  assert.deepEqual(found(`it.each([1])("[success] %s", () => { expect(1); }, 5000);`), ["success"]);
  for (const source of [`it.skip("[success]", () => { expect(1); });`, `it.todo("[success]");`, `describe.skip("x", () => { it("[success]", () => { expect(1); }); });`,
    `it("[success]", () => { run(); });`, `// it("[success]", () => { expect(1); });`]) assert.deepEqual(found(source), [], source);
});

test("CI runs the check and its tests on every pull request, with the history it needs", () => {
  const { jobs } = parseYaml(readFileSync(join(REPO, ".github/workflows/ci.yml"), "utf8"));
  const job = Object.values(jobs).find(j => j.steps?.some(s => s.run === "npm run new-tools:check"));
  assert.ok(job, "no job runs new-tools:check");
  for (const name of ["new-tools:check", "new-tools:test"]) {
    const step = job.steps.find(s => s.run === `npm run ${name}`);
    assert.ok(step && !step.if && !step["continue-on-error"], name);
  }
  assert.equal(job.steps.find(s => s.uses?.startsWith("actions/checkout"))?.with?.["fetch-depth"], 0);
});
