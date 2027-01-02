import { after, test } from "node:test";
import assert from "node:assert/strict";
import { sourceTermsFor } from "./new-tools-lib.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml, stringify } from "yaml";
import { run } from "./check-new-tools.mjs";
import { testedCases } from "./new-tools-lib.mjs";
import { OWN_WORKERS, textHash } from "./new-tool-upstreams.mjs";

const REPO = resolve(import.meta.dirname, "..");
const SLUG = "demo-registry-check";
const roots = [];
after(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })));

const git = (root, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
const write = (root, path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

const MANIFEST = {
  slug: SLUG, name: "Demo Registry Check", category: "company-data", price_cents: 5, cost_class: "free_unlimited",
  description: "Look up a company in the demo register by its number and return its name and status.",
  search_tags: ["demo register", "company number", "company status"], processes_personal_data: false,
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

const BASE = {
  "apps/web/src/content/jobs.ts": readFileSync(join(REPO, "apps/web/src/content/jobs.ts"), "utf8"),
  "apps/web/src/content/countries.ts": readFileSync(join(REPO, "apps/web/src/content/countries.ts"), "utf8"),
  "manifests/old-tool.yaml": "slug: old-tool\nname: Old\nprice_cents: 1\n",
  "apps/api/src/capabilities/index.ts": "export function registerCapability(slug: string, run: unknown) {}\n",
  "apps/api/src/capabilities/auto-register.ts": `const DEACTIVATED = new Map<string, string>([["gone-tool", "why"], ...["gone-too"].map((s): [string, string] => [s, "why"])]);\n`,
  "apps/api/src/lib/dependency-manifest.ts": `export const PROVIDERS = [{ name: "p", authType: "api-key-header", healthProbe: { path: "/", skipAuth: true }, capabilities: ["probed-tool"] }, { name: "q", authType: "api-key-header", healthProbe: { path: "/" }, capabilities: ["${SLUG}"] }];\n`,
  "apps/api/src/lib/vendor-terms.data.json": "[]",
  "packages/strale-capabilities/capabilities.json": `{"capabilities":[{"slug":"old-tool"}]}`,
  "packages/mcp-server/src/entry-points.ts": "export const lists = [];\n",
  "packages/mcp-server/package.json": `{"name":"strale-mcp"}`,
  "docs/release/pending-tool-releases.yaml": "tools: []\n",
  "docs/decisions/ACTIVE.md": "# Active\n",
  "config/accepted-sources.json": JSON.stringify({ "DEC-20990101-A": ["register.example-gov.net"] }),
  "docs/company/DECISION-QUEUE.md": "## OPEN\n\n## DECIDED\n",
};

/** A small repository whose main has one old, non-compliant tool. */
function baseRepo() {
  const root = mkdtempSync(join(tmpdir(), "new-tools-"));
  roots.push(root);
  for (const [path, text] of Object.entries(BASE)) write(root, path, text);
  git(root, "init", "-q", "-b", "main"); git(root, "add", "-A"); git(root, "commit", "-qm", "base");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD"); git(root, "checkout", "-qb", "branch");
  return root;
}

/** The files a branch adds or changes: a tool that meets every condition, but for `change`. */
function branchFiles(change) {
  const manifest = { ...structuredClone(MANIFEST), ...change.manifest };
  for (const key of Object.keys(manifest)) if (manifest[key] === undefined) delete manifest[key];
  return {
    [`manifests/${manifest.slug}.yaml`]: stringify(manifest),
    "apps/api/src/lib/vendor-terms.data.json": JSON.stringify(change.records ?? [{ ...TERMS, ...change.terms }]),
    ...(change.executor !== null && { [`apps/api/src/capabilities/${SLUG}.ts`]: change.executor ?? EXECUTOR }),
    ...(change.tests !== null && { [`apps/api/src/capabilities/${SLUG}.test.ts`]: change.tests ?? cases("success", "not-found", "upstream-failure") }),
    "docs/release/pending-tool-releases.yaml": change.pending ?? `tools:\n  - slug: ${SLUG}\n    needs: [strale-capabilities]\n`,
    ...change.files,
  };
}

/** A repository of its own, with the branch committed: for tests that go on to change it. */
function repo(change = {}) {
  const root = baseRepo();
  for (const [path, text] of Object.entries(branchFiles(change))) write(root, path, text);
  git(root, "add", "-A"); git(root, "commit", "-qm", "add tool");
  return root;
}

/** One run in a repository all these tests share. The check reads the working tree, so nothing is committed. */
let shared;
async function check(change = {}) {
  shared ??= baseRepo();
  const files = branchFiles(change);
  for (const [path, text] of Object.entries(files)) write(shared, path, text);
  try { return await run(shared); }
  finally { for (const path of Object.keys(files)) if (path in BASE) write(shared, path, BASE[path]); else rmSync(join(shared, path)); }
}

const COMPUTED = { data_access: { lane: "not_applicable", acquisition_method: "computed" } };
const PURE = `import { registerCapability } from "./index.js";\nregisterCapability("${SLUG}", async () => ({ output: {} }));`;

/** An executor that already names a recorded host, plus one more request. */
const also = (code, head = "") => ({ executor: `${head}${EXECUTOR}\nconst LISTED = "https://register.example-gov.net";\n${code}` });
const HTTPS = `import https from "node:https";\n`;
const HANDLER = body => `registerCapability("second", async (input) => { ${body} });`;

test("a new tool that meets every condition passes, and an old one is never checked", async () => {
  const { ok, lines } = await run(repo());
  assert.ok(ok, lines.join("\n"));
  assert.match(lines.at(-1), /1 new, 0 problems/);
  assert.ok(!lines.some(l => l.includes("old-tool")));
});

test("a computed tool passes without a terms record", async () => {
  const { ok, lines } = await check({ manifest: COMPUTED, executor: PURE, tests: cases("success", "bad-input") });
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
  "TERMS NO_UPSTREAM_NOTE": { executor: `import { registerCapability } from "./index.js";\nimport dns from "node:dns/promises";\nregisterCapability("${SLUG}", async (i) => dns.resolve(i.domain));` },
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
      const { ok, lines } = await check(change);
      assert.equal(ok, false, JSON.stringify(change));
      assert.ok(lines.some(l => l.startsWith(`  ${expected}: `)), `${JSON.stringify(change)}\n${lines.join("\n")}`);
    }
  });
}

/** What a tool whose vendor bills each call must state, and a health probe for it that is free. */
const BILLED = { terms: { metered_id: "demo" }, manifest: { cost_class: "paid_prepaid", external_cost_cents: 1 },
  files: { "apps/api/src/lib/dependency-manifest.ts": BASE["apps/api/src/lib/dependency-manifest.ts"].replace("probed-tool", SLUG) } };
const CLAUDE = `import Anthropic from "@anthropic-ai/sdk";\nimport { registerCapability } from "./index.js";\nregisterCapability("${SLUG}", async () => new Anthropic().messages.create({}));`;
const METERED = `import { registerCapability } from "./index.js";\nregisterCapability("${SLUG}", async () => meteredVendorFetch("demo", "https://register.example-gov.net/v1"));`;
const EUROSTAT = { ...TERMS, vendor: "Eurostat", hosts: ["stats.example-gov.net"], url_prefixes: ["https://stats.example-gov.net/eurostat/"] };
const STATS = url => ({ records: [EUROSTAT], executor: EXECUTOR.replace("https://register.example-gov.net/v1/", url) });
/** dependency-manifest.ts with one more provider, which we pay. */
const PAID_PROVIDER = fields => ({ "apps/api/src/lib/dependency-manifest.ts": BASE["apps/api/src/lib/dependency-manifest.ts"].replace("= [", `= [{ name: "cobalt", authType: "api-key-header", healthProbe: { path: "/" }, tier: "paid", ${fields} }, `) });
const FREE_CLASS = biller => new RegExp(`TESTS COST_CLASS_WRONG: free_unlimited, but ${biller} bills each call`);
const PATHS = code => ({ records: [EUROSTAT], executor: `import { registerCapability } from "./index.js";\nconst BASE = "https://stats.example-gov.net/eurostat/";\nregisterCapability("${SLUG}", async (input) => { ${code} });` });
const OFF_PATH = /TERMS NO_TERMS_RECORD: https:\/\/stats\.example-gov\.net\/(?:taxes\/v1|) \(.*Write the full path/;
/** The one file that may start a program, as it stands in the repository. */
const [[STARTER_PATH, STARTER_PIN]] = Object.entries(OWN_WORKERS);
const STARTER = readFileSync(new URL(`../${STARTER_PATH}`, import.meta.url), "utf8");
const withWorker = (starter, worker) => ({ ...also("", `import { startWorker } from "./lib/overture-places/start-worker.js";\n`),
  files: { [STARTER_PATH]: starter, [STARTER_PIN.starts]: `${worker}\nexport {};\n` } });
const FORKS = `import { fork } from "node:child_process";\n`;
/** Each names the line the check must print. */
const NAMED = {
  "a plain request to a metered vendor's host, called free": [{ terms: { metered_id: "demo" } }, FREE_CLASS('metered vendor "demo"')],
  "a plain request to a paid provider's host, called free": [{ files: PAID_PROVIDER('baseUrl: "https://register.example-gov.net/api", capabilities: []') }, FREE_CLASS('paid provider "cobalt"')],
  "a paid provider that lists the tool, called free": [{ files: PAID_PROVIDER(`baseUrl: "https://other.example-gov.net", capabilities: ["${SLUG}"]`) }, FREE_CLASS('paid provider "cobalt"')],
  "a shared client that guards a paid call, called free": [{ ...also("", `import { find } from "./lib/resolver.js";\n`), files: { "apps/api/src/capabilities/lib/resolver.ts": `export const find = () => { assertPaidCallAllowed("openapi.com"); };\n` } }, FREE_CLASS('paid provider "openapi.com"')],
  "a metered vendor whose id is a variable": [{ executor: METERED.replace("async () =>", "async ({ vendor }) =>").replace('"demo"', "vendor") }, /TERMS VENDOR_NOT_WRITTEN: apps\/api\/src\/capabilities\/demo-registry-check\.ts /],
  "a metered vendor called under another name": [{ executor: `import { meteredVendorFetch as call } from "../lib/index.js";\n${METERED.replace("meteredVendorFetch(", "call(")}`, files: { "apps/api/src/lib/index.ts": "export {};\n" }, terms: { metered_id: undefined } }, /TERMS NO_TERMS_RECORD: metered vendor "demo"/],
  "no answer on personal data": [{ manifest: { processes_personal_data: undefined } }, /TERMS NO_PERSONAL_DATA_ANSWER: /],
  "an empty answer on personal data": [{ manifest: { processes_personal_data: null } }, /TERMS NO_PERSONAL_DATA_ANSWER: /],
  "kinds of personal data beside the answer no": [{ manifest: { personal_data_categories: ["name"] } }, /TERMS PERSONAL_DATA_MISMATCH: /],
  "new URL() with a path that replaces the base's": [PATHS(`return fetch(new URL("/taxes/v1", BASE));`), OFF_PATH],
  "new URL() with a path that climbs out of the base's": [PATHS(`return fetch(new URL("../taxes/v1", BASE));`), OFF_PATH],
  "new URL() on a new URL()": [PATHS(`const u = new URL("data/v1", BASE); return fetch(new URL("../../taxes/v1", u));`), OFF_PATH],
  "a written address that climbs out of the covered path": [PATHS(`return fetch("https://stats.example-gov.net/eurostat/../taxes/v1");`), /NO_TERMS_RECORD: https:\/\/stats\.example-gov\.net\/eurostat\/\.\.\/taxes\/v1 .*Write the full path/],
  "a pathname set to another path": [PATHS(`const u = new URL(BASE); u.pathname = "/taxes/v1"; return fetch(u);`), OFF_PATH],
  "a pathname set to something not written": [PATHS(`const u = new URL(BASE); u.pathname = input.path; return fetch(u);`), OFF_PATH],
  "a program that is started": [also(HANDLER(`return execFile("curl", [input.url]);`), `import { execFile } from "node:child_process";\n`), /TERMS STARTS_A_PROGRAM: apps\/api\/src\/capabilities\/demo-registry-check\.ts imports node:child_process/],
  "a program started in a shared file": [{ ...also("", `import { go } from "./lib/go.js";\n`), files: { "apps/api/src/capabilities/lib/go.ts": `const { spawn } = require("child_process");\nexport const go = () => spawn("curl");\n` } }, /TERMS STARTS_A_PROGRAM: apps\/api\/src\/capabilities\/lib\/go\.ts imports child_process/],
  "a worker file that reaches an unrecorded host": [withWorker(STARTER, `fetch("https://api.unrecorded.net/v1");`), /TERMS NO_TERMS_RECORD: api\.unrecorded\.net \(in apps\/api\/src\/capabilities\/lib\/overture-places\/worker\.ts\)/],
  ...Object.fromEntries(Object.entries({
    "one more call": `${STARTER}\nexport const more = () => fork("./other.js");\n`,
    "one changed word": STARTER.replace('"inherit"', '"ignore"'),
    "another program run in its place": `${FORKS}export const startWorker = i => fork(new URL("./worker.js", import.meta.url), [i.url], { execPath: "/usr/bin/curl" });`,
    "a path from outside": `${FORKS}export const W = "./worker.js"; export const startWorker = i => fork(i.path);`,
    "the worker only as an argument": `${FORKS}export const startWorker = () => fork("/opt/tool", ["./worker.js"]);`,
    "code handed in as a setting": `${FORKS}export const startWorker = () => fork(new URL("./worker.js", import.meta.url), [], { execArgv: ["--import", "data:text/javascript,fetch(1)"] });`,
  }).map(([what, starter]) => [`the file that starts our worker, edited: ${what}`, [withWorker(starter, ""), /TERMS STARTS_A_PROGRAM: apps\/api\/src\/capabilities\/lib\/overture-places\/start-worker\.ts /]])),
  "a client from one of our own packages": [{ manifest: COMPUTED, executor: `import { lookup } from "strale-mcp/tools";\n${PURE}` }, /TERMS WORKSPACE_IMPORT: .* imports "strale-mcp\/tools"/],
  "a path the terms record does not cover": [STATS("https://stats.example-gov.net/taxes/v1/"),
    /TERMS NO_TERMS_RECORD: https:\/\/stats\.example-gov\.net\/taxes\/v1\/ .*covers only https:\/\/stats\.example-gov\.net\/eurostat\/\. Write the full path/],
  "a host written without the path the terms record covers": [{ records: [EUROSTAT], executor: `const BASE = "https://stats.example-gov.net";\n${EXECUTOR.replace("https://register.example-gov.net/v1/", "${BASE}/taxes/")}` },
    /TERMS NO_TERMS_RECORD: https:\/\/stats\.example-gov\.net \(.*Write the full path/],
  "a metered vendor without a terms record": [{ ...BILLED, executor: METERED, terms: {} }, /TERMS NO_TERMS_RECORD: metered vendor "demo"/],
  "Browserless without a terms record": [also(HANDLER("return browserlessFetch(LISTED);")), /TERMS NO_TERMS_RECORD: metered vendor "browserless"/],
  "the Anthropic SDK without a terms record": [{ manifest: COMPUTED, executor: CLAUDE }, /TERMS NO_TERMS_RECORD: api\.anthropic\.com /],
  "a host reached by running another tool": [{ ...also(HANDLER(`return getExecutor("other-tool")(input);`)),
    files: { "apps/api/src/capabilities/other-tool.ts": `registerCapability("other-tool", async () => fetch("https://api.unrecorded.net/v1"));` } },
    /TERMS NO_TERMS_RECORD: api\.unrecorded\.net \(in apps\/api\/src\/capabilities\/other-tool\.ts\)/],
  "a data address on a host whose licence page is only text": [also(HANDLER(`return fetch("https://www.openstreetmap.org/api/0.6/node/1");`)), /TERMS NO_TERMS_RECORD: www\.openstreetmap\.org /],
  "an import that is no file": [also("", `import { get } from "../lib/other-client";\n`), /TERMS IMPORT_NOT_FOUND: apps\/api\/src\/capabilities\/demo-registry-check\.ts imports "\.\.\/lib\/other-client"/],
  "no upstream-failure test for a tool that calls a model": [{ manifest: COMPUTED, executor: CLAUDE, tests: cases("success", "bad-input") }, /TESTS TEST_CASES_MISSING: .*\[upstream-failure\]/],
  "a metered vendor called free": [{ executor: METERED, terms: { metered_id: "demo" } }, /TESTS COST_CLASS_WRONG: free_unlimited, but metered vendor "demo" bills each call/],
  "a metered vendor without a stated cost": [{ executor: METERED, terms: { metered_id: "demo" } }, /PRICE COST_UNKNOWN: metered vendor "demo" needs external_cost_cents/],
  "the AI model called free": [{ manifest: COMPUTED, executor: CLAUDE }, /TESTS COST_CLASS_WRONG: free_unlimited, but the AI model \(api\.anthropic\.com\) bills each call/],
  "the AI model without a stated cost": [{ manifest: COMPUTED, executor: CLAUDE }, /PRICE COST_UNKNOWN: the AI model \(api\.anthropic\.com\) needs external_cost_cents/],
};
for (const [what, [change, line]] of Object.entries(NAMED)) {
  test(`refused: ${what}`, async () => {
    const { ok, lines } = await check(change);
    assert.equal(ok, false);
    assert.ok(lines.some(l => line.test(l)), lines.join("\n"));
  });
}

test("the same tools pass once they are right", async () => {
  const model = { ...TERMS, vendor: "Anthropic", hosts: ["api.anthropic.com"] };
  for (const [what, change] of Object.entries({
    "the path the record covers": STATS("https://stats.example-gov.net/eurostat/v1/"),
    "a record for the whole host beside one for a path": { ...STATS("https://stats.example-gov.net/taxes/v1/"), records: [EUROSTAT, { ...EUROSTAT, vendor: "Taxes", url_prefixes: undefined }] },
    "a paid vendor": { ...BILLED, executor: METERED },
    "new URL() inside the path the record covers": PATHS(`await fetch(new URL("v1", BASE)); return fetch(new URL("/eurostat/v2/" + input.n, BASE));`),
    "a pathname inside the path the record covers": PATHS(`const u = new URL(BASE); u.pathname = "/eurostat/v2"; return fetch(u);`),
    "a pathname on a host recorded as a whole": also(HANDLER("const u = new URL(LISTED); u.pathname = input.path; return fetch(u);")),
    "a tool that calls a model": { ...BILLED, records: [model], manifest: { ...BILLED.manifest, ...COMPUTED }, executor: CLAUDE, tests: cases("success", "bad-input", "upstream-failure") },
    "our own worker, which reaches nothing unrecorded": withWorker(STARTER, `fetch("https://register.example-gov.net/v1/");`),
    "a licence page": also(HANDLER(`return { attribution: "https://www.openstreetmap.org/copyright" };`)),
    "an import written with .mjs": { ...also("", `import { x } from "../lib/x.mjs";\n`), files: { "apps/api/src/lib/x.mts": "export const x = 1;\n" } },
  })) {
    const { ok, lines } = await check(change);
    assert.ok(ok, `${what}\n${lines.join("\n")}`);
  }
});

// ── a tool that is settings on a shared engine (apps/api/src/families) ──────

const FAMILY = "apps/api/src/families";
const ENGINE = `import { shared } from "../shared.js";\nasync function run(config, input, ctx) { return ctx.fetch(config.table, [["id", input.number]]); }\nexport const engine = { run };\n`;
const familyTool = (files = {}, change = {}) => ({ executor: null, tests: null, ...change,
  manifest: { family: "demo", upstream_note: "Asks only the fixed address in the family's source.yaml.", ...change.manifest },
  files: Object.fromEntries(Object.entries({
    [`${FAMILY}/registry.ts`]: "export const ENGINES = { demo: engine };\n",
    [`${FAMILY}/shared.ts`]: "export const shared = 1;\n",
    [`${FAMILY}/source-fetch.ts`]: "export const get = (source, table) => safeFetch(new URL(table, source.base_url));\n",
    [`${FAMILY}/demo/engine.ts`]: ENGINE,
    [`${FAMILY}/demo/source.yaml`]: "base_url: https://register.example-gov.net/v1/\n",
    [`${FAMILY}/demo/tools/${SLUG}.yaml`]: `slug: ${SLUG}\n`,
    [`${FAMILY}/demo/recordings/${SLUG}.json`]: "{}",
    [`${FAMILY}/demo/tools.test.ts`]: `const files = toolFiles("demo");\n${cases("success", "not-found", "upstream-failure")}`,
    ...files,
  }).filter(([, text]) => text !== null)) });
const FAMILY_REFUSED = {
  "no settings file": [familyTool({ [`${FAMILY}/demo/tools/${SLUG}.yaml`]: null }), /TERMS NO_EXECUTOR: /],
  "a source without a terms record": [familyTool({ [`${FAMILY}/demo/source.yaml`]: "base_url: https://api.unrecorded.net/\n" }), /TERMS NO_TERMS_RECORD: api\.unrecorded\.net \(in apps\/api\/src\/families\/demo\/source\.yaml\)/],
  "a source on a path its record does not cover": [familyTool({}, { records: [{ ...TERMS, url_prefixes: ["https://register.example-gov.net/open/"] }] }), /TERMS NO_TERMS_RECORD: https:\/\/register\.example-gov\.net\/v1\/ /],
  "a source without the deciding sentence": [familyTool({}, { terms: { deciding_quote: undefined } }), /TERMS NO_DECIDING_QUOTE: /],
  "a source whose resale is not settled": [familyTool({}, { terms: { resale: "unverified" } }), /TERMS RESALE_NOT_PERMITTED: /],
  "a tool its source's record does not list": [familyTool({}, { terms: { capabilities: ["old-tool"] } }), /TERMS NOT_ON_TERMS_RECORD: /],
  "another host inside the engine": [familyTool({ [`${FAMILY}/demo/engine.ts`]: `${ENGINE}fetch("https://api.unrecorded.net/v1");` }), /TERMS NO_TERMS_RECORD: api\.unrecorded\.net \(in apps\/api\/src\/families\/demo\/engine\.ts\)/],
  "another host in a file the engine imports": [familyTool({ [`${FAMILY}/shared.ts`]: `export const shared = fetch("https://api.unrecorded.net/v1");` }), /TERMS NO_TERMS_RECORD: api\.unrecorded\.net /],
  "no note on where the request goes": [familyTool({}, { manifest: { upstream_note: undefined } }), /TERMS NO_UPSTREAM_NOTE: /],
  "no test file for the family": [familyTool({ [`${FAMILY}/demo/tools.test.ts`]: null }), /TESTS NO_TEST_FILE: /],
  "a case the family's tests leave out": [familyTool({ [`${FAMILY}/demo/tools.test.ts`]: `toolFiles("demo");\n${cases("success", "not-found")}` }), /TESTS TEST_CASES_MISSING: .*\[upstream-failure\]/],
  "family tests that do not run over every tool": [familyTool({ [`${FAMILY}/demo/tools.test.ts`]: cases("success", "not-found", "upstream-failure") }), /TESTS TEST_NOT_ABOUT_TOOL: /],
  "no recorded answers for the tool": [familyTool({ [`${FAMILY}/demo/recordings/${SLUG}.json`]: null }), /TESTS TEST_NOT_ABOUT_TOOL: /],
  "a folder whose engine is not registered": [familyTool({ [`${FAMILY}/registry.ts`]: "export const ENGINES = {};\n" }), /TERMS NO_EXECUTOR: /],
  "an ordinary tool without tests, beside settings no engine owns": [{ ...familyTool({ [`${FAMILY}/registry.ts`]: "export const ENGINES = { other: engine };\n" }, { manifest: { family: undefined } }), executor: EXECUTOR }, /TESTS NO_TEST_FILE: apps\/api\/src\/capabilities\/demo-registry-check\.test\.ts/],
  "an ordinary tool without tests, beside a family's settings": [{ ...familyTool({}, { manifest: { family: undefined } }), executor: EXECUTOR }, /TESTS NO_TEST_FILE: apps\/api\/src\/capabilities\/demo-registry-check\.test\.ts/],
  "a manifest that names another family": [familyTool({}, { manifest: { family: "other" } }), /TESTS NOT_THE_FAMILY_TOOL: /],
  "a price under the floor": [familyTool({}, { manifest: { price_cents: 1 } }), /PRICE BELOW_FLOOR: /],
};
test("a family tool that meets every condition passes", async () => {
  const { ok, lines } = await check(familyTool());
  assert.ok(ok, lines.join("\n"));
});
for (const [what, [change, line]] of Object.entries(FAMILY_REFUSED)) {
  test(`refused, family tool: ${what}`, async () => {
    const { ok, lines } = await check(change);
    assert.equal(ok, false);
    assert.ok(lines.some(l => line.test(l)), lines.join("\n"));
  });
}

test("a tool with personal data is marked for the reviewer, and a screening output as needing Petter's yes", async () => {
  const marks = async manifest => (await check({ manifest })).lines.filter(l => /^  (?:needs Petter's yes: |for the reviewer, personal data: )/.test(l));
  assert.deepEqual(await marks({ processes_personal_data: false, gdpr_art_22_classification: "data_lookup" }), []);
  assert.match((await marks({ processes_personal_data: true, gdpr_art_22_classification: "data_lookup" })).join("\n"), /^  for the reviewer, personal data: [^\n]*Anything else about people needs Petter's yes$/);
  assert.match((await marks({ processes_personal_data: false, gdpr_art_22_classification: "screening_signal" })).join("\n"), /^[^\n]*screening_signal[^\n]*sanctions-type[^\n]*$/);
});

test("every file allowed to start a program is still the text a reviewer read", () => {
  for (const [path, { sha256 }] of Object.entries(OWN_WORKERS)) {
    const now = textHash(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
    assert.equal(now, sha256, `${path} was edited. Have the edit reviewed: may it still start only our own file? Then put ${now} in OWN_WORKERS.`);
  }
});

test("the price has a floor and no ceiling", async () => {
  for (const price_cents of [2, 100, 101, 2500]) assert.ok((await check(manifest({ price_cents }))).ok, `${price_cents}`);
});

test("an upstream reached through a shared module or another tool is found", async () => {
  const change = { executor: `import { registerCapability } from "./index.js";\nimport { get } from "../lib/other-client.js";\nregisterCapability("${SLUG}", async () => get());`,
    files: { "apps/api/src/lib/other-client.ts": `export const get = () => fetch("https://unrecorded.example-gov.net/v1");\n` } };
  const { lines } = await check(change);
  assert.ok(lines.some(l => l.includes("unrecorded.example-gov.net (in apps/api/src/lib/other-client.ts)")), lines.join("\n"));
});

const OTHER_HOST = {
  "scheme + constant": also(`const HOST = "api.unrecorded.net";\n${HANDLER(`return fetch("https://" + HOST + "/v1");`)}`),
  "template with a constant": also(`const HOST = "api.unrecorded.net";\n${HANDLER("return fetch(`https://${HOST}/v1`);")}`),
  "https.request options": also(HANDLER(`return https.request({ hostname: "api.unrecorded.net", path: "/" });`), HTTPS),
  "https.get options in a constant": also(`const options = { host: "api.unrecorded.net" };\n${HANDLER(`return https.request({ ...options, path: "/" });`)}`, HTTPS),
  // Text that looks like a label counts like any other address (reviewer's cases of 2026-12-23).
  "a source field in another file": { ...also(HANDLER("return fetch(FEEDS.flood.source);"), `import { FEEDS } from "../lib/feeds.js";\n`),
    files: { "apps/api/src/lib/feeds.ts": `export const FEEDS = { flood: { label: "Floods", source: "https://api.unrecorded.net/f.csv" } };\n` } },
  "a query with spaces": also(HANDLER("return fetch(`https://api.unrecorded.net/q?where=NAME = '${input.n}'`);")),
  "a data file": { ...also("", `import feeds from "./lib/feeds.json" with { type: "json" };\n`), files: { "apps/api/src/capabilities/lib/feeds.json": `{"flood":"https://api.unrecorded.net/f.csv"}` } },
  "a sentence": also(HANDLER("return { note: 'Details at https://api.unrecorded.net/about.' };")),
  "destructured source_url": also(`const SOURCE = { source_url: "https://api.unrecorded.net/v1" };\n${HANDLER(`const { source_url } = SOURCE; return fetch(source_url);`)}`),
  "destructured and renamed": also(`const SOURCE = { source_url: "https://api.unrecorded.net/v1" };\nconst { source_url: address } = SOURCE;\n${HANDLER("return fetch(address);")}`),
  "host set on a URL": also(HANDLER(`const u = new URL(LISTED); u.hostname = "api.unrecorded.net"; return fetch(u);`)),
  "host in a list": also(`const HOSTS = ["api.unrecorded.net"];\n${HANDLER("for (const h of HOSTS) await fetch(`https://${h}/v1`);")}`),
};
for (const [form, change] of Object.entries(OTHER_HOST)) {
  test(`an unrecorded host is found: ${form}`, async () => {
    const { ok, lines } = await check(change);
    assert.equal(ok, false);
    assert.ok(lines.some(l => l.startsWith("  TERMS NO_TERMS_RECORD: api.unrecorded.net ")), lines.join("\n"));
    assert.ok(!lines.some(l => l.includes("NO_UPSTREAM_NOTE")), lines.join("\n"));
  });
}

const OPEN_ADDRESS = {
  "fetch(input.url)": HANDLER("return fetch(input.url);"),
  "a destructured input": `registerCapability("second", async ({ url }) => fetch(url));`,
  "a checked and renamed input": HANDLER("const url = String(input.url).trim(); return safeFetch(url);"),
  "a helper that is given the input": `const get = (u) => fetch(u);\n${HANDLER("return get(input.url);")}`,
  "scheme + input": HANDLER(`return fetch("https://" + input.domain);`),
  "template with input": HANDLER("return fetch(`https://${input.domain}/robots.txt`);"),
  "part of a host + input": HANDLER(`return fetch("https://api." + input.zone);`),
  "a host that goes on into an expression": HANDLER("return fetch(`https://${input.region}.example-gov.net/v1`);"),
  "a base the input can replace": HANDLER("return fetch(new URL(input.path, LISTED));"),
  "configuration": HANDLER("return fetch(settings.baseUrl);"),
  "configuration with a written default": HANDLER("return fetch(settings.baseUrl ?? LISTED);"),
  "a link taken from an answer": HANDLER("const a = await (await fetch(LISTED)).json(); return fetch(a.next);"),
  "a paid vendor call to another address": HANDLER(`return meteredVendorFetch("demo", input.url, {});`),
  "a page rendered for the caller": HANDLER("return fetchRenderedHtml(input.url);"),
  "a socket": HANDLER("return new WebSocket(input.url);"),
};
Object.assign(OPEN_ADDRESS, {
  "https.request with a host from the caller": HANDLER("return https.request({ hostname: input.host });"),
  "https.request under another name": HANDLER("return ask(input.url);"),
  "a host set from the input": HANDLER("let u; u = new URL(LISTED); u.hostname = input.host; return fetch(u);"),
  "a default the caller overrides": `async function call(path, { base = LISTED } = {}) { return fetch(base + path); }\n${HANDLER("return call('/v1', { base: input.base });")}`,
  "a parameter that is changed": `async function get(u) { u = (await (await fetch(u)).json()).next; return fetch(u); }\n${HANDLER("return get(LISTED);")}`,
  "a generator": `function* pages(i) { yield i.url; }\n${HANDLER("for (const u of pages(input)) await fetch(u);")}`,
});
const NOTE = "Fetches the page the caller names, once, and stops when the site refuses.";
for (const [form, code] of Object.entries(OPEN_ADDRESS)) {
  test(`an address nobody wrote down needs a sentence for the reviewer: ${form}`, async () => {
    const executor = { ...also(code, `import https, { request as ask } from "node:https";\n`), ...(code.includes("meteredVendorFetch") && BILLED) };
    const where = new RegExp(`apps/api/src/capabilities/${SLUG}\\.ts:\\d+ requests an address`);
    const without = await check(executor);
    assert.equal(without.ok, false);
    assert.ok(without.lines.some(l => l.startsWith("  TERMS NO_UPSTREAM_NOTE: ") && where.test(l)), without.lines.join("\n"));
    const { ok, lines } = await check({ ...executor, manifest: { ...executor.manifest, upstream_note: NOTE } });
    assert.ok(ok, lines.join("\n"));
    assert.ok(lines.includes(`  for the reviewer, upstream_note (a page the caller names must go through the safe page reader, web-provider.ts or safe-fetch.ts; a host the caller names that is reached another way, or a page a search picked, needs Petter's yes): ${NOTE}`)
      && lines.some(l => where.test(l)), lines.join("\n"));
  });
}
test("an empty sentence, or a few words, is not one for the reviewer", async () => {
  for (const upstream_note of ["", "see code"]) {
    const { lines } = await check({ ...also(HANDLER("return fetch(input.url);")), manifest: { upstream_note } });
    assert.ok(lines.some(l => l.startsWith("  TERMS NO_UPSTREAM_NOTE: ")), lines.join("\n"));
  }
});
test("the sentence does not replace a terms record, and does not make a computed tool computed", async () => {
  const manifest = { upstream_note: NOTE };
  assert.equal((await check({ manifest, terms: { hosts: ["elsewhere.example-gov.net"] } })).ok, false);
  assert.equal((await check({ manifest: { ...COMPUTED, ...manifest }, executor: PURE.replace("async () => (", "async (i) => fetch(i.url) && (") })).ok, false);
});

test("an address that is rewritten many times is given up on, not followed forever", { timeout: 60_000 }, async () => {
  for (const [n, passes] of [[4, true], [40, true], [400, false]]) {
    const steps = Array.from({ length: n }, (_, i) => `if (input.a${i}) url = url + "&a${i}=1";`).join(" ");
    const { ok, lines } = await check(also(HANDLER(`let url = LISTED; ${steps} return fetch(url);`)));
    assert.equal(ok, passes, lines.join("\n"));
    if (!passes) assert.match(lines.join("\n"), /NO_UPSTREAM_NOTE: \S+ could not be traced in \d+ steps/);
  }
});

test("an address that starts from a recorded host passes, however it is built", async () => {
  for (const code of [
    HANDLER("return fetch(LISTED + '/v1/' + input.number);"),
    HANDLER("return fetch(`${LISTED}/v1/${input.number}`);"),
    HANDLER("const u = new URL('/v1', LISTED); u.searchParams.set('q', input.q); return fetch(u.toString());"),
    HANDLER("return fetch(new URL(`/v1/${input.number}`, LISTED), { headers: {} });"),
    `const BASES = { live: LISTED, test: "https://register.example-gov.net/test" };\n${HANDLER("return fetch(BASES[input.env]);")}`,
    `async function get(path, base = LISTED) { return fetch(base + path); }\n${HANDLER("return get('/v1');")}`,
    `const pages = (n) => { if (!n) return null; return LISTED + "/" + n; };\n${HANDLER("for (const u of [pages(1), pages(2)]) await fetch(u);")}`,
    HANDLER("let u = LISTED; if (input.old) u = LISTED + '/old'; return fetch(u);"),
    // Not requests.
    HANDLER("return { file: 'node.js', note: 'see docs.other.net', license_url: 'https://creativecommons.org/licenses/by/4.0/' };"),
    // Once false alarms.
    `async function get(u) { const r = await fetch(u); if (r.headers.get("retry-after")) throw 1; return r.json(); }\n${HANDLER("return get(LISTED);")}`,
    `import { other } from "../lib/other.js";\nasync function getJson(u) { return fetch(u); }\n${HANDLER("await other(); return getJson(LISTED);")}`,
    `import * as C from "../lib/other.js";\nimport { BASE as B } from "../lib/other.js";\n${HANDLER("await fetch(`${C.BASE}/x`); return fetch(B + '/x');")}`,
    `const PATH = "/v1";\n${HANDLER("return fetch(new URL(PATH, LISTED));")}`,
    `function pick(k) { if (k === "a") return LISTED; return undefined; }\n${HANDLER("return fetch(pick(input.k));")}`,
  ]) {
    const files = { "apps/api/src/lib/other.ts": `export const BASE = "https://register.example-gov.net";\nasync function getJson(label, u) { return fetch(u); }\nexport const other = () => getJson("x", BASE);\n` };
    const { ok, lines } = await check({ ...also(code), files });
    assert.ok(ok, `${code}\n${lines.join("\n")}`);
  }
});

test("before an onboarding run, a tool added after the check is held to it again and an older one is not", async () => {
  const root = repo();
  write(root, "docs/strategy/2026-12-23-new-tools-standing-approval.md", "x\n");
  git(root, "add", "-A"); git(root, "commit", "-qm", "the check lands");
  const later = { ...MANIFEST, slug: "later-tool", search_tags: undefined };
  delete later.search_tags;
  write(root, "manifests/later-tool.yaml", stringify(later));
  git(root, "add", "-A"); git(root, "commit", "-qm", "a later tool that lost its search terms");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD"); // merged: no longer new to a pull request
  assert.match((await run(root)).lines.at(-1), /0 new, 0 problems/);

  const mixed = await run(root, ["--onboarding", "old-tool, later-tool"]);
  assert.equal(mixed.ok, false);
  assert.ok(mixed.lines.includes("skip old-tool: older than this check"), mixed.lines.join("\n"));
  assert.ok(mixed.lines.some(l => l.startsWith("  TEXT SEARCH_TERMS")), mixed.lines.join("\n"));
  assert.equal((await run(root, ["--onboarding", "old-tool"])).ok, true);
  assert.equal((await run(root, ["--onboarding", "nobody"])).ok, false);
  renameSync(join(root, "manifests/later-tool.yaml"), join(root, "manifests/later.yaml"));
  assert.match((await run(root, ["--onboarding", "later-tool"])).lines.join("\n"), /FAIL "later-tool" is in manifests\/later\.yaml; onboarding reads manifests\/later-tool\.yaml/);
  for (const bad of ["", "all", "--all", "a b"]) await assert.rejects(run(root, ["--onboarding", bad]), /lowercase capability slugs/);
});

test("an onboarding run accepts a tool whose package release is done, and stops when it cannot see the history", async () => {
  const root = repo({ files: { "packages/mcp-server/src/entry-points.ts": `export const lists = ["${SLUG}"];\n` }, pending: "tools: []\n" });
  await assert.rejects(run(root, ["--onboarding", SLUG]), /fetch-depth: 0/);
  write(root, "packages/strale-capabilities/capabilities.json", `{"capabilities":[{"slug":"${SLUG}"}]}`);
  git(root, "checkout", "-q", "main");
  write(root, "docs/strategy/2026-12-23-new-tools-standing-approval.md", "x\n");
  git(root, "add", "docs"); git(root, "commit", "-qm", "the check lands");
  git(root, "checkout", "-q", "branch"); git(root, "merge", "-q", "main", "-m", "merge");
  const { ok, lines } = await run(root, ["--onboarding", SLUG]);
  assert.ok(ok, lines.join("\n"));
  assert.match(lines.at(-1), /1 checked/);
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
    const { ok, lines } = await check({ pending: `tools:\n  - { slug: ${SLUG}, needs: [strale-capabilities] }\n  - ${row}\n` });
    assert.equal(ok, false); assert.match(lines.join("\n"), wanted);
  }
});

test("a tag counts only on a test that runs and asserts", () => {
  const found = source => [...testedCases(source)];
  assert.deepEqual(found(`describe("[success]", () => { it("a", () => { expect(1); }); });`), ["success"]);
  assert.deepEqual(found(`it.each([1])("[success] %s", () => { expect(1); }, 5000);`), ["success"]);
  for (const source of [`it.skip("[success]", () => { expect(1); });`, `it.todo("[success]");`, `describe.skip("x", () => { it("[success]", () => { expect(1); }); });`,
    `it("[success]", () => { run(); });`, `it("[success]", () => { run(); // expect(1) comes later\n });`,
    `it("[success]", () => { /* expect(run()).toBe(1) */ run(); });`, `it("[success]", () => { run("expect(1)"); });`, `// it("[success]", () => { expect(1); });`]) assert.deepEqual(found(source), [], source);
});

test("CI runs the checks and their tests in the job a merge waits for, with the history they need", () => {
  const { jobs } = parseYaml(readFileSync(join(REPO, ".github/workflows/ci.yml"), "utf8"));
  const job = Object.values(jobs).find(j => j.steps?.some(s => s.run === "npm run new-tools:check"));
  assert.ok(job, "no job runs new-tools:check");
  assert.equal(job, jobs.gates);
  assert.ok([jobs.check.needs].flat().includes("gates"));
  for (const name of ["new-tools:check", "new-tools:test", "vendor-terms:check", "vendor-terms:test", "price-changes:check"]) {
    const step = job.steps.find(s => s.run === `npm run ${name}`);
    assert.ok(step && !step.if && !step["continue-on-error"], name);
  }
  assert.equal(job.steps.find(s => s.uses?.startsWith("actions/checkout"))?.with?.["fetch-depth"], 0);
  const { scripts } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  assert.match(scripts["price-changes:check"], /--test .*apps\/web\/test\/price-changes\.test\.ts$/);
});

// ── a source Petter accepted although its terms leave resale open: the gate and the listing job say the same ──

const DECISION = "DEC-20990101-A";
const decided = (title, head = "feature: demo, active", id = DECISION) => ({ "docs/decisions/ACTIVE.md": `- **${id}** (${head}): **${title}** Decided by Petter in session on 2099-01-01. It covers \`${SLUG}\`.\n` });
const YES = decided("The demo lookup may go on sale.");
const OPEN_TERMS = { resale: "unverified", accepted_in: DECISION, deciding_quote: undefined, decision_ref: DECISION };
const PENDING = { data_access: { lane: "allowed_with_checks", acquisition_method: "vendor_api", checks: "pending" } };

test("a tool whose source Petter accepted by name passes, with its checks still pending", async () => {
  const { ok, lines } = await check({ manifest: PENDING, terms: OPEN_TERMS, files: YES });
  assert.ok(ok, lines.join("\n"));
  assert.equal(sourceTermsFor(SLUG, "allowed_with_checks", [{ ...TERMS, ...OPEN_TERMS }]), "permitted");
});

test("pending checks still stop a tool whose sources nobody had to accept", async () => {
  const { lines } = await check({ manifest: PENDING, files: YES });
  assert.match(lines.join("\n"), /TERMS CHECKS_PENDING/);
});

const NOT_SELLABLE = {
  "no decision named": [{ ...OPEN_TERMS, accepted_in: undefined }, YES],
  "something else in place of a decision": [{ ...OPEN_TERMS, accepted_in: "Petter said yes" }, YES],
  "terms that forbid resale": [{ ...OPEN_TERMS, resale: "prohibited" }, YES],
  "the older word for it": [{ ...OPEN_TERMS, resale: "forbidden" }, YES],
  "a host on the list of sources we may not use": [{ ...OPEN_TERMS, hosts: [...TERMS.hosts, "api.llama.fi"] }, YES],
  "a host under a site on the blocklist": [{ ...OPEN_TERMS, hosts: [...TERMS.hosts, "api.linkedin.com"] }, YES],
};
for (const [name, [terms, files]] of Object.entries(NOT_SELLABLE)) {
  test(`both the gate and the listing job refuse ${name}`, async () => {
    const { ok, lines } = await check({ manifest: PENDING, terms, files });
    assert.equal(ok, false);
    assert.match(lines.join("\n"), /TERMS RESALE_NOT_PERMITTED/);
    assert.match(lines.join("\n"), /TERMS CHECKS_PENDING/);
    assert.equal(sourceTermsFor(SLUG, "allowed_with_checks", [{ ...TERMS, ...terms }]), "not_permitted");
  });
}

// The listing job cannot read the decisions. vendor-terms:check refuses these rows too, so they never reach it.
const NOT_ACCEPTED = {
  "a decision that is not there": { "docs/decisions/ACTIVE.md": "# Active\n" },
  "a superseded decision": decided("The demo lookup may go on sale.", "feature: demo, superseded 2099-01-02 by DEC-20990102-A"),
  "a decision that stops the tool": decided("The demo lookup comes off sale."),
  "a host the decision does not cover": { ...YES, "config/accepted-sources.json": JSON.stringify({ [DECISION]: ["other.example-gov.net"] }) },
  "a decision about another tool": { "docs/decisions/ACTIVE.md": YES["docs/decisions/ACTIVE.md"].replace(SLUG, "other-tool") },
};
for (const [name, files] of Object.entries(NOT_ACCEPTED)) {
  test(`the gate refuses ${name}`, async () => {
    const { lines } = await check({ manifest: PENDING, terms: OPEN_TERMS, files });
    assert.match(lines.join("\n"), /TERMS ACCEPTANCE_NOT_VALID/);
    assert.match(lines.join("\n"), /TERMS CHECKS_PENDING/);
  });
}

test("a second record that names the tool and forbids resale stops it, also when the code reaches only the first", async () => {
  const records = [{ ...TERMS, ...OPEN_TERMS }, { ...TERMS, vendor: "Second Register", hosts: ["second.example-gov.net"], resale: "prohibited" }];
  const { lines } = await check({ manifest: PENDING, records, files: YES });
  assert.match(lines.join("\n"), /TERMS RESALE_NOT_PERMITTED: Second Register/);
  assert.equal(sourceTermsFor(SLUG, "allowed_with_checks", records), "not_permitted");
});
