/**
 * Every example written by hand is what the real tool answers: each tool runs
 * here with the invented call in test-helpers/example-calls.ts, and its answer
 * is compared with `output_schema.example` in the manifest at every depth.
 * A type check alone let through an ASN with "AS" in front and a made-up field
 * inside `tone`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXAMPLE_CALLS, type ExampleCall } from "../test-helpers/example-calls.js";
import { getExecutor } from "../capabilities/index.js";

let call: ExampleCall;
let unanswered: string[];

/** The invented web: the longest address that fits answers; a robots.txt is not there; anything else is noted, since a tool can carry on without a source. */
async function web(target: string | URL | Request): Promise<Response> {
  const url = target instanceof Request ? target.url : String(target);
  const key = Object.keys(call.web ?? {}).filter((k) => url.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  const body = key === undefined ? undefined : call.web![key];
  if (body === undefined && !url.endsWith("/robots.txt")) unanswered.push(url);
  const res = body === undefined ? new Response("", { status: 404 })
    : typeof body === "string" ? new Response(body, { headers: { "content-type": "text/html" } }) : Response.json(body);
  return Object.defineProperty(res, "url", { value: url });
}
const mailHosts = async () => (call.mx ?? []).map((exchange, priority) => ({ exchange, priority }));

vi.mock("./safe-fetch.js", async (original) => ({ ...(await original<object>()), safeFetch: (url: string | URL) => web(url) }));
vi.mock("node:dns/promises", async (original) => {
  const real = await original<{ default: object }>();
  return { ...real, resolveMx: mailHosts, default: { ...real.default, resolveMx: mailHosts } };
});
vi.mock("./anthropic-client.js", () => ({
  createAnthropicClient: () => ({
    messages: { create: async () => ({ content: [{ type: "text", text: call.llm }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }) },
  }),
}));
vi.mock("../capabilities/lib/overture-places/client.js", () => ({ queryPlaces: async () => call.places }));
vi.mock("../capabilities/lib/ocr/engine.js", async (original) => ({
  ...(await original<object>()), ocrDocument: async () => call.ocr, imagePageCount: async () => 1, tesseractVersion: async () => "tesseract 5.3.0",
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T09:00:00Z") });
  vi.stubGlobal("fetch", web);
  for (const key of ["GEOAPIFY_API_KEY", "AVIATIONSTACK_API_KEY", "OPENREGISTER_API_KEY", "GEMI_API_KEY", "NTA_HOUJIN_APP_ID", "COMPANIES_HOUSE_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "invented");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface Manifest {
  output_schema: { properties?: Record<string, unknown>; example: Record<string, unknown> };
  output_field_reliability?: Record<string, string>;
}
const manifest = (slug: string) =>
  yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as Manifest;

describe("the example in the manifest is what the tool answers", () => {
  it.each(Object.keys(EXAMPLE_CALLS))("%s", async (slug) => {
    call = EXAMPLE_CALLS[slug];
    unanswered = [];
    for (const tool of [slug, ...(call.uses ?? [])]) await import(`../capabilities/${tool}.ts`);
    // Through JSON, as a caller gets it: a field without a value is not sent.
    const answer = JSON.parse(JSON.stringify((await getExecutor(slug)!(call.input)).output)) as Record<string, unknown>;
    expect(unanswered, "addresses without an invented answer in example-calls.ts").toEqual([]);

    const { output_schema: schema, output_field_reliability: reliability = {} } = manifest(slug);
    const { example } = schema;
    // The answer may have more fields than the example only where the manifest does not list them (older names of the same value).
    const listed = new Set([...Object.keys(example), ...Object.keys(schema.properties ?? {}), ...Object.keys(reliability)]);
    expect(example).toEqual(Object.fromEntries(Object.entries(answer).filter(([field]) => listed.has(field))));
  }, 30_000);
});
