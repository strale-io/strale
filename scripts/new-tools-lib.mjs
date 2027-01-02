/**
 * What a new tool must have before it reaches main (DEC-20261223-A).
 *
 * Petter's standing approval of 2026-12-23 lets a session add a tool without a
 * per-tool yes, on four conditions he named: its terms are checked, it has
 * relevant tests, the website gets updated, and the external text gets updated.
 * This file is those conditions, plus the price floor, as code. DEC-20270101-A
 * widened it: a source whose terms say nothing may pass after a 72-hour notice
 * (source-notices.mjs), and a tool may read a page the caller names.
 *
 * A tool is new when its slug is in no manifest at the merge base with main.
 * Existing tools are never failed; `--all` counts how they would do.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tsImport } from "tsx/esm/api";
import ts from "typescript";
import { parse as parseYaml } from "yaml";
import { REGISTER as TERMS_REGISTER } from "./check-vendor-terms.mjs";
import { sourceIndex, upstreamsOf } from "./new-tool-upstreams.mjs";
import { acceptanceProblems } from "./source-acceptances.mjs";
import { noticeProblems, queueOnMain } from "./source-notices.mjs";

/** The listing job's own rule, blocklists included, so that the two cannot disagree about a record. */
export const { recordPermitsResale, sourceTermsFor } = await tsImport("../apps/api/src/lib/vendor-terms.ts", import.meta.url);

export const CONDITIONS = ["TERMS", "TESTS", "WEBSITE", "TEXT", "PRICE"];
export const PENDING_RELEASES = "docs/release/pending-tool-releases.yaml";
export const PACKAGED_CATALOGUE = "packages/strale-capabilities/capabilities.json";
/** The standing approval's floor. It has no ceiling (DEC-20261223-A). */
export const MIN_PRICE_CENTS = 2;

const FREE = new Set(["free_unlimited", "free_quota"]);
const PAID = new Set(["paid_with_free_tier", "paid_prepaid", "paid_subscription"]);
/** Each case a new tool's own test file must cover, by the tag in the test title. */
const CASES = {
  fetching: ["success", "not-found", "upstream-failure"],
  // Computed, but by calling a model: there is nothing to find, and the call can fail.
  generated: ["success", "bad-input", "upstream-failure"],
  computed: ["success", "bad-input"],
};

/** Providers whose probe sends the key but reads a list the vendor does not bill for. */
const UNBILLED_PROBES = new Map([["anthropic", "/v1/models"]]);

const filled = value => typeof value === "string" && value.trim().length > 0;
const isoDay = value => filled(value) && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

// ── inputs ──────────────────────────────────────────────────────────────────

export function loadManifests(root) {
  return readdirSync(join(root, "manifests")).filter(f => /\.ya?ml$/.test(f)).sort().map(name => {
    const file = `manifests/${name}`;
    return { file, manifest: parseYaml(readFileSync(join(root, file), "utf8")) ?? {} };
  });
}

/** Slugs that have a manifest at the merge base. Throws when the base cannot be read. */
export function slugsAtBase(root, baseRef = "origin/main") {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
  let base;
  try { base = git("merge-base", baseRef, "HEAD").trim(); }
  catch { throw new Error(`cannot tell which tools are new: ${baseRef} is not reachable. Run: git fetch origin main`); }
  return slugsAt(git, base);
}
const slugsAt = (git, commit) => new Set(git("grep", "-hE", "^slug:", commit, "--", "manifests/").trim().split("\n").map(line => parseYaml(line).slug));

/** Added by the same commit as this check, and never moved: it marks when the check landed. */
const GATE_RECORD = "docs/strategy/2026-12-23-new-tools-standing-approval.md";

/** Slugs that had a manifest before this check landed. Throws when the history does not reach that far. */
export function slugsBeforeGate(root) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }).trim();
  const landed = git("log", "--diff-filter=A", "--format=%H", "--", GATE_RECORD).split("\n").at(-1);
  try { return slugsAt(git, git("rev-parse", "--verify", `${landed || "missing"}^`)); }
  catch { throw new Error(`cannot tell which tools are older than this check: the history of ${GATE_RECORD} is not here. Fetch the full history (fetch-depth: 0)`); }
}

