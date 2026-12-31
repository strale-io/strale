import { describe, expect, it } from "vitest";
import { CapabilityRefusalError } from "./capability-refusal.js";
import { apiError } from "./errors.js";
import { FINAL_FAILURE_NEXT_STEP, FINAL_NOT_INPUT_NEXT_STEP, failureAdvice, finalAdvice, storedFailureAdvice } from "./failure-advice.js";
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
