import { describe, expect, it } from "vitest";
import { ConversionBusyError, ConversionCallerCooldownError } from "../capabilities/lib/readability-convert.js";
import { CapabilityRefusalError } from "./capability-refusal.js";
import { apiError } from "./errors.js";
import { FINAL_FAILURE_NEXT_STEP, FINAL_NOT_INPUT_NEXT_STEP, failedCallDetails, failureAdvice, finalAdvice, storedFailureAdvice } from "./failure-advice.js";
import { sanitizeFailureReason } from "./sanitize.js";
import { saysLater } from "./says-later.js";
import { stepFailure } from "./solution-step-failure.js";
import { classifyTransactionFailure } from "./transaction-failure-taxonomy.js";
import { asSourceBlocked, siteAccessRefusal, type SiteBlock } from "./site-access.js";
import { UpstreamUnavailableError, httpUnavailable, targetUnavailable } from "./upstream-result.js";

const upstream = (options: ConstructorParameters<typeof UpstreamUnavailableError>[2]) => new UpstreamUnavailableError("the register", "HTTP 503", options);
/** The details a caller gets for a failed tool. */
const answer = (err: Error) => apiError("execution_failed", "The tool failed.", { error: err.message, ...failureAdvice(err) }).details;

describe("the answer of a failed call says whether the same call can work later", () => {
  it.each([
    ["the caller's own page is the cause", upstream({ final: true, targetFault: true }), FINAL_FAILURE_NEXT_STEP],
    ["our key, our allowance or the source is the cause", upstream({ final: true }), FINAL_NOT_INPUT_NEXT_STEP],
    ["only not worth a second try inside this call", upstream({ retryable: false }), null],
    ["an ordinary upstream failure", upstream({}), null],
    ["an error that says nothing", new Error("The register answered HTTP 503."), null],
    ["another error class that wants no second try", Object.assign(new Error("The register answered HTTP 503."), { retryable: false }), null],
  ])("%s", (_name, err, nextStep) => {
    expect(answer(err)).toMatchObject(nextStep ? { retryable: false, next_step: nextStep } : { retryable: true });
    expect(finalAdvice(err)).toEqual(nextStep ? { retryable: false, next_step: nextStep } : undefined);
  });

  it.each([
    "the queue is full; retry in 20 seconds.", "it is slow; try again in a few minutes.", "it did not answer; the same call can be sent again.",
    "This is not an answer about the entity; retry later.", "it cannot be searched right now.",
  ])("a message that says to come back is never sent with a final no: %s", (detail) => {
    expect(answer(new UpstreamUnavailableError("the register", detail, { final: true }))).toMatchObject({ retryable: true });
  });

  it("our refused key or used-up credit is final and not blamed on the input; a busy or unknown answer is not final", () => {
    for (const status of [401, 402, 410]) expect(finalAdvice(httpUnavailable("the register", status))?.next_step).toBe(FINAL_NOT_INPUT_NEXT_STEP);
    for (const status of [400, 403, 404, 429, 500, 503]) expect(finalAdvice(httpUnavailable("the register", status))).toBeUndefined();
  });

  it("the caller's page is final only when it does not exist", () => {
    for (const gone of [404, 410, Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })]) expect(finalAdvice(targetUnavailable("website example.com", gone))?.next_step).toBe(FINAL_FAILURE_NEXT_STEP);
    for (const other of [400, 429, 302, 503, new Error("Too many redirects (max 5)")]) expect(finalAdvice(targetUnavailable("website example.com", other))).toBeUndefined();
  });

  it("a refusal keeps its own advice", () => {
    const fix = "Send 'tax_id' as a string.";
    const advice = failureAdvice(new CapabilityRefusalError("'tax_id' must be a string.", { field: "tax_id", fix, retryable: false }));
    expect(advice).toMatchObject({ field: "tax_id", fix, retryable: false });
    expect(advice?.next_step).not.toBe(FINAL_FAILURE_NEXT_STEP);
  });

  it("a stored failure says the same, and one that is the caller's to fix keeps its fix", () => {
    const kept = { retryable: false, next_step: FINAL_NOT_INPUT_NEXT_STEP };
    expect(storedFailureAdvice("The register answered HTTP 503.", kept)).toMatchObject(kept);
    for (const older of [null, undefined, {}, "text"]) expect(storedFailureAdvice("The register answered HTTP 503.", older)).toMatchObject({ retryable: true });
    const callersToFix = "'tax_id' is required.";
    expect(storedFailureAdvice(callersToFix, kept)).toEqual(storedFailureAdvice(callersToFix, null));
  });
});

