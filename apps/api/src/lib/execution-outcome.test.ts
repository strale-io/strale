/**
 * WP4 acceptance tests for the canonical outcome.
 *
 * The first describe block is the package's whole reason for existing: it
 * asserts the two rails agree. It is written against the shared function rather
 * than against either route so that it keeps meaning after the routes are
 * rewired — if someone reintroduces a rail-local billing predicate, the guard
 * test below catches that, and this one keeps proving what the shared answer
 * should be.
 */

import { describe, expect, it } from "vitest";

import {
  aggregateSolutionOutcome,
  assessOutput,
  BUNDLE_SOLD_ON,
  outcomeFromError,
  outcomeFromGate,
  outcomeFromOutput,
  outcomeOfBundleRun,
  shouldCountAgainstCapability,
  transactionStatusFor,
  UnbillableOutputError,
} from "./execution-outcome.js";
import {
  BudgetExhaustedError,
  CapabilityInvocationRefusedError,
  CapabilityNotClassifiedError,
} from "../capabilities/guarded-executor.js";
import { assertTargetAllowed } from "./tos-blocklist.js";
import { siteAccessRefusal } from "./site-access.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { CallAlreadyClosedError } from "./do/late-call.js";
import { ReservationNotOpenError } from "./wallet-reservations.js";
import { SettlementIntentUnavailableError } from "./x402-settlement-intent.js";

const okStep = outcomeFromOutput("x", { answer: 1 });
const failStep = outcomeFromOutput("x", { error: "upstream 503" });

describe("the two rails bill a gated solution identically", () => {
  // Before WP4: routes/solution-execute.ts refunded in full
  // (`refundRequired = allFailed || gated !== undefined`) while
  // routes/x402-gateway-v2.ts settled in full (`anyStepSucceeded`, and the gate
  // step IS a successful output). Same run, opposite billing.
  const gate = { capabilitySlug: "site-availability", field: "reachable" };

  it("is not billable even when steps behind the gate succeeded", () => {
    const outcome = aggregateSolutionOutcome([okStep, okStep, okStep], gate);

    expect(outcome.billable).toBe(false);
    expect(outcome.failure_class).toBe("gate_tripped");
    expect(outcome.steps_succeeded).toBe(3);
  });

  it("still bills a partially-successful run with no gate", () => {
    // The correction must not swing the other way: a bundle that answered is
    // charged, with the shortfall disclosed rather than priced per step.
    const outcome = aggregateSolutionOutcome([okStep, failStep]);
    expect(outcome.billable).toBe(true);
    expect(outcome.steps_succeeded).toBe(1);
  });

  it("bills nothing when no step produced usable output", () => {
    const outcome = aggregateSolutionOutcome([failStep, failStep]);
    expect(outcome.billable).toBe(false);
    expect(transactionStatusFor(outcome)).toBe("failed");
  });
});

describe("a bundle is not charged for a domain lookup without an address alone (DEC-20261223-B)", () => {
  const records = (over: object) => ({ domain: "example.com", a_records: [], aaaa_records: [], mx_records: [], ns_records: [], txt_records: [], cname_records: [], ...over });
  const mailOnly = outcomeFromOutput("dns-lookup", records({ mx_records: [{ priority: 10, exchange: "mx.example.net" }] }));
  const skipped = outcomeFromOutput("x", { skipped: true, reason: "no input" });

  it("but the lookup itself is, as a single call", () => {
    expect(mailOnly).toMatchObject({ success: true, billable: true });
  });

  const others = "the domain has no A or AAAA address, and no other check returned a result";
  it.each([
    ["every other step failed", [mailOnly, failStep, failStep, failStep], others],
    ["the others failed or were skipped", [skipped, failStep, mailOnly], others],
    ["there was no other step", [mailOnly], "the domain has no A or AAAA address"],
  ])("when %s, and says only what is known", (_label, steps, message) => {
    const outcome = aggregateSolutionOutcome(steps);
    expect(outcome).toMatchObject({ success: false, billable: false, failure_class: "output_unusable", steps_succeeded: 1, counts_against_capability: false });
    expect(outcome.error_message).toBe(message);
  });

  it("is charged as before when another step answered", () => {
    expect(aggregateSolutionOutcome([mailOnly, okStep, failStep])).toMatchObject({ billable: true, steps_succeeded: 2 });
  });

  it.each([["a_records", "192.0.2.1"], ["aaaa_records", "2001:db8::1"]])("is charged as before when the lookup found %s", (field, address) => {
    const lookup = outcomeFromOutput("dns-lookup", records({ [field]: [address] }));
    expect(aggregateSolutionOutcome([lookup, failStep])).toMatchObject({ billable: true, steps_succeeded: 1 });
  });

  it("applies to dns-lookup only: empty lists from another tool keep their price", () => {
    expect(aggregateSolutionOutcome([outcomeFromOutput("x", records({})), failStep]).billable).toBe(true);
  });
});

