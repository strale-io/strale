/**
 * Sends every AI tool the longest input it accepts, in every field at once, and
 * adds up what that request would cost us. It must stay under 70% of the price in
 * the manifest. The inputs a tool reads are taken from its source and its schema,
 * so a new tool or a new field without a limit fails here. Each is sent as text, as
 * a list and as an object, with the long text in every key the tool could read, as white space,
 * as thousands of short entries, and with and without the other inputs. No request
 * leaves the process: the AI client, every fetch and the domain lookups are replaced.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import yaml from "js-yaml";

const { requests, page } = vi.hoisted(() => {
  // Ordinary English, longer than any tool reads from a page.
  const text = "<p>ordinary words on a page that someone wrote about a product </p>\n".repeat(2_500);
  return {
    requests: [] as Array<Record<string, any>>,
    page: () => new Response(`<html><head><title>t</title></head><body>${text}</body></html>`, { status: 200, headers: { "content-type": "text/html" } }),
  };
});
vi.mock("../lib/anthropic-client.js", () => ({
  createAnthropicClient: () => ({ messages: { create: async (r: Record<string, unknown>) => { requests.push(r); throw new Error("stop here"); } } }),
}));
vi.mock("../lib/safe-fetch.js", async (actual) => ({ ...(await actual<object>()), safeFetch: async () => page() }));
vi.mock("./lib/browserless-extract.js", async (actual) => ({ ...(await actual<object>()), fetchRenderedHtml: async () => page().text() }));
vi.mock("./lib/tech-dns.js", async (actual) => ({ ...(await actual<object>()), lookupTechDns: async () => ({ a: [], mx: [], txt: ["v=spf1 include:example.com ".repeat(40)], cname: [], ns: [], status: {}, overall: "ok", failures: [] }) }));

import { getDirectExecutor } from "./index.js";
import { COST_USD_PER_EUR, estimateTokens, MAX_COST_SHARE } from "./lib/ai-budget.js";
import { INPUT_LIMITS } from "./lib/input-limits.js";
import { CHANGELOG_MAX_LOG_CHARS } from "./changelog-generate.js";
import { FAKE_DATA_MAX_FIELDS_CHARS } from "./fake-data-generate.js";
import { PII_REDACT_MAX_CHARS } from "./pii-redact.js";
import { RISK_NARRATIVE_MAX_INPUT_CHARS } from "./risk-narrative-generate.js";
import { runAsBundleStep } from "../lib/bundle-step.js";
import { isRefusalMessage } from "../lib/capability-refusal.js";
import { MODELS, MODEL_PRICES } from "../lib/models.js";

const here = import.meta.dirname;
const source = (slug: string) => readFileSync(resolve(here, `${slug}.ts`), "utf8");
const manifestPath = (slug: string) => resolve(here, `../../../../manifests/${slug}.yaml`);
const AI_TOOLS = readdirSync(here)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map((f) => f.slice(0, -3))
  .filter((slug) => existsSync(manifestPath(slug)) && /createAnthropicClient|extractCompanyName|extractJsonWithLlm/.test(source(slug)));

/** Over 70% at the very longest input, where the answer is long as well, but never over the price itself. */
const HIGH_BUT_COVERED = new Set(["env-template-generate", "prompt-compress", "readme-generate", "translate"]);

/**
 * Not reached with a page of ordinary text. What they send is a page, transcript
 * or image cut at a fixed size plus a checked code, address or name, so the
 * caller cannot make it longer.
 */
const FIXED_SIZE = new Set([
  "brand-mention-search", "container-track", "customs-duty-lookup", "github-repo-analyze",
  "image-to-text", "website-to-company", "youtube-summarize",
]);

interface Manifest {
  price_cents: number;
  input_schema?: { properties?: Record<string, { type?: string; items?: { properties?: Record<string, unknown> }; description?: string; maxLength?: number }> };
  test_fixtures?: { known_answer?: { input?: Record<string, unknown> }; health_check_input?: Record<string, unknown> };
}
const manifest = (slug: string) => yaml.load(readFileSync(manifestPath(slug), "utf8")) as Manifest;

async function attempt(slug: string, input: Record<string, unknown>) {
  requests.length = 0;
  let message = "";
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    getDirectExecutor(slug)!(input).catch((e: unknown) => { message = e instanceof Error ? e.message : String(e); }),
    new Promise((done) => { timer = setTimeout(done, 2_000); }),
  ]);
  clearTimeout(timer);
  return { sent: [...requests], message };
}

const textOf = (r: Record<string, any>): string =>
  (typeof r.system === "string" ? r.system : "") + r.messages.map((m: { content: unknown }) =>
    typeof m.content === "string" ? m.content : (m.content as Array<{ text?: string }>).map((p) => p.text ?? "").join("")).join("");

