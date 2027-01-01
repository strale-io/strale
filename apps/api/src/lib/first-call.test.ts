import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getFreeTierSlugs = vi.fn();
vi.mock("./free-tier.js", () => ({ getFreeTierSlugs }));
const { FIRST_CALL_EXAMPLES, firstCallFor, getFirstCall } = await import("./first-call.js");

const KEY = "sk_live_test";

beforeEach(() => getFreeTierSlugs.mockReset());

describe("the first call in a sign-up answer", () => {
  it("names the best example that is on offer, never one that is not", () => {
    expect(firstCallFor(["dns-lookup", "iban-validate"], KEY)?.body.capability_slug).toBe("iban-validate");
    expect(firstCallFor(["dns-lookup"], KEY)?.body.capability_slug).toBe("dns-lookup");
    expect(firstCallFor(["url-to-markdown"], KEY)).toBeNull();
    expect(firstCallFor([], KEY)).toBeNull();
  });

  it("gives the same call as fields and as curl, with the key in the header only", () => {
    const call = firstCallFor(["iban-validate"], KEY)!;
    expect(call.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(call.curl).toContain(`-H "Authorization: Bearer ${KEY}"`);
    expect(call.curl).toContain(`-d '${JSON.stringify(call.body)}'`);
    expect(call.url).not.toContain(KEY);
    expect(JSON.stringify(call.body)).not.toContain(KEY);
  });

  it("leaves the key header out of the call made before sign-up", () => {
    const call = firstCallFor(["iban-validate"])!;
    expect(call.headers).toEqual({ "Content-Type": "application/json" });
    expect(call.curl).not.toContain("Authorization");
  });

  it("uses free tools only, with every required input, at a cap below their price", () => {
    for (const example of FIRST_CALL_EXAMPLES) {
      const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, "../../../../manifests", `${example.slug}.yaml`), "utf8")) as {
        is_free_tier: boolean; price_cents: number; input_schema: { required: string[] };
      };
      expect(manifest.is_free_tier, example.slug).toBe(true);
      expect(Object.keys(example.inputs)).toEqual(manifest.input_schema.required);
      expect(manifest.price_cents).toBeGreaterThan(firstCallFor([example.slug])!.body.max_price_cents);
      // The curl line wraps the body in single quotes.
      expect(JSON.stringify(example.inputs)).not.toContain("'");
    }
  });

  it("never throws: the answer that carries it is the only place the key is shown", async () => {
    getFreeTierSlugs.mockRejectedValue(new Error("connection lost"));
    await expect(getFirstCall({} as never, KEY)).resolves.toBeNull();
    getFreeTierSlugs.mockResolvedValue(["iban-validate"]);
    expect((await getFirstCall({} as never, KEY))?.body.capability_slug).toBe("iban-validate");
  });
});
