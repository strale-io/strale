// The commands people copy from a tool page, read by a real shell.
// Run: node --test --experimental-strip-types test/snippets.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { API_BASE } from "../src/lib/site-data.ts";
import { solutionSnippets, toolSnippets, type Snippet } from "../src/lib/snippets.ts";
import type { X402Item } from "../src/lib/types.ts";

/** Runs the command in sh with a stand-in for curl, and gives the arguments curl would get. */
function curlArgs(snippets: Snippet[], label: string): string[] {
  const { code } = snippets.find((s) => s.label === label)!;
  const out = execFileSync("sh", ["-c", `curl() { printf '%s\\0' "$@"; }\n${code}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return out.split("\0").slice(0, -1);
}
const sentBody = (args: string[]) => JSON.parse(args[args.indexOf("-d") + 1]);

const inputs = { name: "O'Brien & Sons' \"Ltd\"", note: "it's $HOME `id` \\ 'quoted'\nsecond line", nested: { list: ["l'été"] } };
const x402 = (method: string) => ({ method, endpoint: `${API_BASE}/x402/example` }) as X402Item;

test("an apostrophe in an input reaches curl unchanged, on every kind of command", () => {
  const tool = toolSnippets({ slug: "example", inputs, priceCents: 5, free: false, x402: x402("POST") });
  assert.deepEqual(sentBody(curlArgs(tool, "API")), { capability_slug: "example", inputs, max_price_cents: 5 });
  assert.deepEqual(sentBody(curlArgs(tool, "x402")), inputs);
  const check = solutionSnippets({ slug: "example", inputs, priceCents: 150, x402: null });
  assert.deepEqual(sentBody(curlArgs(check, "API")), { inputs, max_price_cents: 150 });

  const flat = { name: inputs.name, note: inputs.note };
  const [flag, url, ...rest] = curlArgs(toolSnippets({ slug: "example", inputs: flat, priceCents: 5, free: false, x402: x402("GET") }), "x402");
  assert.deepEqual([flag, rest], ["-i", []]);
  assert.deepEqual(Object.fromEntries(new URL(url).searchParams), flat);
});

test("no page puts an example input between single quotes by itself", () => {
  const pages = resolve(import.meta.dirname, "../src/pages");
  for (const file of readdirSync(pages, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".astro"))) {
    for (const line of readFileSync(resolve(pages, file), "utf8").split("\n")) assert.doesNotMatch(line, /-d '[^`]*\$\{(json|JSON\.stringify)\(/, file);
  }
});