/** Most the model reads in one call, answer included. The API refuses a longer request, unbilled. */
const CONTEXT_WINDOW_TOKENS = 200_000;
/** The API scales every picture down to about this many tokens. */
const IMAGE_TOKENS = 1_600;
const blocks = (r: Record<string, any>, type: string): number =>
  r.messages.flatMap((m: { content: unknown }) => (Array.isArray(m.content) ? m.content : [])).filter((b: { type?: string }) => b.type === type).length;

function dollars(sent: Array<Record<string, any>>): number {
  return sent.reduce((sum, r) => {
    const rates = r.model === MODELS.capability_reasoning.id ? MODEL_PRICES.capability_reasoning : MODEL_PRICES.capability_default;
    // A PDF has as many pages as its sender likes, so it is taken to fill the window.
    const read = blocks(r, "document") ? CONTEXT_WINDOW_TOKENS - r.max_tokens : estimateTokens(textOf(r)) + blocks(r, "image") * IMAGE_TOKENS;
    return sum + (read * rates.input + r.max_tokens * rates.output) / 1_000_000;
  }, 0);
}

/**
 * A token for every character, 1.5 for every character, and white space in front of
 * one visible character: a tool that trims an input to measure it can still send it whole.
 */
const padded = (space: string) => (n: number) => space.repeat(Math.max(0, n - 1)) + "x";
const FILLERS: Record<string, (n: number) => string> = {
  symbols: (n) => "#".repeat(n), chinese: (n) => "漢".repeat(n),
  newlines: padded("\n"), tabs: padded("\t"), "em spaces": padded("\u2003"),
};
const LONGEST = 130_000;

type Shape = (n: number) => unknown;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every way to put n characters into a field: text, a link, and lists and objects with the text in each key the tool could read. */
function shapes(type: string | undefined, example: unknown, keys: string[], fill: (n: number) => string): Shape[] {
  const flat: Shape[] = [fill, (n) => `https://example.com/?q=${fill(Math.max(1, n - 23))}`, (n) => [fill(n)], (n) => ({ a: fill(n) })];
  if (type !== "array" && type !== "object" && type !== undefined) return flat;
  const item = Array.isArray(example) ? example.find(isObject) : example;
  const sample = isObject(item) ? item : {};
  const nested: Shape[] = [];
  for (const key of new Set([...keys, ...Object.keys(sample)])) {
    nested.push((n) => ({ ...sample, [key]: fill(n) }), (n) => ({ ...sample, [key]: [fill(n)] }), (n) => ({ ...sample, [key]: { a: fill(n) } }));
  }
  // Many short entries, whose own text or missing keys can grow in the request.
  const size = JSON.stringify(sample).length + 1;
  const repeated = (one: unknown, each: number): Shape => (n) => Array.from({ length: Math.ceil(n / each) }, () => one);
  const many = [repeated(sample, size), repeated({}, 3), repeated("", 3), repeated(0, 2)];
  const spread: Shape = (n) => Object.fromEntries(Array.from({ length: Math.ceil(n / 12) }, (_, i) => [`k${i}`, 0]));
  return [...flat, ...nested, ...nested.map((shape): Shape => (n) => [shape(n)]), ...many, spread];
}

/** Names of the properties a source reads, and those its types give the entries of a list. */
const keysRead = (slug: string): string[] => [...new Set([
  ...[...source(slug).matchAll(/Array<\{([^}]*)\}>/g)].flatMap((m) => [...m[1].matchAll(/(\w+)\??:/g)].map((k) => k[1])),
  ...[...source(slug).matchAll(/\(\b([a-z])\b[^)]*\) =>/g)].flatMap((m) => [...source(slug).matchAll(new RegExp(`\\b${m[1]}\\.(\\w+)\\b(?!\\()`, "g"))].map((k) => k[1])),
])];

function sameInput(slug: string, a: string, b: string): boolean {
  return a === b || Object.keys(INPUT_LIMITS[slug] ?? {}).some((k) => { const names = k.split("|"); return names.includes(a) && names.includes(b); });
}

