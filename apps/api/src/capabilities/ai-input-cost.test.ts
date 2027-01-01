/**
 * Sends every AI tool the longest input it accepts, in every field at once, and
 * adds up what that request would cost us. It must stay under 70% of the price in
 * the manifest. The inputs a tool reads are taken from its source and its schema,
 * so a new tool or a new field without a limit fails here. No request leaves the
 * process: the AI client and every fetch are replaced.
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

import { getDirectExecutor } from "./index.js";
import { COST_USD_PER_EUR, estimateTokens, MAX_COST_SHARE } from "./lib/ai-budget.js";
import { INPUT_LIMITS } from "./lib/input-limits.js";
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
  input_schema?: { properties?: Record<string, { type?: string; description?: string; maxLength?: number }> };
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

function dollars(sent: Array<Record<string, any>>): number {
  return sent.reduce((sum, r) => {
    const rates = r.model === MODELS.capability_reasoning.id ? MODEL_PRICES.capability_reasoning : MODEL_PRICES.capability_default;
    return sum + (estimateTokens(textOf(r)) * rates.input + r.max_tokens * rates.output) / 1_000_000;
  }, 0);
}

/** A token for every character, and 1.5 for every character. */
const FILLERS = { symbols: "#", chinese: "漢" };
const LONGEST = 130_000;

function shapes(type: string | undefined, fill: (n: number) => string): Array<(n: number) => unknown> {
  if (type === "array") return [(n) => [fill(n)]];
  if (type === "object") return [(n) => ({ a: fill(n) })];
  return [fill, (n) => `https://example.com/?q=${fill(Math.max(1, n - 23))}`];
}

function sameInput(slug: string, a: string, b: string): boolean {
  return a === b || Object.keys(INPUT_LIMITS[slug] ?? {}).some((k) => { const names = k.split("|"); return names.includes(a) && names.includes(b); });
}

/** The longest value of each field that still reaches the AI, and the cost with all of them sent together. */
async function worstCase(slug: string, filler: string) {
  const m = manifest(slug);
  const base = m.test_fixtures?.known_answer?.input ?? m.test_fixtures?.health_check_input ?? {};
  const schema = m.input_schema?.properties ?? {};
  const read = [...source(slug).matchAll(/\binput\.([a-z][a-z0-9_]*)\b/g)].map((x) => x[1]);
  const fields = new Set([...Object.keys(schema), ...read, ...Object.keys(INPUT_LIMITS[slug] ?? {}).flatMap((k) => k.split("|"))]);
  const notes: string[] = [];
  const longest: Record<string, unknown> = { ...base };
  let cost = dollars((await attempt(slug, base)).sent);
  for (const field of fields) {
    if (field === "*") continue;
    let best: { value: unknown; cost: number; n: number } | null = null;
    for (const shape of shapes(schema[field]?.type, (n) => filler.repeat(n))) {
      // Without the example's value for the same input under another name.
      const rest = Object.fromEntries(Object.entries(base).filter(([k]) => !sameInput(slug, k, field)));
      const costAt = async (n: number) => dollars((await attempt(slug, { ...rest, [field]: shape(n) })).sent);
      let high = LONGEST, low = high, c = await costAt(low);
      while (!c && low > 50) { high = low; low = Math.floor(low / 2); c = await costAt(low); }
      if (!c) continue;
      while (high - low > 10) {
        const middle = Math.floor((low + high) / 2);
        const next = await costAt(middle);
        if (next) { low = middle; c = next; } else high = middle;
      }
      if (!best || c > best.cost) best = { value: shape(low), cost: c, n: low };
    }
    if (!best) continue;
    if (best.cost > cost) notes.push(`${field} ${best.n}`);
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
      if (process.env.PRINT_AI_COST) process.stderr.write(`COST ${Math.round(worst.share * 100)} ${slug} ${name} $${worst.cost.toFixed(4)} ${worst.notes}\n`);
      expect.soft(worst.share, `${slug}, ${name}: $${worst.cost.toFixed(4)} (${worst.notes})`).toBeLessThan(HIGH_BUT_COVERED.has(slug) ? 1 : MAX_COST_SHARE);
    }
  }, 60_000);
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

  it("does not count a second name for an input the tool does not read", async () => {
    expect((await attempt("email-draft", { context: "Thank Ada", task: "x".repeat(9_000) })).sent).toHaveLength(1);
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
  const limits = [...Object.entries(INPUT_LIMITS), ["pii-redact", { text: PII_REDACT_MAX_CHARS }], ["risk-narrative-generate", { check_results: RISK_NARRATIVE_MAX_INPUT_CHARS }]] as const;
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