describe("a summary of the other steps never makes a bundle billable by itself", () => {
  const NARRATIVE = { risk_level: "high", summary: "All checks failed." };
  const summary = outcomeFromOutput("risk-narrative-generate", NARRATIVE, undefined, "summary");
  const skipped = outcomeFromOutput("x", { skipped: true, reason: "no input" });
  const mailOnly = outcomeFromOutput("dns-lookup", { a_records: [], aaaa_records: [], mx_records: [{ priority: 10, exchange: "mx.example.net" }] });

  it("but it is billed as a single call", () => {
    expect(outcomeFromOutput("risk-narrative-generate", NARRATIVE)).toMatchObject({ success: true, billable: true });
    expect(outcomeFromOutput("risk-narrative-generate", NARRATIVE).output_assessment!.quality_flags).toEqual([]);
  });

  it.each([
    ["every check failed", [failStep, failStep, summary]],
    ["the checks failed or were skipped", [failStep, skipped, summary]],
    ["there was no check at all", [summary]],
  ])("when %s", (_label, steps) => {
    expect(aggregateSolutionOutcome(steps)).toMatchObject({
      success: false, billable: false, failure_class: "output_unusable", counts_against_capability: false,
      error_message: "no check returned a result, so there was nothing to summarise",
    });
  });

  it("advises a retry only when a check could answer the next time", () => {
    expect(aggregateSolutionOutcome([failStep, summary]).retryable).toBe(failStep.retryable);
    expect(failStep.retryable).toBe(true);
    expect(aggregateSolutionOutcome([skipped, summary]).retryable).toBe(false);
  });

  it("nor together with a domain lookup without an address, and names that reason", () => {
    const outcome = aggregateSolutionOutcome([mailOnly, failStep, summary]);
    expect(outcome.billable).toBe(false);
    expect(outcome.error_message).toContain("the domain has no A or AAAA address");
  });

  it("is charged as before when one check answered", () => {
    expect(aggregateSolutionOutcome([okStep, failStep, summary])).toMatchObject({ billable: true, steps_succeeded: 2 });
  });

  it("whichever tool wrote it", () => {
    expect(aggregateSolutionOutcome([failStep, outcomeFromOutput("another-tool", NARRATIVE, undefined, "summary")]).billable).toBe(false);
  });
});

describe("an answer about nothing the caller sent never makes a bundle billable by itself", () => {
  const general = outcomeFromOutput("nl-housing-price-index", { index: 140 }, undefined, "general");
  const summary = outcomeFromOutput("risk-narrative-generate", { summary: "x" }, undefined, "summary");

  it("but it is billed as a single call", () => {
    expect(outcomeFromOutput("nl-housing-price-index", { index: 140 })).toMatchObject({ success: true, billable: true });
  });

  it("when the checks failed", () => {
    expect(aggregateSolutionOutcome([failStep, general])).toMatchObject({
      success: false, billable: false, failure_class: "output_unusable", counts_against_capability: false, steps_succeeded: 1,
      error_message: "only general information came back; no check returned a result about what was sent",
    });
    expect(aggregateSolutionOutcome([failStep, general, summary]).billable).toBe(false);
  });

  it("and is charged as before when one check answered", () => {
    expect(aggregateSolutionOutcome([failStep, general, outcomeFromOutput("x", { answer: 1 }, undefined, "subject")])).toMatchObject({ billable: true, steps_succeeded: 2 });
  });
});

