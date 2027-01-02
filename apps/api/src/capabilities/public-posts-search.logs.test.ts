import { inspect } from "node:util";
import pino from "pino";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import "./public-posts-search.js";
import { objectionEntry } from "./lib/author-objections.js";
import { resetPaceForTests } from "./public-posts-search.js";
import { logFailedExecution } from "../lib/failed-execution-log.js";
import { log, logError } from "../lib/log.js";
import { withRetry } from "../lib/retry.js";

/**
 * No log line may hold a post, its author's handle or its link. Every line the
 * logger writes is caught on its way out, at the lowest level, together with
 * the console. Each case also logs what was thrown, as the code that runs a
 * tool does, because an error can carry a piece of the reply with it.
 */
vi.hoisted(() => { process.env.LOG_LEVEL = "trace"; });
vi.mock("../lib/url-validator.js", async (real) => ({ ...await real<typeof import("../lib/url-validator.js")>(), validateUrl: async () => {} }));
vi.mock("../lib/sleep.js", () => ({ sleep: async () => {} }));

/** Invented. Each stands for one thing that may not be logged: the text, the warning, the handle and the link, the name and the biography. */
const PRIVATE = /zqtextzq|zqwarningzq|zqauthorzq|zqnamezq|zqbiozq/;
const toot = (over: Record<string, unknown> = {}, account: Record<string, unknown> = {}) => ({
  id: "1", created_at: "2027-01-01T10:00:00.000Z", visibility: "public", sensitive: false, spoiler_text: "", content: "<p>zqtextzq</p>",
  url: "https://mastodon.social/@zqauthorzq/1", account: { acct: "zqauthorzq", display_name: "zqnamezq", note: "zqbiozq", indexable: true, ...account }, ...over,
});
const good = JSON.stringify([toot()]);

const CONSOLE = ["log", "info", "warn", "error", "debug"] as const;

let lines = "";
let reply: () => Response;
beforeEach(() => {
  lines = "";
  resetPaceForTests();
  const keep = (chunk: unknown) => { lines += typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString(); };
  // The logger writes to its own stream, past process.stdout.
  vi.spyOn((log as unknown as Record<symbol, { write: (line: string) => void }>)[pino.symbols.streamSym], "write").mockImplementation(keep);
  for (const stream of [process.stdout, process.stderr]) vi.spyOn(stream, "write").mockImplementation((chunk) => { keep(chunk); return true; });
  for (const method of CONSOLE) vi.spyOn(console, method).mockImplementation((...args) => keep(args.map(a => (a instanceof Error ? `${a.stack} ${a.cause}` : JSON.stringify(a))).join(" ")));
  vi.stubGlobal("fetch", async () => reply());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("sees what is logged, so that the cases below mean something", () => {
  logError("probe", new Error("zqtextzq"));
  log.trace({ url: "https://mastodon.social/@zqauthorzq/1" }, "probe");
  log.error({ err: new Error("outer", { cause: new Error("zqwarningzq") }) }, "probe");
  for (const method of CONSOLE) console[method](`${method} zqbiozq`);
  for (const word of ["zqtextzq", "zqauthorzq", "zqwarningzq", ...CONSOLE.map(method => `${method} zqbiozq`)]) expect(lines).toContain(word);
});

const KEY = "k".repeat(32);
it.each<[string, () => Response, outcome: string]>([
  ["posts that are returned", () => new Response(good), "answer"],
  ["posts that are all left out", () => new Response(JSON.stringify([toot({ spoiler_text: "zqwarningzq" }), toot({}, { indexable: false }), toot({}, { acct: "zqauthorzq@social.example" })])), "CapabilityRefusalError"],
  ["a reply that breaks off inside a post", () => new Response(good.slice(0, -20)), "UpstreamUnavailableError"],
  ["a reply that is no JSON", () => new Response("zqtextzq https://mastodon.social/@zqauthorzq/1"), "UpstreamUnavailableError"],
  ["one post where a list belongs", () => new Response(JSON.stringify(toot())), "UpstreamUnavailableError"],
  ["a reply that is too large", () => new Response(good, { headers: { "content-length": "999999999" } }), "UpstreamUnavailableError"],
  ...[403, 429, 500, 503].map((status): [string, () => Response, string] => [`HTTP ${status} with a post in it`, () => new Response(good, { status }), status === 403 ? "SourceBlockedError" : "UpstreamUnavailableError"]),
  ["a redirect to a post", () => new Response(null, { status: 302, headers: { location: "https://mastodon.social/@zqauthorzq/1" } }), "UpstreamUnavailableError"],
])("logs no post, handle or link: %s", async (_, answer, outcome) => {
  reply = answer;
  vi.stubEnv("PUBLIC_POSTS_OBJECTION_KEY", KEY);
  vi.stubEnv("PUBLIC_POSTS_OBJECTIONS", objectionEntry("@objector@mastodon.social", KEY));
  const result = await withRetry(() => getExecutor("public-posts-search")!({ topic: "testco" }), { slug: "public-posts-search" }).catch((err: unknown) => err as Error);
  expect(result instanceof Error ? result.name : "answer").toBe(outcome);
  if (result instanceof Error) {
    logError("probe", result);
    log.error({ err: result }, "probe");
    log.error(result);
    log.error(inspect(result));
    logFailedExecution({ rail: "do_wallet", slug: "public-posts-search", reason: result.message, httpStatus: 502, durationMs: 1, charged: false });
    expect(lines).toContain("probe");
  }
  expect(lines).not.toMatch(PRIVATE);
});

it("logs no address of an author who objected, and no entry of the list, when the list cannot be read", async () => {
  const entry = objectionEntry("@zqauthorzq@mastodon.social", KEY);
  for (const value of ["@zqauthorzq@mastodon.social", `${entry},`, entry]) {
    vi.stubEnv("PUBLIC_POSTS_OBJECTION_KEY", value === entry ? "z".repeat(32) : KEY);
    vi.stubEnv("PUBLIC_POSTS_OBJECTIONS", value);
    const err = await getExecutor("public-posts-search")!({ topic: "testco" }).catch((e: unknown) => e);
    log.error({ err }, "probe");
  }
  expect(lines).toContain("public-posts-objections-unreadable");
  expect(lines).not.toMatch(PRIVATE);
  expect(lines).not.toContain(entry);
  expect(lines).not.toContain(KEY);
});
