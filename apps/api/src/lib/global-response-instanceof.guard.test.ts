/**
 * No `x instanceof Response` or `x instanceof Request` in code that runs in
 * the API server. serve() from @hono/node-server replaces both globals with
 * its own classes, and nothing that fetch() returns is an instance of them, so
 * the check is false in production and true in a test. broken-link-check
 * could not read a single link that way on its first day (2026-12-30). Look at a property
 * instead ("status" in x).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getRequestListener } from "@hono/node-server";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = /\binstanceof\s+(?:globalThis\.|global\.)?(?:Response|Request)\b/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "test-helpers" ? [] : sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}
/** The code of a line, without a line comment or the text of a block comment. */
const code = (line: string) => line.replace(/^\s*(?:\/?\*|\/\/).*$|\s\/\/.*$/, "");

describe("instanceof on the globals that the API server replaces", () => {
  it("is not used", () => {
    const found = sources(SRC).flatMap((path) =>
      readFileSync(path, "utf8").split("\n").flatMap((line, i) => (CHECK.test(code(line)) ? [`${relative(SRC, path)}:${i + 1}`] : [])));
    expect(found).toEqual([]);
  });

  it("the reason still holds: a native Response is no instance of the server's", () => {
    const native = Response, nativeRequest = Request;
    const answer = new native("x");
    try {
      getRequestListener(() => new Response());
      expect(answer instanceof Response).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "Response", { value: native });
      Object.defineProperty(globalThis, "Request", { value: nativeRequest });
    }
  });
});