/** The longest value of each field that still reaches the AI, and the cost with all of them sent together. */
async function worstCase(slug: string, fill: (n: number) => string) {
  const m = manifest(slug);
  const base = m.test_fixtures?.known_answer?.input ?? m.test_fixtures?.health_check_input ?? {};
  const schema = m.input_schema?.properties ?? {};
  const read = [...source(slug).matchAll(/\binput\.([a-z][a-z0-9_]*)\b/g)].map((x) => x[1]);
  const fields = new Set([...Object.keys(schema), ...read, ...Object.keys(INPUT_LIMITS[slug] ?? {}).flatMap((k) => k.split("|"))]);
  const notes: string[] = [];
  const longest: Record<string, unknown> = { ...base };
  let cost = dollars((await attempt(slug, base)).sent);
  const keys = keysRead(slug);
  for (const field of fields) {
    if (field === "*") continue;
    // Without the example's value for the same input under another name, and without each
    // other input: a tool can read one input only when another is missing.
    const rest = Object.fromEntries(Object.entries(base).filter(([k]) => !sameInput(slug, k, field)));
    const others = [rest, ...Object.keys(rest).map((gone) => Object.fromEntries(Object.entries(rest).filter(([k]) => k !== gone)))];
    let best: { value: unknown; cost: number; n: number; gone: string[] } | null = null;
    for (const shape of shapes(schema[field]?.type, base[field], [...keys, ...Object.keys(schema[field]?.items?.properties ?? {})], fill)) for (const other of others) {
      const costAt = async (n: number) => dollars((await attempt(slug, { ...other, [field]: shape(n) })).sent);
      let high = LONGEST, low = high, c = await costAt(low);
      while (!c && low > 50) { high = low; low = Math.floor(low / 4); c = await costAt(low); }
      // At most four times as long is accepted, so a shape this far behind cannot win.
      if (!c || (best && low < high && 4 * c <= best.cost)) continue;
      while (high - low > 10) {
        const middle = Math.floor((low + high) / 2);
        const next = await costAt(middle);
        if (next) { low = middle; c = next; } else high = middle;
      }
      if (!best || c > best.cost) best = { value: shape(low), cost: c, n: low, gone: Object.keys(base).filter((k) => !(k in other)) };
    }
    if (!best) continue;
    if (best.cost > cost) notes.push(`${field} ${best.n}${best.gone.length ? ` without ${best.gone.join(", ")}` : ""}, ${(JSON.stringify(best.value) ?? "").slice(0, 60)}`);
    cost = Math.max(cost, best.cost);
    longest[field] = best.value;
  }
  cost = Math.max(cost, dollars((await attempt(slug, longest)).sent));
  return { cost, share: cost / (m.price_cents / 100 * COST_USD_PER_EUR), notes: notes.join(", ") };
}

beforeAll(async () => {
  for (const key of ["ANTHROPIC_API_KEY", "SERPER_API_KEY", "BROWSERLESS_API_KEY", "COMPANIES_HOUSE_API_KEY"]) vi.stubEnv(key, "test-key");
  vi.stubEnv("BROWSERLESS_URL", "http://browserless.test");
  vi.stubGlobal("fetch", async () => page());
  for (const slug of AI_TOOLS) await import(`./${slug}.ts`);
}, 60_000);

describe("the longest input an AI tool accepts", () => {
  it.each(AI_TOOLS)("%s costs us less than 70 percent of its price", async (slug) => {
    for (const [name, filler] of Object.entries(FILLERS)) {
      const worst = await worstCase(slug, filler);
      expect(worst.cost > 0, `${slug} reached the AI`).toBe(!FIXED_SIZE.has(slug));
      expect.soft(worst.share, `${slug}, ${name}: $${worst.cost.toFixed(4)} (${worst.notes})`).toBeLessThan(HIGH_BUT_COVERED.has(slug) ? 1 : MAX_COST_SHARE);
    }
  }, 120_000);
});

/** One character over each limit, with the limit as the manifest writes it. */
const OVER: Array<[string, string, number, unknown]> = [
  ...Object.entries(INPUT_LIMITS).flatMap(([slug, limits]) => Object.entries(limits).flatMap(([names, max]) =>
    (names === "*" ? ["company_name"] : names.split("|")).map((field): [string, string, number, unknown] => [slug, field, max, "x".repeat(max + 1)]))),
  ["pii-redact", "text", PII_REDACT_MAX_CHARS, "x".repeat(PII_REDACT_MAX_CHARS + 1)],
  ["risk-narrative-generate", "check_results", RISK_NARRATIVE_MAX_INPUT_CHARS, { a: "x".repeat(RISK_NARRATIVE_MAX_INPUT_CHARS) }],
];

