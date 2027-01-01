/**
 * Every viem client says what it does with offchain (CCIP-read, EIP-3668)
 * lookups. State it explicitly so the limits are a choice. Use
 * `createEnsGateway().ccipRead` (lib/ens-gateway.ts) where offchain names must resolve, `false` elsewhere.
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
/** The client calls in `source` with any other value than `false` or the shared gateway client's. */
function unstated(source: string): string[] {
  const shared = /from\s+["'][^"']*\/ens-gateway\.js["']/.test(source);
  const stated = shared ? /\bccipRead\s*:\s*(?:false|gateway\.ccipRead)\s*[,}]/ : /\bccipRead\s*:\s*false\s*[,}]/;
  return clientCalls(source).filter((call) => !stated.test(call));
}

describe("viem clients", () => {
  it("all say what ccipRead is", () => {
    const calls = sources(SRC).map((path) => ({ path: relative(SRC, path), source: readFileSync(path, "utf8") }));
    expect(calls.flatMap(({ source }) => clientCalls(source)).length).toBeGreaterThanOrEqual(3);
    expect(calls.filter(({ source }) => unstated(source).length > 0).map(({ path }) => path)).toEqual([]);
  });

  const client = (options: string, imports = "") =>
    `import { createPublicClient, http } from "viem";\n${imports}createPublicClient({ transport: http(url)${options} });`;
  const shared = 'import { createEnsGateway } from "../lib/ens-gateway.js";\n';

  it.each(["", ", ccipRead: undefined", ", ccipRead: {}", ", ccipRead: { request }", ", ccipRead: gateway.ccipRead"])(
    "the check refuses a client with '%s'",
    (options) => expect(unstated(client(options))).toHaveLength(1),
  );
  it.each([", ccipRead: undefined", ", ccipRead: {}"])("also beside the shared gateway client: '%s'", (options) =>
    expect(unstated(client(options, shared))).toHaveLength(1));

  it("the check accepts false and the shared gateway client", () => {
    expect(unstated(client(", ccipRead: false"))).toHaveLength(0);
    expect(unstated(client(", ccipRead: gateway.ccipRead", shared))).toHaveLength(0);
  });
});
