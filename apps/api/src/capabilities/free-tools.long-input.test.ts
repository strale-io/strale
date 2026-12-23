/**
 * The free tools that only compute must answer an over-long value quickly,
 * and must still give the same answers for ordinary ones.
 */
import { describe, expect, it, vi } from "vitest";
import { longValues, withinBudget } from "../test-support/long-values.js";

// No test here may reach a resolver.
vi.mock("./lib/bounded-dns.js", () => ({
  queryName: async () => { throw new Error("no lookup expected"); },
}));

import "./bitcoin-address-validate.js";
import "./dns-lookup.js";
import "./dogecoin-address-validate.js";
import "./eth-address-validate.js";
import "./iban-validate.js";
import "./json-repair.js";
import "./solana-address-validate.js";
import "./tron-address-validate.js";
import "./xrp-address-validate.js";
import { getExecutor } from "./index.js";

const run = async (slug: string, input: Record<string, unknown>) =>
  (await getExecutor(slug)!(input)).output as Record<string, unknown>;

describe("free tools answer long values within the time budget", () => {
  it.each([
    ["dns-lookup", "domain", ""],
    ["json-repair", "json", "```"],
    ["iban-validate", "iban", ""],
    ["bitcoin-address-validate", "address", ""],
    ["xrp-address-validate", "address", ""],
    ["xrp-address-validate", "address", "X"],
    ["eth-address-validate", "address", "0x"],
    ["solana-address-validate", "address", ""],
    ["tron-address-validate", "address", "T"],
    ["dogecoin-address-validate", "address", "D"],
  ])("%s (%s starting %j)", async (slug, field, prefix) => {
    const inTime = await withinBudget(1_000, async (attempt) => {
      for (const value of longValues(60_000, attempt, prefix)) {
        // The tail is dropped as well, so that a value of one valid character is covered.
        for (const v of [value, value.slice(0, -1)]) {
          const answer = await run(slug, { [field]: v }).then(() => "answered", (err: unknown) => err);
          if (answer === "answered") continue;
          // A refusal is fine, as long as it is a message of ordinary length that does not repeat the value.
          expect(answer).toBeInstanceOf(Error);
          expect((answer as Error).message.length).toBeLessThan(1_000);
        }
      }
    });
    expect(inTime).toBe(true);
  }, 300_000);
});

describe("ordinary values are answered as before", () => {
  it.each([
    ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", { valid: true, address_type: "p2pkh", network: "mainnet" }],
    ["bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", { valid: true, address_type: "p2wpkh", network: "mainnet" }],
    ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb", { valid: false, format_valid: true, checksum_valid: false }],
    // An extended public key is Base58Check but not an address (BIP32 test vector 1).
    ["xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8",
      { valid: false, format_valid: true, checksum_valid: true, address_type: null }],
    // Over the limit: the same answer as any other undecodable value.
    ["1".repeat(500), { valid: false, format_valid: true, checksum_valid: false, address_type: null }],
  ])("bitcoin %s", async (address, want) => expect(await run("bitcoin-address-validate", { address })).toMatchObject(want));

  it.each([
    ["rPdvC6ccq8hCdPKSPJkPmyZ4Mi1oG2FFkT", { valid: true, address_format: "classic" }],
    ["X7AcgcsBL6XDcUb289X4mJ8djcdyKaB5hJDWMArnXr61cqZ", { valid: true, address_format: "x-address", network: "mainnet" }],
    ["r".repeat(500), { valid: false, address_format: null }],
  ])("xrp %s", async (address, want) => expect(await run("xrp-address-validate", { address })).toMatchObject(want));

  it.each([
    ["```json\n\n  {\"a\": 1,}\n ```"],
    ["Here you go:\n```\n{\"a\": 1}\n```\nBye"],
    ["```{\"a\":1}```"],
  ])("json-repair reads the block in %j", async (json) => {
    const out = await run("json-repair", { json });
    expect(out.parsed).toEqual({ a: 1 });
    expect(out.fixes_applied).toContain("Extracted JSON from markdown code block");
  });

  it("dns-lookup refuses an over-long name as not a hostname, before any lookup", async () => {
    await expect(run("dns-lookup", { domain: `${"a".repeat(300)}.com` })).rejects.toThrow("'domain' must be a hostname");
  });
});