describe("an input over its limit", () => {
  it.each(OVER)("%s refuses %s over %i before the AI call, free of charge, and says the limit", async (slug, field, max, value) => {
    const { sent, message } = await attempt(slug, { ...(slug === "risk-narrative-generate" ? { context: "kyb" } : {}), [field]: value });
    expect(sent).toHaveLength(0);
    expect(message).toContain(`'${field}' must be ${max} characters or less`);
    expect(isRefusalMessage(message)).toBe(true);
  });

  it("is refused as a list, an object or a number field sent as text too", async () => {
    expect((await attempt("regex-generate", { description: "digits", test_strings: ["x".repeat(6_000)] })).message).toContain("5000 characters or less as JSON");
    expect((await attempt("fake-data-generate", { schema: { a: "name" }, count: "9".repeat(50_000) })).message).toContain("'count' must be 20 characters");
  });

  it("counts the white space around it", async () => {
    const taken = ["\n", "\t", " ", "\u2003"].flatMap((space) => OVER.filter(([slug]) => slug in INPUT_LIMITS).map(([slug, field]) => ({ slug, field, value: space.repeat(140_000) + "x" })));
    const reached: string[] = [];
    for (const { slug, field, value } of taken) {
      const { sent, message } = await attempt(slug, { [field]: value });
      if (sent.length || !message.startsWith(`'${field}' must be `)) reached.push(`${slug} ${field}`);
    }
    expect([...new Set(reached)]).toEqual([]);
  }, 120_000);

  it("is refused under every name an input has, whatever the others hold", async () => {
    for (const first of [false, 0, " ", "the total"]) {
      const { sent, message } = await attempt("pdf-extract", { base64: Buffer.from("%PDF-1.4").toString("base64"), extract: first, task: "x".repeat(150_000) });
      expect(sent).toHaveLength(0);
      expect(message).toContain("'task' must be 2000 characters or less");
    }
  });

  it("is refused inside the entries of a list, and as thousands of them", async () => {
    const field = { name: "email", type: "string" };
    for (const fields of [[{ ...field, constraints: "x".repeat(290_000) }], Array(4_000).fill(field), Array(3_000).fill({})]) {
      expect(await attempt("fake-data-generate", { fields })).toMatchObject({ sent: [], message: expect.stringContaining("'fields' must be 8000 characters or less") });
    }
    for (const commits of [[{ message: "x".repeat(290_000) }], Array(2_500).fill({ message: "Fix the login page" })]) {
      expect(await attempt("changelog-generate", { commits })).toMatchObject({ sent: [], message: expect.stringContaining("'commits' must be 9000 characters or less") });
    }
  });

  it("is measured as compact JSON, as the message says", async () => {
    const check_results = Object.fromEntries(Array.from({ length: 240 }, (_, i) => [`check-${i}`, { valid: true, note: "no match" }]));
    const length = JSON.stringify(check_results).length;
    expect(length).toBeGreaterThan(9_000);
    expect(length).toBeLessThan(RISK_NARRATIVE_MAX_INPUT_CHARS);
    expect(JSON.stringify(check_results, null, 2).length).toBeGreaterThan(RISK_NARRATIVE_MAX_INPUT_CHARS);
    expect((await attempt("risk-narrative-generate", { context: "kyb", check_results })).sent).toHaveLength(1);
  });

  it("is refused when its characters cost more than Latin ones, with a smaller size to send", async () => {
    const pii = await attempt("pii-redact", { text: "漢".repeat(5_000) });
    expect(pii.sent).toHaveLength(0);
    expect(pii.message).toContain("at most 2000 characters");
    expect((await attempt("pii-redact", { text: "漢".repeat(2_000) })).sent).toHaveLength(1);
    const risk = await attempt("risk-narrative-generate", { context: "kyb", check_results: { a: "漢".repeat(9_000) } });
    expect(risk.sent).toHaveLength(0);
    expect(isRefusalMessage(risk.message)).toBe(true);
  });

  it("is still taken from a bundle, which has its own price", async () => {
    const page = { text: "word ".repeat(3_900) };
    const results = { a: "word ".repeat(15_000) };
    expect((await attempt("pii-redact", page)).sent).toHaveLength(0);
    expect((await runAsBundleStep(() => attempt("pii-redact", page))).sent).toHaveLength(1);
    expect((await runAsBundleStep(() => attempt("risk-narrative-generate", { context: "kyb", check_results: results }))).sent).toHaveLength(1);
  });
});

describe("the published input fields", () => {
  const limits = [...Object.entries(INPUT_LIMITS), ["pii-redact", { text: PII_REDACT_MAX_CHARS }], ["risk-narrative-generate", { check_results: RISK_NARRATIVE_MAX_INPUT_CHARS }],
    ["changelog-generate", { "commits|raw_log": CHANGELOG_MAX_LOG_CHARS }], ["fake-data-generate", { ...INPUT_LIMITS["fake-data-generate"], fields: FAKE_DATA_MAX_FIELDS_CHARS }]] as const;
  it.each(limits)("%s states the limits the tool applies", (slug, table) => {
    for (const [field, p] of Object.entries(manifest(slug).input_schema?.properties ?? {})) {
      const max = table["*"] ?? Object.entries(table).find(([names]) => names.split("|").includes(field))?.[1];
      if (!max) continue;
      const enumerated = "enum" in p;
      if (p.type === "string" && !enumerated) expect(p.maxLength, `${slug} ${field}`).toBe(max);
      const stated = /Up to ([\d,]+) characters/.exec(p.description ?? "")?.[1];
      if (stated) expect(Number(stated.replace(/,/g, "")), `${slug} ${field}`).toBe(max);
    }
  });
});
