/** openapi-validate reads YAML with a real parser, not line by line. */
import { describe, expect, it } from "vitest";
import "./openapi-validate.js";
import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError, isRefusalMessage } from "../lib/capability-refusal.js";

const run = async (spec: unknown) => (await getDirectExecutor("openapi-validate")!({ spec } as never)).output as Record<string, any>;

const YAML = `openapi: 3.0.3
info:
  title: Pets
  version: 1.0.0
servers:
  - url: https://example.com
paths:
  /pets:
    get:
      operationId: list
      summary: List pets
      responses:
        "200": { description: ok }
    trace:
      operationId: t
      summary: Trace
      responses:
        "200": { description: ok }
components:
  schemas:
    Pet: { type: object }
`;

async function refused(spec: unknown, why = /^'spec' must be /) {
  const error = await run(spec).then(() => undefined, (e: unknown) => e as Error);
  expect(error).toBeInstanceOf(CapabilityRefusalError);
  expect(error!.message).toMatch(why);
  expect(isRefusalMessage(error!.message)).toBe(true);
}

describe("openapi-validate reads YAML", () => {
  for (const [name, text] of [["LF", YAML], ["CRLF", YAML.replace(/\n/g, "\r\n")], ["CR", YAML.replace(/\n/g, "\r")], ["---", `---\n${YAML}`]]) {
    it(`reports an ordinary spec as valid (${name})`, async () => {
      expect(await run(text)).toMatchObject({ valid: true, errors: [], version_detected: "3.0.3", endpoint_count: 2, schema_count: 1 });
    });
  }

  it("an evenly indented spec, with blank lines and a BOM before it", async () => {
    const indented = YAML.replace(/^/gm, "    ");
    for (const text of [indented, `\uFEFF\n  \n${indented}\n\n`, `\uFEFF${indented}`]) {
      expect(await run(text)).toMatchObject({ valid: true, endpoint_count: 2 });
    }
  });

  it("swagger: 2.0, which YAML reads as a number", async () => {
    const out = await run("swagger: 2.0\ninfo:\n  title: T\n  version: 1.0\npaths: {}\ndefinitions:\n  A: {}\n");
    expect(out).toMatchObject({ valid: true, version_detected: "2.0", schema_count: 1 });
  });

  it("a number as the version in JSON", async () => {
    const out = await run('{"openapi":3.1,"info":{"title":"T","version":"1"},"paths":{}}');
    expect(out).toMatchObject({ valid: true, version_detected: "3.1" });
  });

  it("a version that is neither text nor number counts as missing", async () => {
    const out = await run({ openapi: { a: 1 }, info: { title: "T", version: "1" } });
    expect(out.version_detected).toBe("unknown");
    expect(out.errors.map((e: { path: string }) => e.path)).toEqual(["/"]);
  });

  it("null path items and null operations", async () => {
    const out = await run("openapi: 3.0.0\ninfo: {title: T, version: '1'}\npaths:\n  /a:\n  /b:\n    get:\n");
    expect(out).toMatchObject({ valid: true, endpoint_count: 1 });
    expect(out.warnings).toContainEqual({ path: "/b.get", message: "Missing 'responses' object" });
  });

  it("3.1 needs no paths when it has webhooks or components; 3.0 still does", async () => {
    const info = "info: {title: T, version: '1'}\n";
    for (const part of ["webhooks: {a: {}}", "components: {schemas: {}}"]) {
      expect((await run(`openapi: 3.1.0\n${info}${part}\n`)).valid).toBe(true);
    }
    expect((await run(`openapi: 3.1.0\n${info}`)).valid).toBe(false);
    expect((await run(`openapi: 3.0.0\n${info}components: {}\n`)).valid).toBe(false);
  });

  it("refuses what is not an object, and broken YAML", async () => {
    for (const spec of ["5", "[1]", "null", '"openapi"', "just some text", "- a\n- b\n"]) await refused(spec);
    await refused("openapi: 3.0.0\ninfo: [unclosed\n");
    await refused("openapi: 3.0.0\nopenapi: 3.1.0\n");
    await refused("openapi: 3.0.0\n---\nopenapi: 3.0.0\n", /single/);
    await refused("openapi: 3.0.0\nx: !!binary aGk=\n");
  });

  it("refuses hostile documents quickly", async () => {
    const aliases = `a: &a 1\nb: [${"*a,".repeat(20_000)}]\n`;
    const bombs = [
      aliases,
      `${"[".repeat(100_000)}`,
      `x: "a${" ".repeat(1_000_000)}b"\n`,
      `x: a\n${" ".repeat(10)}${"b\n".repeat(400_000)}`,
      "k: [" + "a,".repeat(600_000) + "a]\n",
      `openapi: 3.0.0\np: &p {${Array.from({ length: 5_000 }, (_, i) => `k${i}: 1`).join(",")}}\npaths:\n${Array.from({ length: 4_000 }, (_, i) => `  /${i}: *p`).join("\n")}\n`,
    ];
    for (const spec of bombs) {
      const started = performance.now();
      await run(spec).catch((e) => expect(e).toBeInstanceOf(CapabilityRefusalError));
      expect(performance.now() - started).toBeLessThan(3_000);
    }
  }, 60_000);

  it("refuses a spec over 1 MB", async () => {
    await refused(`openapi: 3.0.0\n# ${"a".repeat(1024 * 1024)}\n`, /1 MB or less/);
  });
});