/** A dependency-free TypeScript content file of the site, as a module. */
export async function siteModule(root, path) {
  const js = ts.transpileModule(readFileSync(join(root, path), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}

function deactivatedSlugs(root) {
  const source = readFileSync(join(root, "apps/api/src/capabilities/auto-register.ts"), "utf8");
  const tree = ts.createSourceFile("auto-register.ts", source, ts.ScriptTarget.Latest, true);
  const out = new Set();
  const visit = node => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === "DEACTIVATED" && node.initializer && ts.isNewExpression(node.initializer)) {
      for (const row of node.initializer.arguments?.[0]?.elements ?? []) {
        if (ts.isArrayLiteralExpression(row) && ts.isStringLiteral(row.elements[0])) out.add(row.elements[0].text);
        // ...["a", "b"].map(slug => [slug, "one reason for all"])
        const spread = ts.isSpreadElement(row) && ts.isCallExpression(row.expression) && ts.isPropertyAccessExpression(row.expression.expression)
          ? row.expression.expression.expression : undefined;
        if (spread && ts.isArrayLiteralExpression(spread)) for (const e of spread.elements) if (ts.isStringLiteral(e)) out.add(e.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (!out.size) throw new Error("found no DEACTIVATED list in auto-register.ts");
  return out;
}

/**
 * From dependency-manifest.ts: slugs whose provider has a health probe that costs
 * nothing (no credentials sent, or none exist), and the providers we pay, by host and by slug.
 */
function providers(root) {
  const source = readFileSync(join(root, "apps/api/src/lib/dependency-manifest.ts"), "utf8");
  const tree = ts.createSourceFile("dependency-manifest.ts", source, ts.ScriptTarget.Latest, true);
  const probed = new Set(), paidHosts = new Map(), paidSlugs = new Map();
  const visit = node => {
    if (ts.isObjectLiteralExpression(node)) {
      const prop = name => node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(tree) === name)?.initializer;
      const probe = prop("healthProbe");
      if (probe && prop("capabilities")) {
        const path = UNBILLED_PROBES.get(prop("name")?.text);
        const free = /\bskipAuth:\s*true\b/.test(probe.getText(tree)) || prop("authType")?.text === "none"
          || (path !== undefined && probe.getText(tree).includes(`path: "${path}"`));
        const retired = prop("retired")?.kind === ts.SyntaxKind.TrueKeyword;
        const slugs = ["capabilities", "fallbackCapabilities"].flatMap(list => [...(prop(list)?.elements ?? [])]).filter(ts.isStringLiteral).map(e => e.text);
        if (free && !retired) slugs.forEach(slug => probed.add(slug));
        if (prop("tier")?.text === "paid") {
          const name = prop("name").text;
          for (const e of [prop("baseUrl"), ...(prop("fallbackBaseUrls")?.elements ?? [])]) if (URL.canParse(e?.text)) paidHosts.set(new URL(e.text).hostname, name);
          slugs.forEach(slug => paidSlugs.set(slug, name));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return { probed, paidHosts, paidSlugs };
}

/** The names of the packages in this repository. */
const workspaceNames = root => readdirSync(join(root, "packages")).map(dir => join(root, "packages", dir, "package.json"))
  .filter(existsSync).map(file => JSON.parse(readFileSync(file, "utf8")).name);

/** Package source files that a release would have to carry, as { pkg, text }. */
function packageSources(root) {
  const out = [];
  const walk = (pkg, dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (["node_modules", "dist", "build", "test", "tests", "__tests__"].includes(entry.name) || entry.name.startsWith(".")) continue;
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(pkg, path);
      else if (path !== PACKAGED_CATALOGUE && /\.(ts|js|mjs|cjs|py|json)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        out.push({ pkg, text: readFileSync(join(root, path), "utf8") });
      }
    }
  };
  for (const entry of readdirSync(join(root, "packages"), { withFileTypes: true })) if (entry.isDirectory()) walk(entry.name, `packages/${entry.name}`);
  return out;
}

export async function loadContext(root, now = new Date()) {
  const [{ jobFor }, countries] = await Promise.all([
    siteModule(root, "apps/web/src/content/jobs.ts"), siteModule(root, "apps/web/src/content/countries.ts")]);
  const pending = parseYaml(readFileSync(join(root, PENDING_RELEASES), "utf8"))?.tools ?? [];
  const sources = sourceIndex(root);
  const found = new Map();
  return {
    root, now, today: now.toISOString().slice(0, 10),
    read: path => readFileSync(join(root, path), "utf8"),
    queueOnMain: () => queueOnMain(root, now),
    upstreams: slug => { if (!found.has(slug)) found.set(slug, upstreamsOf(slug, sources)); return found.get(slug); },
    terms: JSON.parse(readFileSync(join(root, TERMS_REGISTER), "utf8")),
    deactivated: deactivatedSlugs(root),
    ...providers(root),
    workspace: workspaceNames(root),
    jobFor, countryByPrefix: countries.COUNTRY_BY_PREFIX, companyDataPrefix: countries.companyDataPrefix,
    packaged: new Set(JSON.parse(readFileSync(join(root, PACKAGED_CATALOGUE), "utf8")).capabilities.map(c => c.slug)),
    packages: packageSources(root),
    pending: new Map(pending.map(row => [row?.slug, row?.needs ?? []])),
  };
}

// ── the conditions; each returns [code, what is wrong and what to do] pairs ──

/** The record for one address: one that names its path, or else one for the whole host. */
function termsRecordFor(written, onHost) {
  const url = URL.canParse(written) ? new URL(written).href : written; // resolves ".."
  return onHost.find(r => r.url_prefixes?.some(p => url.startsWith(p))) ?? onHost.find(r => !r.url_prefixes);
}

/**
 * Does a call cost us money whatever the manifest says? Names who bills it. It
 * knows metered vendors, the AI model, providers marked paid in
 * dependency-manifest.ts, and code that guards a paid call. A vendor that is in
 * none of those is for the reviewer.
 */
function billedBy(slug, ctx) {
  const { metered, hosts, paid } = ctx.upstreams(slug);
  const by = metered.map(id => `metered vendor "${id}"`);
  for (const host of hosts.keys()) {
    const record = ctx.terms.find(r => r.metered_id && r.hosts.includes(host));
    if (host === "api.anthropic.com") by.push("the AI model (api.anthropic.com)");
    else if (record) by.push(`metered vendor "${record.metered_id}"`);
    else if (ctx.paidHosts.has(host)) by.push(`paid provider "${ctx.paidHosts.get(host)}"`);
  }
  if (!by.length) by.push(...paid.map(id => `paid provider "${id}"`));
  if (!by.length && ctx.paidSlugs.has(slug)) by.push(`paid provider "${ctx.paidSlugs.get(slug)}"`);
  return [...new Set(by)].join(" and ");
}

/** Each request whose address the code does not write out, as a line with its place. */
export function untracedRequests(open) {
  return [...new Set(open.map(({ node, why }) => {
    const tree = node.getSourceFile();
    while (node.parent.expression === node && (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent))) node = node.parent;
    return `${tree.fileName}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} ${why}: ${node.getText(tree).replace(/\s+/g, " ").slice(0, 60)}`;
  }))];
}

export function checkTerms({ slug, manifest }, ctx) {
  const out = [];
  const fail = (code, detail) => out.push([code, detail]);
  const { executor, family, hosts, metered, open, unread, unnamedVendor, imports, network } = ctx.upstreams(slug);
  if (!executor.length) return [["NO_EXECUTOR", `no file under apps/api/src/capabilities registers "${slug}"`]];
  const access = manifest.data_access ?? {};
  const computed = access.acquisition_method === "computed";
  if (!access.lane) fail("NO_DATA_ACCESS", "the manifest has no data_access block");
  const untraced = untracedRequests(open);
  const noted = (manifest.upstream_note ?? "").trim().length >= 20;
  if (!noted) for (const where of untraced) fail("NO_UPSTREAM_NOTE", `${where}. Write the host out, or say in the manifest's upstream_note where the request goes and why that is allowed. A page the caller names must be read with the safe page reader (capabilities/lib/web-provider.ts, lib/safe-fetch.ts)`);
  if (family && !noted) fail("NO_UPSTREAM_NOTE", `the ${family} engine puts its addresses together from settings: say in upstream_note where requests go and why that is allowed`);
  for (const { specifier, file } of unread) fail("IMPORT_NOT_FOUND", `${file} imports "${specifier}", which is no file here, so nobody checked what it reaches`);
  for (const file of unnamedVendor) fail("VENDOR_NOT_WRITTEN", `${file} calls a metered vendor whose id is not written out. Pass the id as text in that call`);
  for (const { specifier, file } of imports) {
    if (/^(?:node:)?child_process$/.test(specifier)) fail("STARTS_A_PROGRAM", `${file} imports ${specifier}. A program it starts can reach anything, and this check cannot see what`);
    if (ctx.workspace.some(name => specifier === name || specifier.startsWith(`${name}/`))) fail("WORKSPACE_IMPORT", `${file} imports "${specifier}", one of our published packages, which this check does not read. Call the code under apps/api instead`);
  }
  // The rule of validateManifest in apps/api/src/lib/onboarding-gates.ts, which loads the database and cannot be imported here.
  const personal = manifest.processes_personal_data;
  if (typeof personal !== "boolean") fail("NO_PERSONAL_DATA_ANSWER", "processes_personal_data must be true or false");
  if (personal === false && [manifest.personal_data_categories ?? []].flat().length) fail("PERSONAL_DATA_MISMATCH", "personal_data_categories is filled in, but processes_personal_data is false");

  const records = new Map();
  for (const [host, uses] of hosts) {
    const onHost = ctx.terms.filter(r => r.hosts.includes(host));
    for (const { url, file } of uses) {
      const record = termsRecordFor(url, onHost);
      if (record) records.set(record.vendor, record);
      else if (onHost.length) fail("NO_TERMS_RECORD", `${url} (in ${file}): the record for ${host} covers only ${onHost.flatMap(r => r.url_prefixes).join(", ")}. Write the full path, or record the terms for this one`);
      else fail("NO_TERMS_RECORD", `${host} (in ${file}) has no record in ${TERMS_REGISTER}`);
    }
  }
  for (const id of metered) {
    const record = ctx.terms.find(r => r.metered_id === id);
    if (record) records.set(record.vendor, record); else fail("NO_TERMS_RECORD", `metered vendor "${id}" has no record in ${TERMS_REGISTER}`);
  }
  // The listing job asks every record that names the tool, so this does too, reached by the code or not.
  for (const record of ctx.terms) if (record.capabilities?.includes(slug) && !records.has(record.vendor) && !recordPermitsResale(record)) fail("RESALE_NOT_PERMITTED", `${record.vendor}: resale is "${record.resale}", and the record names "${slug}"`);
  let accepted = false;
  for (const record of records.values()) {
    const silent = record.resale === "silent";
    const named = record.accepted_in !== undefined;
    if (silent) {
      for (const why of noticeProblems(record, { read: ctx.read, onMain: ctx.queueOnMain, register: ctx.terms, now: ctx.now })) fail("NOTICE_NOT_SETTLED", `${record.vendor}: ${why}`);
    } else if (!recordPermitsResale(record)) fail("RESALE_NOT_PERMITTED", `${record.vendor}: resale is "${record.resale}"`);
    const against = named ? acceptanceProblems(record, { read: ctx.read }) : [];
    for (const why of against) fail("ACCEPTANCE_NOT_VALID", `${record.vendor}: ${why}`);
    const onDecision = named && !against.length && recordPermitsResale(record);
    accepted ||= onDecision;
    if (!/^https:\/\/\S+$/.test(record.terms_url ?? "")) fail("TERMS_INCOMPLETE", `${record.vendor}: no terms_url`);
    if (!isoDay(record.accessed) || record.accessed > ctx.today) fail("TERMS_INCOMPLETE", `${record.vendor}: no valid date the terms were read (accessed)`);
    if (!silent && !onDecision && (record.deciding_quote ?? "").trim().length < 20) fail("NO_DECIDING_QUOTE", `${record.vendor}: add deciding_quote, the sentence in the terms that allows resale, in the vendor's own words`);
    if (!record.capabilities?.includes(slug)) fail("NOT_ON_TERMS_RECORD", `${record.vendor}: the record does not list "${slug}" under capabilities`);
  }
  // `recorded` says that the terms permit resale. A tool on a source Petter accepted stays `pending`; its other records are checked above.
  if (access.lane === "allowed_with_checks" && access.checks !== "recorded" && !accepted) fail("CHECKS_PENDING", "data_access.checks is not `recorded`: the source's terms are not settled yet");
  if (!hosts.size && !metered.length && !untraced.length) {
    if (!computed && !noted) fail("NO_UPSTREAM_NOTE", `the executor names no upstream, but the manifest says it gets data by ${access.acquisition_method ?? "(nothing)"}. Say in upstream_note where the data comes from and why that is allowed; the reviewer reads it`);
    if (computed && network) fail("COMPUTED_CALLS_OUT", "the manifest says computed, but the executor uses the network");
  }
  const dataHosts = [...hosts.keys()].filter(h => h !== "api.anthropic.com");
  if (computed && (dataHosts.length || untraced.length)) fail("COMPUTED_CALLS_OUT", `the manifest says computed, but the executor ${dataHosts.length ? `names ${dataHosts.join(", ")}` : "makes a request"}`);
  return dedupe(out);
}

/** Does this code call expect(…)? Reads calls, so the word in a comment or a string does not count. */
function asserts(node) {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "expect") return true;
  return !!ts.forEachChild(node, asserts);
}

/** Tags ("[success]") on the titles of tests that run and assert something. */
export function testedCases(source) {
  const tree = ts.createSourceFile("tool.test.ts", source, ts.ScriptTarget.Latest, true);
  const found = new Set();
  const visit = (node, titles) => {
    if (ts.isCallExpression(node)) {
      // it("…"), describe("…"), and it.each(rows)("…"); anything skipped, todo or conditional is not a test that runs.
      let callee = node.expression;
      const each = ts.isCallExpression(callee) && ts.isPropertyAccessExpression(callee.expression) && callee.expression.name.text === "each";
      if (each) callee = callee.expression.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.getText(tree) : "";
      if (/^(it|test|describe)\.(skip|todo|fails|skipIf|runIf)\b/.test(callee.getText(tree))) return;
      const title = node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) ? node.arguments[0].text : "";
      if (name === "describe") { ts.forEachChild(node, child => visit(child, `${titles} ${title}`)); return; }
      if (name === "it" || name === "test") {
        // Any argument: the body may be followed by a timeout.
        if (node.arguments.slice(1).some(asserts)) for (const m of `${titles} ${title}`.matchAll(/\[([a-z-]+)\]/g)) found.add(m[1]);
        return;
      }
    }
    ts.forEachChild(node, child => visit(child, titles));
  };
  visit(tree, "");
  return found;
}

export function checkTests({ slug, manifest }, ctx) {
  const out = [];
  const fail = (code, detail) => out.push([code, detail]);
  // A family's tools share one test file, which runs its cases on every settings file and its recorded answers.
  // Only for a tool whose manifest says it is one: any other tool needs tests of its own.
  const settled = ctx.upstreams(slug).family;
  const family = settled && manifest.family === settled ? settled : undefined;
  if (settled && !family) fail("NOT_THE_FAMILY_TOOL", `${settled} has a settings file for "${slug}", and the manifest does not name that family. One slug is one tool`);
  const file = family ? `apps/api/src/families/${family}/tools.test.ts` : `apps/api/src/capabilities/${slug}.test.ts`;
  const kind = manifest.data_access?.acquisition_method !== "computed" ? "fetching"
    : ctx.upstreams(slug).network ? "generated" : "computed";
  if (!existsSync(join(ctx.root, file))) fail("NO_TEST_FILE", `${file} does not exist`);
  else {
    const source = readFileSync(join(ctx.root, file), "utf8");
    const have = testedCases(source);
    const missing = CASES[kind].filter(c => !have.has(c));
    if (missing.length) fail("TEST_CASES_MISSING", `${file} has no running, asserting test tagged ${missing.map(c => `[${c}]`).join(", ")} in its title`);
    if (!family && !source.includes(slug)) fail("TEST_NOT_ABOUT_TOOL", `${file} never mentions "${slug}"`);
    const recording = `apps/api/src/families/${family}/recordings/${slug}.json`;
    if (family && !(source.includes("toolFiles(") && existsSync(join(ctx.root, recording)))) fail("TEST_NOT_ABOUT_TOOL", `${file} must run over every settings file (toolFiles), and ${recording} must hold the publisher's answers for "${slug}"`);
  }

  const fixtures = [manifest.test_fixtures?.known_answer ?? []].flat();
  const needsInput = Object.keys(manifest.input_schema?.properties ?? {}).length > 0;
  const usable = fixtures.some(f => f?.input && (!needsInput || Object.keys(f.input).length)
    && f.expected_fields?.some(e => e.reliability === "guaranteed" && filled(e.field) && filled(e.operator)));
  if (!usable) fail("NO_KNOWN_ANSWER", "test_fixtures.known_answer needs a real input and at least one guaranteed expected field");

  const cost = manifest.cost_class;
  if (!FREE.has(cost) && !PAID.has(cost)) fail("NO_COST_CLASS", "cost_class is missing or not a known class, so nothing says how the tool is monitored");
  if ((cost === "free_quota" || cost === "paid_with_free_tier") && !(manifest.quota_cap > 0)) fail("NO_QUOTA_CAP", `${cost} needs quota_cap, or scheduled tests can use up the allowance`);
  if (FREE.has(cost) && manifest.external_cost_cents > 0) fail("COST_CLASS_WRONG", `${cost} but external_cost_cents is ${manifest.external_cost_cents}: scheduled tests would spend money`);
  const biller = billedBy(slug, ctx);
  if (FREE.has(cost) && biller) fail("COST_CLASS_WRONG", `${cost}, but ${biller} bills each call: use a paid cost_class, so scheduled tests do not spend money`);
  if (PAID.has(cost) && !ctx.probed.has(slug)) fail("PAID_NOT_PROBED", `${cost} is never tested on a schedule, so a provider in dependency-manifest.ts must list "${slug}" with a health probe that sends no credentials (skipAuth: true)`);
  return out;
}

export function checkWebsite({ slug, manifest }, ctx) {
  const out = [];
  const fail = (code, detail) => out.push([code, detail]);
  if (/-delete-me$|^zzz-|test-solution/.test(slug)) fail("INTERNAL_SLUG", "the site and catalogue hide slugs of this shape");
  if (manifest.visible === false) fail("HIDDEN", "visible: false keeps the tool off the site");
  if (manifest.marketplace_eligible === false) fail("HIDDEN", "marketplace_eligible: false keeps the tool off the site");
  if (ctx.deactivated.has(slug)) fail("DEACTIVATED", "the slug is in DEACTIVATED in auto-register.ts, so it is never served or listed");
  if (!ctx.jobFor(slug, manifest.category)) fail("NO_JOB_GROUP", `place category "${manifest.category}" (or the slug) in apps/web/src/content/jobs.ts; the site build fails without it`);
  const prefix = ctx.companyDataPrefix(slug);
  if (prefix && !ctx.countryByPrefix[prefix]) fail("NO_COUNTRY", `add "${prefix}" to COUNTRY_BY_PREFIX in apps/web/src/content/countries.ts`);
  return out;
}

export function checkText({ slug, manifest }, ctx) {
  const out = [];
  const fail = (code, detail) => out.push([code, detail]);
  if (!filled(manifest.name) || manifest.name.length > 60) fail("NAME", "name must be 1 to 60 characters");
  const length = (manifest.description ?? "").trim().length;
  if (length < 50 || length > 160) fail("DESCRIPTION", `description is ${length} characters; it must be 50 to 160`);
  const tags = Array.isArray(manifest.search_tags) ? manifest.search_tags.filter(filled) : [];
  if (new Set(tags.map(t => t.trim().toLowerCase())).size < 3) fail("SEARCH_TERMS", "search_tags needs at least three different phrases a buyer would type");
  const needs = ctx.pending.get(slug) ?? [];
  if (!ctx.packaged.has(slug) && !needs.includes("strale-capabilities")) {
    fail("PACKAGED_CATALOGUE", `${PACKAGED_CATALOGUE} does not have "${slug}": list it in ${PENDING_RELEASES} with needs: [strale-capabilities]`);
  }
  const named = new RegExp(`["'\`]${slug}["'\`]`);
  for (const pkg of new Set(ctx.packages.filter(p => named.test(p.text)).map(p => p.pkg))) {
    if (!needs.includes(pkg)) fail("PACKAGE_RELEASE", `packages/${pkg} names "${slug}", so it needs a release: list ${pkg} under needs in ${PENDING_RELEASES}`);
  }
  return out;
}

export function checkPrice({ slug, manifest }, ctx) {
  const out = [];
  const fail = (code, detail) => out.push([code, detail]);
  const { price_cents: price, external_cost_cents: cost, cost_class: costClass } = manifest;
  if (!Number.isInteger(price) || price < MIN_PRICE_CENTS) fail("BELOW_FLOOR", `price_cents is ${price}; the standing approval starts at ${MIN_PRICE_CENTS} (EUR 0.02)`);
  if (manifest.is_free_tier) fail("FREE_TOOL", "a free tool is outside the standing approval, which is for tools that cost at least EUR 0.02");
  const payer = PAID.has(costClass) ? costClass : billedBy(slug, ctx);
  if (payer && !(cost > 0)) fail("COST_UNKNOWN", `${payer} needs external_cost_cents, what one call costs us at most`);
  if (cost > 0 && !(price > cost)) fail("NOT_ABOVE_COST", `price_cents ${price} is not above what a call costs us (${cost})`);
  return out;
}

const dedupe = rows => [...new Map(rows.map(r => [r.join("\n"), r])).values()];

/** Every finding for one tool, as { condition, code, detail }. */
export function checkTool(tool, ctx) {
  const checks = { TERMS: checkTerms, TESTS: checkTests, WEBSITE: checkWebsite, TEXT: checkText, PRICE: checkPrice };
  return CONDITIONS.flatMap(condition => checks[condition](tool, ctx).map(([code, detail]) => ({ condition, code, detail })));
}

/** The pending-release list itself: known slugs, known packages. */
export function checkPendingList(ctx, slugs) {
  const packages = new Set(readdirSync(resolve(ctx.root, "packages")));
  const out = [];
  for (const [slug, needs] of ctx.pending) {
    if (!slugs.has(slug)) out.push(`${PENDING_RELEASES}: "${slug}" has no manifest`);
    if (!Array.isArray(needs) || !needs.length) out.push(`${PENDING_RELEASES}: "${slug}" lists no package under needs`);
    else for (const pkg of needs) if (!packages.has(pkg)) out.push(`${PENDING_RELEASES}: "${slug}" needs unknown package "${pkg}"`);
  }
  return out;
}