describe("every way to run a tool gives the same answer to 'can I send this again?'", () => {
  const site = "website example.com";
  const nameservers = "the domain's own nameservers gave no answer (ETIMEOUT). This says nothing about which records the domain has; retry later.";
  const ipv6 = "URL did not answer: its host has only IPv6 addresses, which Strale's network cannot reach (ENETUNREACH), so the site was not asked. A site without an IPv4 address cannot be checked.";
  const enotfound = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });

  it.each<[string, Error, boolean]>([
    ...[400, 404, 405, 406, 410, 422, 451].map((status): [string, Error, boolean] => [`page answers ${status}`, targetUnavailable(site, status), false]),
    ["page answers 404 on a host that spells a time", targetUnavailable("website later.example.com", 404), false],
    ["page answers 400 on a host that spells a time", targetUnavailable("website try-again.example.com", 400), false],
    ...[408, 429, 500, 503].map((status): [string, Error, boolean] => [`page answers ${status}`, targetUnavailable(site, status), true]),
    ["host does not exist", targetUnavailable(site, enotfound), false],
    ["page keeps redirecting", targetUnavailable(site, new Error("Too many redirects (max 5)")), true],
    ["silent nameservers", new UpstreamUnavailableError("DNS lookup", nameservers, { targetFault: true }), true],
    ["silent nameservers, not worth a second try in this call", new UpstreamUnavailableError("DNS lookup", nameservers, { targetFault: true, retryable: false }), true],
    ["site with only IPv6 addresses", new UpstreamUnavailableError("the requested site", ipv6, { final: true, targetFault: true }), false],
    ["our key is refused", httpUnavailable("the register", 401), false],
    ["the source refuses this call", httpUnavailable("the register", 403), true],
    ["the source is busy", httpUnavailable("the register", 429), true],
    ["our allowance for the month is used", new UpstreamUnavailableError("the register", "Strale's monthly budget is used up. It resets on 1 February (UTC).", { final: true }), false],
    ["marked final, but the text says tomorrow", new UpstreamUnavailableError("the register", "the daily limit is reached; it opens tomorrow.", { final: true }), true],
    ["an input the tool rejects", new Error("'tax_id' is required."), false],
    ["a refusal", new CapabilityRefusalError("'tax_id' must be a string.", { field: "tax_id", fix: "Send it as a string.", retryable: false }), false],
    ["a reader that is busy", new ConversionBusyError(), true],
    ["a caller that has to wait for the reader", new ConversionCallerCooldownError(), true],
    ["another reader that is busy", new CapabilityRefusalError("The PDF reader is busy with other documents. Please retry in a few seconds.", { fix: "Send the same request again in a few seconds.", retryable: true, retry_after_seconds: 5, next_step: "Wait a few seconds, then retry this PDF." }), true],
    ["an error that says nothing", new Error("Something broke."), true],
    ...([
      [{ kind: "robots_unavailable", status: 0 }, true, true], [{ kind: "robots_unavailable", status: 503 }, true, true], [{ kind: "robots_disallow" }, false, false],
      [{ kind: "challenge" }, false, false], [{ kind: "http", status: 403 }, false, false], [{ kind: "http", status: 429 }, false, true],
    ] as Array<[SiteBlock, boolean, boolean]>).flatMap(([block, ofCaller, ofSource]): Array<[string, Error, boolean]> => {
      const url = "https://www.example.com/page";
      const refused = siteAccessRefusal(url, block);
      return [[`the caller's site stops Strale: ${JSON.stringify(block)}`, refused, ofCaller], [`a source stops Strale: ${JSON.stringify(block)}`, asSourceBlocked(refused, url), ofSource]];
    }),
  ])("%s", (_name, err, retryable) => {
    const text = sanitizeFailureReason(err.message);
    // The batch answer, live and replayed, is covered with the batch itself (do/batch.run.test.ts).
    const answers = {
      live: failedCallDetails(err, text),
      stored: storedFailureAdvice(text, finalAdvice(err) ?? null),
      step: stepFailure("a-tool", err).details,
    };
    expect(Object.fromEntries(Object.entries(answers).map(([route, details]) => [route, details.retryable]))).toEqual({ live: retryable, stored: retryable, step: retryable });
    for (const details of Object.values(answers)) {
      if (retryable) expect(details).toMatchObject({ next_step: expect.stringMatching(/\bretry\b/i) });
      expect(details[retryable ? "fix" : "next_step"] ?? "").not.toMatch(retryable ? /^Correct the input/ : /^Retry/);
    }
  });

  it("who is held responsible is decided as before", () => {
    expect([nameservers, ipv6].map((detail) => classifyTransactionFailure(`Upstream unavailable: the requested site: ${detail}`))).toEqual(["caller_input", "upstream"]);
  });

  it("a caller's mistake that only mentions a time keeps its fix", () => {
    const text = "'date' is required: send tomorrow or later.";
    expect(classifyTransactionFailure(text)).toBe("caller_input");
    expect(storedFailureAdvice(text, null)).toMatchObject({ retryable: false, fix: expect.any(String) });
  });
});

describe("saysLater", () => {
  it.each([
    "the queue is full; retry in 20 seconds.", "busy, come back in a few minutes.", "it opens tomorrow.", "the limit resets at 00:00 UTC.", "the quota resets in 3 hours.",
    "wait 30 seconds.", "wait another minute.", "it is available after 2 hours.", "it cannot be searched right now.", "the service is temporarily closed.", "try again.", "it will be back soon.", "ready in 5s.",
  ])("yes: %s", (detail) => expect(saysLater(`Upstream unavailable: the register: ${detail}`)).toBe(true));

  it.each([
    "Upstream unavailable: website later.example.com: URL returned HTTP 404.",
    "Upstream unavailable: website try-again-soon.com: URL returned HTTP 404.",
    "external service unavailable: website tomorrow.example: URL returned HTTP 404.",
    "Upstream unavailable: the register: https://example.com/later is gone.",
    "Upstream unavailable: the register: temporary.example.com is gone.",
    "Upstream unavailable: the register: it did not answer within 20 seconds.",
    "Upstream unavailable: the register: timed out after 20 seconds.",
    "Upstream unavailable: the register: the monthly budget is used up. It resets on 1 February (UTC).",
    "Upstream unavailable: the register: HTTP 401.",
  ])("no: %s", (text) => expect(saysLater(text)).toBe(false));

  it("reads a very long text quickly", () => {
    const started = Date.now();
    for (const text of ["a".repeat(200_000), "a.".repeat(100_000), "in 1".repeat(50_000)]) expect(saysLater(text)).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