describe("a bundle sold on particular checks is not charged when none of them answered", () => {
  const HR = "hr-candidate-screen";
  const ok = { answer: 1 };
  const down = { error: "upstream 503" };
  const skipped = { skipped: true, reason: "no input" };
  const run = (sanctions: unknown, pep: unknown) => ({
    steps: { "resume-parse": ok, "email-validate": ok, "sanctions-check": sanctions, "pep-check": pep }, basis: {},
  });

  it.each([["failed", down, down, true], ["were skipped", skipped, skipped, false], ["failed or were skipped", down, skipped, true]])(
    "when both %s", (_label, sanctions, pep, retryable) => {
      expect(outcomeOfBundleRun(HR, run(sanctions, pep))).toMatchObject({
        success: false, billable: false, failure_class: "output_unusable", counts_against_capability: false,
        retryable, steps_succeeded: 2, steps_total: 4, error_message: BUNDLE_SOLD_ON[HR].unmet,
      });
    });

  it("is charged as before when one of them answered, whatever the answer", () => {
    for (const checks of [run(ok, down), run(down, { is_pep: false, matches: [] }), run(ok, ok)]) {
      expect(outcomeOfBundleRun(HR, checks)).toEqual(aggregateSolutionOutcome(Object.values(checks.steps).map((o) => outcomeFromOutput("x", o))));
      expect(outcomeOfBundleRun(HR, checks).billable).toBe(true);
    }
  });

  it("leaves every other bundle, a stopped run and an all-failed run to the general rule", () => {
    expect(outcomeOfBundleRun("another-bundle", run(down, down))).toMatchObject({ billable: true, steps_succeeded: 2 });
    expect(outcomeOfBundleRun("constructor", run(down, down)).billable).toBe(true);
    expect(outcomeOfBundleRun(HR, { ...run(skipped, skipped), gated: { capabilitySlug: "resume-parse", field: "name" } }).failure_class).toBe("gate_tripped");
    expect(outcomeOfBundleRun(HR, { steps: { "resume-parse": down, "sanctions-check": down }, basis: {} }).error_message).toBe("no step produced usable output");
    expect(outcomeOfBundleRun(HR, { steps: { "resume-parse": ok }, basis: {} }).billable).toBe(true);
  });

  it("passes on what each answer rests on, so general information alone is still not charged", () => {
    const run = { steps: { index: ok, "a-check": down }, basis: { index: "general", "a-check": "subject" } as const };
    expect(outcomeOfBundleRun("another-bundle", run).billable).toBe(false);
  });

  it("names a bundle and steps that exist", () => {
    for (const [slug, { steps }] of Object.entries(BUNDLE_SOLD_ON)) {
      const has = SOLUTIONS.find((s) => s.slug === slug)?.steps.map((s) => s.capabilitySlug);
      expect(has, slug).toEqual(expect.arrayContaining([...steps]));
    }
  });
});

