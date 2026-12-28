import { Ajv } from "ajv";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exampleFailure } from "./x402-discovery-metadata.js";

afterEach(() => vi.restoreAllMocks());

describe("x402 discovery validator cache", () => {
  it("compiles a schema once however many fresh copies of it arrive", () => {
    const compile = vi.spyOn(Ajv.prototype, "compile");
    const schema = { type: "object", required: ["iban"], properties: { iban: { type: "string" } } };
    for (let i = 0; i < 100; i++) {
      expect(exampleFailure(structuredClone(schema), { iban: "SE35" })).toBeUndefined();
      expect(exampleFailure(structuredClone(schema), {})).toContain("iban");
    }
    expect(compile).toHaveBeenCalledTimes(1);
  });

  it("judges each schema by its own rules, also when two share an $id", () => {
    const needs = (field: string) => ({ $id: "shared", type: "object", required: [field] });
    for (let i = 0; i < 2; i++) {
      expect(exampleFailure(needs("vat"), { vat: 1 })).toBeUndefined();
      expect(exampleFailure(needs("domain"), { vat: 1 })).toContain("domain");
    }
  });

  it("compiles a broken schema once and keeps refusing it, without blocking its $id", () => {
    const compile = vi.spyOn(Ajv.prototype, "compile");
    const broken = { $id: "repaired-later", type: "object", properties: { a: { $ref: "#/definitions/missing" } } };
    const first = exampleFailure(structuredClone(broken), {});
    expect(first).toContain("schema validation unavailable");
    for (let i = 0; i < 100; i++) expect(exampleFailure(structuredClone(broken), {})).toBe(first);
    expect(compile).toHaveBeenCalledTimes(1);
    expect(exampleFailure({ $id: "repaired-later", type: "object" }, {})).toBeUndefined();
  });

  it("keeps judging other schemas after one that claims Ajv's own meta-schema $id", () => {
    expect(exampleFailure({ $id: "http://json-schema.org/draft-07/schema", type: "object" }, {})).toContain("schema validation unavailable");
    expect(exampleFailure({ type: "object", title: "after the claim" }, {})).toBeUndefined();
  });

  it("starts a new Ajv instance when the cache is full", () => {
    const compile = vi.spyOn(Ajv.prototype, "compile");
    for (let i = 0; i <= 2048; i++) exampleFailure({ type: "object", title: `full ${i}` }, {});
    expect(new Set(compile.mock.contexts).size).toBe(2);
  });
});
