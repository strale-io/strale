// The first call on /signup: what the page says about each answer, the calls it offers to copy, and
// which tools it suggests next.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { firstCallOutcome, KEY_PLACEHOLDER } from "../src/lib/first-call.ts";
import { firstCallWithKeySnippets, hostedMcpConfig } from "../src/lib/snippets.ts";
import { NEXT_TOOL_LINES, nextTools } from "../src/content/next-tools.ts";
import type { Tool } from "../src/lib/site-data.ts";

const S = "s@x";
const done = (over = {}) => ({ result: { status: "completed", price_cents: 0, wallet_balance_cents: 200, output: { valid: true }, ...over } });

test("a good answer states the price and balance the API returned, never assumed ones", () => {
  assert.deepEqual(firstCallOutcome(200, done(), S), { ok: true, message: "It worked. The call was free. Your balance is €2.00.", output: { valid: true } });
  assert.equal(firstCallOutcome(200, done({ price_cents: 5, wallet_balance_cents: 195 }), S).message, "It worked. The call cost €0.05. Your balance is €1.95.");
  assert.equal(firstCallOutcome(200, done({ price_cents: undefined, wallet_balance_cents: undefined }), S).message, "It worked.");
});

test("every other answer is a plain failure that says nothing was charged", () => {
  const cases: [number | null, object | null, RegExp][] = [
    [null, null, /No answer came back/],
    [401, { error_code: "unauthorized" }, /did not accept the key/],
    [402, { error_code: "budget_exceeded", details: { actual_price_cents: 5, free_calls: { monthly_limit: 300, used: 300, remaining: 0 } } }, /free calls for this month are used up/],
    // Without free_calls the tool is no longer free: the allowance has nothing to do with it.
    [402, { error_code: "budget_exceeded", details: { actual_price_cents: 5, max_price_cents: 1 } }, /not available right now/],
    [429, { error_code: "rate_limited" }, /Too many calls/],
    [404, { error_code: "no_matching_capability" }, /not available right now/],
    [503, { error_code: "capability_unavailable" }, /not available right now/],
    [500, null, /did not work this time/],
    [200, null, /did not work this time/],
    [202, { result: { status: "executing" } }, /did not work this time/],
    [200, { result: { status: "failed", output: {} } }, /did not work this time/],
  ];
  for (const [status, body, expected] of cases) {
    const outcome = firstCallOutcome(status, body, S);
    assert.equal(outcome.ok, false, String(status));
    assert.match(outcome.message, expected);
    assert.match(outcome.message, /Nothing was charged/);
  }
});

test("each call to copy carries the key once, in the header or the client, and never in an address", () => {
  const snippets = firstCallWithKeySnippets({ slug: "iban-validate", inputs: { iban: "SE45" }, maxPriceCents: 1, key: KEY_PLACEHOLDER });
  assert.deepEqual(snippets.map((s) => s.label), ["curl", "Python", "JavaScript", "Claude Code", "Cursor"]);
  for (const { label, code } of snippets) {
    assert.equal(code.split(KEY_PLACEHOLDER).length, 2, label);
    for (const url of code.match(/https:[^"\s]+/g) ?? []) assert.ok(!url.includes(KEY_PLACEHOLDER), label);
  }
  // zsh treats a pasted # line as a command.
  for (const { code } of snippets.filter((s) => s.lang === "shell")) assert.doesNotMatch(code, /^\s*#/m);
  JSON.parse(snippets.at(-1)!.code);
});

test("a hosted MCP config has the type Claude Code accepts, and a key only when given one", () => {
  const url = "https://api.strale.io/mcp";
  assert.deepEqual(JSON.parse(hostedMcpConfig("strale", url)), { mcpServers: { strale: { type: "http", url } } });
  assert.deepEqual(JSON.parse(hostedMcpConfig("strale", url, "k")).mcpServers.strale.headers, { Authorization: "Bearer k" });
});

test("inputs reach the tool as they are when the copied shell lines are run", () => {
  const inputs = { text: `it's "$HOME" and \`id\` \\ !` };
  const [curl, , , claude] = firstCallWithKeySnippets({ slug: "translate", inputs, maxPriceCents: 1, key: "k" });
  // Stand-ins for the two programs, so a real shell does the reading.
  const lastArgument = (code: string) => execFileSync("bash", ["-c", `show() { printf %s "\${!#}"; }; curl() { show "$@"; }; claude() { [ "$1" = mcp ] || show "$@"; }; ${code}`], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(lastArgument(curl!.code)).inputs, inputs);
  assert.equal(lastArgument(claude!.code), `Use Strale to run translate with text ${inputs.text}`);
});

test("the next tools are the first one on sale in each line, and a line with none is left out", () => {
  const map = (...slugs: string[]) => new Map(slugs.map((slug) => [slug, { slug } as Tool]));
  const all = map(...NEXT_TOOL_LINES.flat());
  assert.deepEqual(nextTools(all).map((t) => t.slug), NEXT_TOOL_LINES.map((line) => line[0]));
  all.delete("page-speed-test");
  assert.equal(nextTools(all)[0]!.slug, "url-health-check");
  assert.deepEqual(nextTools(map("translate")).map((t) => t.slug), ["translate"]);
  assert.deepEqual(nextTools(map()), []);
});