describe("an {error, status} shaped output is not billable", () => {
  // The second defect: isSuccessfulStepOutput matched EXACTLY {error: string},
  // so an executor resolving with an error plus transport metadata converted a
  // failure into a billable success on the strength of a second key.
  it("treats error + status as the failure it is", () => {
    const outcome = outcomeFromOutput("x", { error: "not found", status: 404 });
    expect(outcome.billable).toBe(false);
    expect(outcome.output_assessment?.semantically_usable).toBe(false);
  });

  it.each(["statusCode", "code", "http_status"])(
    "also covers error + numeric %s",
    (key) => {
      const outcome = outcomeFromOutput("x", { error: "boom", [key]: 500 });
      expect(outcome.billable).toBe(false);
    },
  );

  it.each(["statusCode", "code", "http_status"])(
    "but a non-numeric %s is a verdict, and stays billable",
    (key) => {
      const outcome = outcomeFromOutput("x", { error: "boom", [key]: "degraded" });
      expect(outcome.billable).toBe(true);
    },
  );

  it("does NOT unbill an uptime check reporting a site down", () => {
    // {status:"down", error:"timeout"} is the deliverable. Keying the widening
    // on the KEY NAME rather than a numeric value would have turned this
    // correct answer into an unbilled failure — caught because the pre-existing
    // solution-executor suite already pinned it.
    const outcome = outcomeFromOutput("uptime-check", {
      status: "down",
      error: "timeout",
    });
    expect(outcome.billable).toBe(true);
  });

  it("does NOT swallow a soft verdict that carries an error string", () => {
    // The line that keeps the correction honest. {valid:false, error:"..."} is
    // the purchased answer — a true negative from a check that ran. Billing it
    // as a failure would refund correct work and, through the shared quality
    // signal, eventually delist a capability for being right.
    const outcome = outcomeFromOutput("x", {
      valid: false,
      error: "Invalid IBAN checksum",
    });
    expect(outcome.billable).toBe(true);
    expect(outcome.success).toBe(true);
  });

  it("treats skipped and unavailable as unbillable, and skipped as unretryable", () => {
    const skipped = outcomeFromOutput("x", { skipped: true, reason: "no input" });
    expect(skipped.billable).toBe(false);
    // Its inputs were starved by an earlier failure; retrying it alone is noise.
    expect(skipped.retryable).toBe(false);
    expect(skipped.counts_against_capability).toBe(false);

    const unavailable = outcomeFromOutput("x", { unavailable: true });
    expect(unavailable.billable).toBe(false);
    expect(unavailable.fault).toBe("strale");
  });

  it.each([null, undefined, "a string", 42, []])(
    "refuses to bill a structurally invalid output (%s)",
    (value) => {
      const outcome = outcomeFromOutput("x", value);
      expect(outcome.billable).toBe(false);
      expect(outcome.output_assessment?.structurally_valid).toBe(false);
    },
  );
});

describe("contract validation informs quality without blocking the charge", () => {
  // The third defect was that capability-output-contracts.ts was imported only
  // by startup-migrations.ts, so output validation never reached a billing
  // decision at all. It reaches one now — as a recorded observation.
  // company-id-detect guarantees `input` and `detected`, among others. Chosen over
  // iso-country-lookup, whose only guaranteed field is `query` because its
  // response shape is bimodal — a reminder that most fields in this table are
  // deliberately `common`, so `contract_valid: false` is rare by design.
  it("reports a contract violation on a slug that declares one", () => {
    const assessment = assessOutput("company-id-detect", { input: "5593957979" });
    expect(assessment.contract_valid).toBe(false);
    expect(assessment.quality_flags.join()).toMatch(/contract_missing:detected/);
  });

  it("passes a contract-satisfying output", () => {
    const assessment = assessOutput("company-id-detect", {
      input: "5593957979",
      detected: true,
      ambiguous: false,
      all_matches: [{ country_code: "SE" }],
    });
    expect(assessment.contract_valid).toBe(true);
  });

  it("does not treat a `common` field's absence as a violation", () => {
    // iso-country-lookup returns EITHER `match` or `matches`; demanding both
    // would recreate the harness false-alarm this table was written to fix.
    expect(assessOutput("iso-country-lookup", { query: "Sweden" }).contract_valid).toBe(true);
  });

  it("reports null — never false — when no contract is declared", () => {
    // Absence of a contract is not a violation. Most slugs have none, so a
    // false here would make the majority of the catalog look non-compliant.
    expect(assessOutput("slug-with-no-contract", { a: 1 }).contract_valid).toBe(null);
  });

  it("does not block billing on a contract violation", () => {
    // Deliberate: the table exists to correct declarations that drifted away
    // from working executors. Refusing the charge would hand money back on the
    // strength of a declaration we already know to be the unreliable side.
    const outcome = outcomeFromOutput("company-id-detect", { input: "5593957979" });
    expect(outcome.billable).toBe(true);
    expect(outcome.output_assessment?.contract_valid).toBe(false);
  });
});

