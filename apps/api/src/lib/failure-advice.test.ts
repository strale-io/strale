import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CapabilityRefusalError } from "./capability-refusal.js";
import { apiError } from "./errors.js";
import { FINAL_FAILURE_NEXT_STEP, failureAdvice, isFinalFailure, storedFailureAdvice } from "./failure-advice.js";
import { UpstreamUnavailableError } from "./upstream-result.js";

const upstream = (options: ConstructorParameters<typeof UpstreamUnavailableError>[2]) => new UpstreamUnavailableError("the register", "HTTP 503", options);
/** The details a caller gets for a failed tool. */
const answer = (err: Error) => apiError("execution_failed", "The tool failed.", { error: err.message, ...failureAdvice(err) }).details;

describe("the answer of a failed call says whether the same call can work later", () => {
  it.each([
    ["the tool says it fails again", upstream({ retryable: false }), false],
    ["only not worth a second try inside this call", upstream({ retryable: false, laterMayWork: true }), true],
    ["an ordinary upstream failure", upstream({}), true],
    ["an error that says nothing", new Error("The register answered HTTP 503."), true],
    ["another error class with its own mark", Object.assign(new Error("The register answered HTTP 503."), { retryable: false }), false],
  ])("%s", (_name, err, retryable) => {
    expect(answer(err)).toMatchObject({ retryable });
    expect(answer(err)!.next_step === FINAL_FAILURE_NEXT_STEP).toBe(!retryable);
    expect(isFinalFailure(err)).toBe(!retryable);
  });

  it("a refusal keeps its own advice", () => {
    const err = new CapabilityRefusalError("INVALID_INPUT", "'tax_id' must be a string.");
    expect(failureAdvice(err)?.next_step).not.toBe(FINAL_FAILURE_NEXT_STEP);
  });

  it("a stored failure says the same, and one that is the caller's to fix keeps its fix", () => {
    expect(storedFailureAdvice("The register answered HTTP 503.", { retryable: false })).toMatchObject({ retryable: false, next_step: FINAL_FAILURE_NEXT_STEP });
    for (const older of [null, undefined, {}, "text"]) expect(storedFailureAdvice("The register answered HTTP 503.", older)).toMatchObject({ retryable: true });
    const callersToFix = "'tax_id' is required.";
    expect(storedFailureAdvice(callersToFix, { retryable: false })).toEqual(storedFailureAdvice(callersToFix, null));
  });
});

it("a tool that tells the caller to come back later does not also say that it is no use", () => {
  const contradictions: string[] = [];
  const src = new URL("../", import.meta.url).pathname;
  for (const file of execSync('git grep -l "UpstreamUnavailableError(" -- capabilities lib', { cwd: src, encoding: "utf8" }).trim().split("\n")) {
    if (file.endsWith(".test.ts")) continue;
    const text = readFileSync(src + file, "utf8");
    for (const match of text.matchAll(/new UpstreamUnavailableError\(/g)) {
      let depth = 0, end = match.index + match[0].length - 1;
      for (; ; end++) {
        if (text[end] === "(") depth++;
        if (text[end] === ")" && --depth === 0) break;
      }
      const call = text.slice(match.index, end + 1);
      if (/retryable: false/.test(call) && !/laterMayWork/.test(call) && /try again|retry (in|shortly|later|the)/i.test(call)) contradictions.push(`${file}:${text.slice(0, match.index).split("\n").length}`);
    }
  }
  expect(contradictions).toEqual([]);
});
