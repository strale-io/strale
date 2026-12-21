/**
 * url-to-text, base64-encode-url and tech-stack-detect fetch the caller's own
 * page. When that page fails (network error, 400, 404, 5xx) the failure is the
 * target's: the weekly digest of 2026-12-14..20 showed these tools filing it as
 * a raw "HTTP 400 from ..." or "Service temporarily unreachable", which lands
 * as unclassified or caller_input and reads as ours.
 *
 * Each assertion fails against the code before the fix, which threw a plain
 * Error that carries no target-fault marker.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn() }));

vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));
vi.mock("../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/url-validator.js")>()),
  validateUrl: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../lib/robots-txt.js", () => ({
  assertRobotsAllowed: vi.fn(async () => {}),
  assertRedirectAllowed: vi.fn(async () => {}),
}));

import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import "./url-to-text.js";
import "./base64-encode-url.js";
import "./tech-stack-detect.js";

const SLUGS = ["url-to-text", "base64-encode-url", "tech-stack-detect"] as const;

async function failure(slug: string): Promise<unknown> {
  try {
    await getDirectExecutor(slug)!({ url: "https://site.test/page" });
  } catch (err) {
    return err;
  }
  throw new Error("expected the capability to fail");
}

describe.each(SLUGS)("%s: the caller's page failing is the target's", (slug) => {
  beforeEach(() => {
    safeFetchMock.mockReset();
  });

  it.each([400, 404, 410, 500, 503])("HTTP %i is a target fault, unbilled and not counted against the tool", async (status) => {
    safeFetchMock.mockResolvedValue(new Response("nope", { status }));
    const err = await failure(slug);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).targetFault).toBe(true);
    expect(outcomeFromError(err).counts_against_capability).toBe(false);
    expect(outcomeFromError(err).billable).toBe(false);
  });

  it("a connection reset on the caller's host is a target fault", async () => {
    safeFetchMock.mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("reset"), { code: "ECONNRESET" }) }));
    const err = await failure(slug);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).targetFault).toBe(true);
    expect(outcomeFromError(err).counts_against_capability).toBe(false);
    expect(outcomeFromError(err).billable).toBe(false);
  });

  it.each([401, 407, 429])("NEGATIVE CONTROL: HTTP %i stays a refusal, not a target fault, with one fetch attempt", async (status) => {
    safeFetchMock.mockResolvedValue(new Response("nope", { status }));
    const err = await failure(slug);
    expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
    expect(safeFetchMock).toHaveBeenCalledTimes(1);
  });

  it("a host name that does not resolve is a target fault", async () => {
    safeFetchMock.mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("nx"), { code: "ENOTFOUND" }) }));
    const err = await failure(slug);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).targetFault).toBe(true);
    expect(outcomeFromError(err).counts_against_capability).toBe(false);
  });

  it("NEGATIVE CONTROL: a 403 stays an honest site-access refusal", async () => {
    safeFetchMock.mockResolvedValue(new Response("no", { status: 403 }));
    const err = await failure(slug);
    expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
    expect(classifyTransactionFailure((err as Error).message)).toBe("target_blocked");
  });
});
