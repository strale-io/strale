/**
 * Every viem client says what it does with offchain (CCIP-read, EIP-3668)
 * lookups. Left out, viem fetches the contract's gateway URLs by itself,
 * outside the shared request helper. Use `createEnsGateway().ccipRead`
 * (lib/ens-gateway.ts) where offchain names must resolve, `false` elsewhere.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

/** The text between the brackets of each viem client call in `source`. */
function clientCalls(source: string): string[] {
  if (!/["']viem["']/.test(source)) return [];
  return [...source.matchAll(/\bcreate(?:Public|Wallet|Test)?Client\s*\(/g)].map((call) => {
    const start = call.index + call[0].length;
    let end = start;
    for (let open = 1; open > 0 && end < source.length; end++) open += source[end] === "(" ? 1 : source[end] === ")" ? -1 : 0;
    return source.slice(start, end - 1);
  });
}
const silent = (source: string) => clientCalls(source).filter((call) => !/\bccipRead\s*:/.test(call));

describe("viem clients", () => {
  it("all say what ccipRead is", () => {
    const calls = sources(SRC).map((path) => ({ path: relative(SRC, path), source: readFileSync(path, "utf8") }));
    expect(calls.flatMap(({ source }) => clientCalls(source)).length).toBeGreaterThanOrEqual(3);
    expect(calls.filter(({ source }) => silent(source).length > 0).map(({ path }) => path)).toEqual([]);
  });

  it("the check sees a client that leaves it out", () => {
    const source = (options: string) => `import { createPublicClient, http } from "viem";\ncreatePublicClient({ transport: http(url)${options} });`;
    expect(silent(source(""))).toHaveLength(1);
    expect(silent(source(", ccipRead: false"))).toHaveLength(0);
  });
});
