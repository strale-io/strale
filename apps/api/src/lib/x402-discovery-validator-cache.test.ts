import { Ajv } from "ajv";
import { describe, expect, it, vi } from "vitest";
import { exampleFailure } from "./x402-discovery-metadata.js";

describe("x402 discovery validator cache", () => {
  it("compiles a schema once however many fresh copies of it arrive", () => {
    const compile = vi.spyOn(Ajv.prototype, "compile");
    const schema = { type: "object", required: ["iban"], properties: { iban: { type: "string" } } };
    for (let i = 0; i < 100; i++) {
      expect(exampleFailure(structuredClone(schema), { iban: "SE35" })).toBeUndefined();
      expect(exampleFailure(structuredClone(schema), {})).toContain("iban");
    }
    expect(compile).toHaveBeenCalledTimes(1);
    compile.mockRestore();
  });
});