describe("a refusal is not a capability fault", () => {
  it.each([
    // Constructed with the REAL signatures. Review finding: the first version
    // passed the wrong arity to all three, and tsconfig excludes *.test.ts so
    // `tsc --noEmit` never caught it. The assertions held via `instanceof`, so
    // it was not a false green — but it did not exercise the shapes production
    // throws, which is the only reason to build them at all.
    [
      "refused",
      new CapabilityInvocationRefusedError("x", "paid_external", "scheduled_test"),
      "capability_refused",
      "caller",
    ],
    [
      "budget",
      new BudgetExhaustedError(
        "x",
        { slug: "x", cost_class: "paid_external", quota_window: "daily", quota_cap: 10 } as never,
        { kind: "scheduled_test" } as never,
      ),
      "budget_exhausted",
      "strale",
    ],
    [
      "unclassified",
      new CapabilityNotClassifiedError("x", { kind: "scheduled_test" } as never),
      "not_classified",
      "strale",
    ],
  ])("%s: unbillable, not retryable, not counted", (_label, err, cls, fault) => {
    const outcome = outcomeFromError(err);
    expect(outcome.failure_class).toBe(cls);
    expect(outcome.billable).toBe(false);
    expect(outcome.retryable).toBe(false);
    expect(outcome.fault).toBe(fault);
    // The taxonomy gap that let the armed quality floor delist capabilities
    // for correctly refusing bad input.
    expect(outcome.counts_against_capability).toBe(false);
  });
});

describe("error classification drives retry and blame", () => {
  it.each([
    "Request timed out after 15000ms",
    "The operation was aborted",
    "fetch failed: ECONNRESET",
    "connect ECONNREFUSED 10.0.0.1:443",
    "getaddrinfo ENOTFOUND registry.example",
    "socket hang up",
    "Upstream returned 503 Service Unavailable",
  ])("treats %s as retryable provider unavailability", (message) => {
    const outcome = outcomeFromError(new Error(message));
    expect(outcome.failure_class).toBe("provider_unavailable");
    expect(outcome.retryable).toBe(true);
    expect(outcome.fault).toBe("provider");
  });

  it.each([
    "Dilisense API error: HTTP 429",
    "Serper returned 429 Too Many Requests",
    "Upstream rate limit exceeded, slow down",
    "Upstream rate-limited the request",
  ])("treats an upstream rate limit (%s) as retryable and unbilled (Google round-2 report 04)", (message) => {
    const outcome = outcomeFromError(new Error(message));
    expect(outcome.failure_class).toBe("provider_unavailable");
    expect(outcome.retryable).toBe(true);
    expect(outcome.billable).toBe(false);
  });

  it("an exhausted quota is still not retryable", () => {
    const outcome = outcomeFromError(new Error("Upstream monthly quota exceeded"));
    expect(outcome.retryable).toBe(false);
    expect(outcome.billable).toBe(false);
  });

  it("treats a definitive rejection as non-retryable", () => {
    const outcome = outcomeFromError(new Error("Upstream returned 400 Bad Request"));
    expect(outcome.failure_class).toBe("provider_rejected");
    expect(outcome.retryable).toBe(false);
  });

  it("never bills a thrown error, whatever its class", () => {
    for (const e of [new Error("x"), "a string", null, { weird: true }, new Error("Upstream returned 400 Bad Request")]) {
      expect(outcomeFromError(e).billable).toBe(false);
    }
  });
});

