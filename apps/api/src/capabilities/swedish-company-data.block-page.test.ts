/**
 * From 2026-12-22 Bolagsverket's firewall answered our token request with HTTP
 * 200 and an HTML "Request Rejected" page. The tool read it as JSON, so buyers
 * got a JSON parser message, and the correctness check counted the outage as a
 * fault in our code ("swedish-company-data (0%)", CRITICAL, 2026-12-24).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./swedish-company-data.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { sanitizeErrorMessage } from "../lib/trust-helpers.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { isEnvironmentalFailure, scoreCorrectness } from "../jobs/invariant-checker.js";

const REJECTED =
  "<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. " +
  "Please consult with your administrator.<br><br>Your support ID is: 0000000000000000000</body></html>";
const rejected = () => new Response(REJECTED, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

beforeEach(() => {
  vi.stubEnv("BOLAGSVERKET_CLIENT_ID", "test");
  vi.stubEnv("BOLAGSVERKET_CLIENT_SECRET", "test");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const failure = async (): Promise<Error> => {
  try {
    await getDirectExecutor("swedish-company-data")!({ org_number: "556703-7485" });
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected the lookup to fail");
};

const WEB_PAGE = "answered with a web page instead of data.";
const register = (answer: () => Response) =>
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) =>
    String(url).includes("/token") ? Response.json({ access_token: "test", expires_in: 3600 }) : answer()));

function expectUnbilledOutage(err: Error, source: string, detail = WEB_PAGE) {
  expect(err).toBeInstanceOf(UpstreamUnavailableError);
  expect(err.message).toBe(`Upstream unavailable: ${source}: ${detail}`);
  // These words would file the outage as the caller's fault.
  expect(err.message).not.toMatch(/not found|invalid|missing|required/i);
  // Nothing from the body reaches the error, its cause included.
  expect(err.cause).toBeUndefined();
  // A refusal page will not change on an immediate second try.
  expect(outcomeFromError(err)).toMatchObject({ billable: false, retryable: false });
  // The correctness check reads the stored, sanitized reason.
  const reason = `Execution error: ${sanitizeErrorMessage(err.message)}`;
  expect(isEnvironmentalFailure(reason)).toBe(true);
  const scored = scoreCorrectness([{ test_name: "known answer", passed: false, failure_reason: reason }]);
  expect(scored.attributableFailures).toHaveLength(0);
  expect(scored.environmentalFailures).toHaveLength(1);
}

// Order matters: the token is cached once a sign-in succeeds.
describe("swedish-company-data when Bolagsverket answers 200 with a refusal page", () => {
  it("reports the source unavailable at the token step, and does not go on to the register", async () => {
    const fetchMock = vi.fn(async (_url: unknown) => rejected());
    vi.stubGlobal("fetch", fetchMock);
    expectUnbilledOutage(await failure(), "Bolagsverket sign-in service");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports the source unavailable at the register step", async () => {
    register(rejected);
    expectUnbilledOutage(await failure(), "Bolagsverket company register");
  });

  it("does not call the number invalid when a refusal page comes with HTTP 400", async () => {
    register(() => new Response(REJECTED, { status: 400, headers: { "content-type": "text/html" } }));
    expectUnbilledOutage(await failure(), "Bolagsverket company register");
  });

  it.each([["cut-off JSON", '{"organisationer": [{'], ["an empty body", ""]])("says %s did not parse", async (_what, body) => {
    register(() => new Response(body, { status: 200 }));
    expectUnbilledOutage(await failure(), "Bolagsverket company register", "the response did not parse.");
  });

  it.each([
    [{ detail: "Identitetsbeteckning har fel format." }, "Identitetsbeteckning har fel format."],
    [{}, "Bolagsverket rejected org number 5567037485 as invalid."],
  ])("still passes on the register's own HTTP 400 answer", async (body, message) => {
    register(() => Response.json(body, { status: 400 }));
    const err = await failure();
    expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
    expect(err.message).toBe(message);
  });

  it("still says a company does not exist when the register says so", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ organisationer: [] })));
    const err = await failure();
    expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
    expect(err.message).toContain("No Swedish organisation found");
  });
});
