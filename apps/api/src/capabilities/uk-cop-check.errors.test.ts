/**
 * uk-cop-check: a vendor HTTP 400 is never a billed "no_match" with the
 * vendor's text; name-matched-but-wrong-account-type codes need payer
 * confirmation, so they are close_match (failure-billing audit, 2026-12-21).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../lib/metered-vendor-fetch.js", () => ({ meteredVendorFetch: h.fetch }));

import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { COP_CODES_AS_OF, COP_CODE_TO_STATUS } from "./uk-cop-check.js";

const input = { sort_code: "12-34-56", account_number: "12345678", account_holder_name: "Acme Ltd" };
const run = () => getDirectExecutor("uk-cop-check")!(input);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("uk-cop-check failure handling", () => {
  beforeEach(() => { process.env.ESORTCODE_API_KEY = "test"; h.fetch.mockReset(); });

  it("turns a 400 about the sort code into a structured input refusal, not a billed no_match", async () => {
    h.fetch.mockResolvedValue(json({ message: "Invalid sortcode supplied by VENDOR-INTERNAL-TEXT" }, 400));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).not.toBeNull();
    expect(isCapabilityRefusal(err)).toBe(true);
    expect((err as Error).message).not.toContain("VENDOR-INTERNAL-TEXT");
  });

  it("treats a 400 that names no caller field as an unbilled upstream error without echoing the vendor", async () => {
    h.fetch.mockResolvedValue(json({ message: "Gateway quirk VENDOR-INTERNAL-TEXT" }, 400));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as Error).message).not.toContain("VENDOR-INTERNAL-TEXT");
  });

  it("does not echo a vendor body on other non-OK statuses", async () => {
    h.fetch.mockResolvedValue(new Response("SECRET-VENDOR-BODY", { status: 502 }));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as Error).message).not.toContain("SECRET-VENDOR-BODY");
  });

  it.each(["BUSINESS_ACCOUNT_NAME_MATCHED", "PERSONAL_ACCOUNT_NAME_MATCHED"])("maps %s to close_match", async (code) => {
    h.fetch.mockResolvedValue(json({ cop: { code, name: "Acme", description: "d", advice: "Confirm with the payer" } }));
    const out = (await run()).output as { match_status: string };
    expect(out.match_status).toBe("close_match");
  });

  it("keeps MATCHED as match", async () => {
    h.fetch.mockResolvedValue(json({ cop: { code: "MATCHED" } }));
    expect(((await run()).output as { match_status: string }).match_status).toBe("match");
  });
});

// The 14 codes of "CoP/PNV Response Codes" in https://esortcode.com/developer-guide, read 2026-12-23.
describe("uk-cop-check code table", () => {
  it("covers exactly the documented codes, each with the verdict its documented action implies", () => {
    expect(COP_CODES_AS_OF).toBe("2026-12-23");
    expect(COP_CODE_TO_STATUS).toEqual({
      MATCHED: "match",
      NOT_MATCHED: "no_match",
      CLOSE_MATCH: "close_match",
      BUSINESS_ACCOUNT_NAME_MATCHED: "close_match",
      PERSONAL_ACCOUNT_NAME_MATCHED: "close_match",
      BUSINESS_ACCOUNT_CLOSE_MATCH: "close_match",
      PERSONAL_ACCOUNT_CLOSE_MATCH: "close_match",
      ACCOUNT_DOES_NOT_EXIST: "no_account",
      ACCOUNT_NOT_SUPPORTED: "cannot_be_checked",
      ACCOUNT_SWITCHED: "cannot_be_checked",
      WRONG_PARTICIPANT: "cannot_be_checked",
      NO_RESPONSE: "cannot_be_checked",
      NOT_ENROLLED: "cannot_be_checked",
      SECONDARY_ACCOUNT_ID_NOT_FOUND: "cannot_be_checked",
    });
  });
});