describe("a failure on Strale's own side does not count against the tool", () => {
  it.each([
    new CallAlreadyClosedError("t-1"),
    new ReservationNotOpenError("r-1", "capture"),
    new SettlementIntentUnavailableError("intent insert failed"),
  ])("$name, whatever its text says", (error) => {
    expect(shouldCountAgainstCapability(error)).toBe(false);
    // The text alone would not tell: reworded like a fault of the source, it still is not one.
    const counted = "registry returned HTTP 503";
    expect(shouldCountAgainstCapability(new Error(counted))).toBe(true);
    error.message = counted;
    expect(shouldCountAgainstCapability(error)).toBe(false);
  });
});

describe("a failure on inputs outside the tool's declared schema does not count against it", () => {
  const inputSchema = { type: "object", required: ["name"], properties: { name: { type: "string" } } };
  const mismatch = { inputSchema, inputs: { name: 1 } };
  const match = { inputSchema, inputs: { name: "a" } };
  const internal = new TypeError("Cannot read properties of undefined (reading 'rows')");

  it("an internal failure becomes the caller's input, unbilled", () => {
    expect(outcomeFromError(internal, mismatch)).toMatchObject({
      success: false, failure_class: "caller_input_invalid", fault: "caller", billable: false, retryable: false, counts_against_capability: false,
    });
    expect(shouldCountAgainstCapability(internal, mismatch)).toBe(false);
  });

  it("an upstream failure keeps its class and its retry advice", () => {
    expect(outcomeFromError(new Error("registry returned HTTP 503"), mismatch)).toMatchObject({
      failure_class: "provider_unavailable", fault: "provider", retryable: true, counts_against_capability: false,
    });
  });

  it("an unusable answer does not count either", () => {
    const outcome = outcomeFromOutput("x", { error: "no" }, mismatch);
    expect(outcome).toMatchObject({ failure_class: "output_unusable", billable: false, counts_against_capability: false });
    const thrown = new UnbillableOutputError("x", outcome.output_assessment!, "no");
    expect(shouldCountAgainstCapability(thrown, mismatch)).toBe(false);
    expect(shouldCountAgainstCapability(thrown, match)).toBe(true);
  });

  it.each([
    ["inputs that match", match],
    ["a tool without a schema", { inputSchema: null, inputs: { name: 1 } }],
    ["a schema that cannot be used", { inputSchema: { type: "no-such-type" }, inputs: { name: 1 } }],
    ["a caller that passes no call", undefined],
  ])("%s: counted as before", (_name, call) => {
    expect(outcomeFromError(internal, call)).toEqual(outcomeFromError(internal));
    expect(shouldCountAgainstCapability(internal, call)).toBe(true);
  });

  it("a good answer stays billable whatever the inputs were", () => {
    expect(outcomeFromOutput("x", { answer: 1 }, mismatch)).toEqual(outcomeFromOutput("x", { answer: 1 }));
  });
});

describe("gate outcome", () => {
  it("does not blame the gate capability for answering", () => {
    const outcome = outcomeFromGate({ capabilitySlug: "s", field: "f" });
    expect(outcome.billable).toBe(false);
    expect(outcome.counts_against_capability).toBe(false);
    expect(outcome.error_message).toBe("gate tripped: s.f");
  });

  it("does not bill a gate step that failed, says why, and leaves room for a retry", () => {
    const outcome = aggregateSolutionOutcome(
      [outcomeFromOutput("s", { error: "boom" }), outcomeFromOutput("later", { answer: 1 })],
      { capabilitySlug: "s", field: "f", failed: "boom" },
    );
    expect(outcome).toMatchObject({
      billable: false, retryable: true, counts_against_capability: false,
      error_message: "s gave no result (boom), so the remaining checks were not run",
    });
  });
});

