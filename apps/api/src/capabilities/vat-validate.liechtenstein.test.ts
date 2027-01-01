/** A Liechtenstein number is looked up in the Swiss register by nine digits, never by a part of a longer number. */
import { afterEach, describe, expect, it, vi } from "vitest";
// The shared rate limit needs a database; it has its own tests.
vi.mock("./lib/vat-providers/rate-limit.js", () => ({ withProviderRateLimit: (_name: string, call: () => unknown) => call() }));
import "./vat-validate.js";
import { getExecutor } from "./index.js";

afterEach(() => vi.unstubAllGlobals());

describe("vat-validate and Liechtenstein numbers", () => {
  const ask = vi.fn(async (_url: unknown, _init?: { body?: string }) => new Response("<ValidateVatNumberResult>true</ValidateVatNumberResult>"));
  it.each(["LI123456789012", "LI 1234567890", "LI-123.456.789.012", "LI 123456789 012", "LI1234"])("refuses %s without asking the register about a part of it", async (vat) => {
    vi.stubGlobal("fetch", ask.mockClear());
    await expect(getExecutor("vat-validate")!({ vat_number: vat })).rejects.toThrow(/Could not parse a VAT number/);
    expect(ask).not.toHaveBeenCalled();
  });
  it.each([["LI123456789", "CHE-123.456.789"], ["LI54321", "CHE-000.054.321"]])("still looks up %s as %s", async (vat, asked) => {
    vi.stubGlobal("fetch", ask.mockClear());
    expect((await getExecutor("vat-validate")!({ vat_number: vat })).output).toMatchObject({ valid: true, vat_number: vat });
    expect(ask.mock.calls[0][1]?.body).toContain(asked);
  });
});