/**
 * LESSONS.md F1 step 4, at the fact writer.
 *
 * This function writes `counts_against_capability` into the durable fact
 * table, so what it decides here outlives the request. Before the change an
 * unrecognised error string fell through to the provider branch and was
 * recorded `counts_against_capability: true` — a permanent assertion that the
 * capability was at fault, made on the strength of no rule having matched.
 *
 * Both tests fail against the un-fixed module: the first reads
 * `provider_rejected` / `true`, and the second is the guard that the repair
 * did not quietly change what customers are charged.
 */
describe("an unrecognised failure is recorded as unattributed, not as a defect (F1 step 4)", () => {
  it("does not blame the capability for a string no rule claims", () => {
    const outcome = outcomeFromError(new Error("fetch failed"));
    expect(outcome.failure_class).toBe("unattributed");
    expect(outcome.counts_against_capability).toBe(false);
    // Not "provider", not "strale", not "caller". The absence is the record.
    expect(outcome.fault).toBeNull();
    // No evidence it was transient either, so retrying on this basis would be
    // a second guess resting on the same absent evidence.
    expect(outcome.retryable).toBe(false);
  });

  it("a positively identified crash still counts against the capability", () => {
    // The boundary that keeps the floor useful. A V8 error name is evidence,
    // so it keeps its verdict.
    const outcome = outcomeFromError(new Error("TypeError: Cannot read properties of undefined"));
    expect(outcome.failure_class).not.toBe("unattributed");
    expect(outcome.counts_against_capability).toBe(true);
  });
});

describe("a blocked call never moves money, whichever side blocked it (failed-calls review)", () => {
  it.each([
    ["the target site's block", siteAccessRefusal("https://site.test/a", { kind: "http", status: 403 })],
    ["our own ToS blocklist", (() => { try { assertTargetAllowed("https://www.reddit.com/r/x"); } catch (e) { return e as Error; } return new Error("not thrown"); })()],
  ])("%s is a non-billable, caller-fault refusal", (_label, err) => {
    const outcome = outcomeFromError(err);
    expect(outcome.failure_class).toBe("capability_refused");
    expect(outcome.billable).toBe(false);
    expect(outcome.fault).toBe("caller");
    expect(outcome.counts_against_capability).toBe(false);
  });
});

describe("own Anthropic account state is health-neutral", () => {
  it.each([
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
    '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}',
    '429 {"type":"error","error":{"type":"rate_limit_error","message":"You have reached your API usage limits: access resumes 2027-01-01.","details":{"error_code":"enforced_spend_limit_reached"}}}',
  ])("does not count against the capability: %s", (message) => {
    const outcome = outcomeFromError(new Error(message));
    expect(outcome.counts_against_capability).toBe(false);
    expect(outcome.fault).toBe("strale");
    expect(outcome.billable).toBe(false);
  });
});

describe("provider-side failures that stay counted", () => {
  it("a non-Anthropic rejected API key (HTTP 401) still counts as a provider fault", () => {
    const outcome = outcomeFromError(new Error("Vendor rejected the API key (HTTP 401)"));
    expect(outcome.counts_against_capability).toBe(true);
    expect(outcome.fault).toBe("provider");
  });

  it("an Anthropic 529 overload is retryable and counted", () => {
    const outcome = outcomeFromError(new Error('529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'));
    expect(outcome.retryable).toBe(true);
    expect(outcome.counts_against_capability).toBe(true);
  });

  it("the taxonomy and outcomeFromError agree that own-account errors do not count", async () => {
    const { classifyTransactionFailure, countsAgainstCapability } = await import("./transaction-failure-taxonomy.js");
    for (const message of [
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
      '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
    ]) {
      expect(countsAgainstCapability(classifyTransactionFailure(message))).toBe(false);
      expect(outcomeFromError(new Error(message)).counts_against_capability).toBe(false);
    }
  });
});
