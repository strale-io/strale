import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redactAuditTrail } from "./sanitize.js";
import { markSkippedByGate } from "./solution-executor.js";
import { bundleAnswer, replayedBundle } from "./solution-replay.js";
import { stepFailure } from "./solution-step-failure.js";

// The client packages' tests read this file as the answer to a repeated key.
const { bundle_stopped: stopped } = JSON.parse(readFileSync(new URL("./do/__fixtures__/replayed-call.json", import.meta.url), "utf8"));

const step = (capabilitySlug: string, status: string, error: string | null = null) => ({ capabilitySlug, status, error });
const recorded = (over: object) =>
  ({ id: "t-2", status: "completed", output: {}, error: null, priceCents: 250, latencyMs: 10, provenance: null, ...over });
const replay = ({ audit, ...over }: { audit: object } & Record<string, unknown>, gates: Parameters<typeof replayedBundle>[3] = []) =>
  replayedBundle(recorded(over), audit, "domain-check", gates).result;

describe("the answer to a repeated key of a bundle says what the first answer stored", () => {
  const starved = "An earlier step returned no value for 'licenses'";
  const gates = [{ capabilitySlug: "vat-validate", gateCondition: { field: "valid", equals: true, reason: "a gate of today" } }];

  it("partial, with a skipped step that is not counted as failed", () => {
    const out = replay({
      output: { "vat-validate": { valid: true }, "license-check": { skipped: true, reason: starved } },
      audit: {
        steps: [step("vat-validate", "completed"), step("license-check", "skipped", starved)], stepsFailed: 0, refunded: false,
        answer: bundleAnswer("partial", null, [stepFailure("license-check", starved, { final: true })], undefined),
      },
    }, gates);
    expect(out).toMatchObject({ status: "partial", price_cents: 250, errors: [`license-check: ${starved}`] });
    expect(out.details?.errors).toEqual([expect.objectContaining({ capability_slug: "license-check", error: starved, retryable: false })]);
    expect(out.details).not.toHaveProperty("charged");
    expect(out.details?.next_step).toMatch(/^Do not rerun this with the same input/);
  });

  it("the reason of a refund that the results do not show, and no gate that was added later", () => {
    const refund_reason = "only general information came back";
    const out = replay({
      output: { "vat-validate": { valid: true } }, priceCents: 0,
      audit: { steps: [step("vat-validate", "completed")], stepsFailed: 0, refunded: true, answer: bundleAnswer("completed", refund_reason, [], undefined) },
    }, gates);
    expect(out).toMatchObject({ status: "completed", price_cents: 0, details: { charged: false, reason: refund_reason, errors: [] } });
    expect(out).not.toHaveProperty("gated");
    expect(out).not.toHaveProperty("errors");
  });

  it("the text of a failed step only in its redacted form", () => {
    const raw = "getaddrinfo ENOTFOUND internal.example.test";
    const audit = { refunded: false, answer: { status: "partial", refund_reason: null, errors: [{ capability_slug: "ssl-check", error: raw }] } };
    const out = replay({ audit: redactAuditTrail(audit) as object });
    expect(out.errors).toEqual(["ssl-check: Service temporarily unreachable"]);
    expect(JSON.stringify(bundleAnswer("partial", null, [stepFailure("ssl-check", new Error(raw))], undefined))).not.toContain("internal.example");
  });
});

describe("the answer to a repeated key of a bundle, for a run from before the answer was stored", () => {
  const reason = "the domain does not resolve";
  const steps: Record<string, unknown> = { "domain-reputation": { resolves: false } };
  markSkippedByGate(["domain-reputation", "ssl-check"], steps, reason);
  const { answer: _answer, ...olderAudit } = stopped.meta.audit;
  const row = { output: steps, priceCents: 0, audit: olderAudit };
  const gates = [
    { capabilitySlug: "domain-reputation", gateCondition: { field: "resolves", equals: false, reason } },
    { capabilitySlug: "ssl-check", gateCondition: null },
  ];

  it("says that a stopped bundle was stopped and not charged, as a run with its stored answer does", () => {
    expect(replay(row, gates)).toEqual(stopped.result);
    expect(JSON.parse(JSON.stringify(replayedBundle(recorded(row), stopped.meta.audit, "domain-check", [])))).toEqual(stopped);
  });

  it("still says so when the bundle's definition has changed since", () => {
    expect(replay(row, []).gated).toEqual({ reason, charged: false });
  });

  it("does not call a run stopped by a gate of today when it was refunded for another reason", () => {
    const withheld = { output: { ...steps, "ssl-check": { unavailable: true, platform_withheld: true, reason: "withheld" } }, priceCents: 0 };
    const out = replay({ ...withheld, audit: { steps: [step("ssl-check", "unavailable", "withheld")], stepsFailed: 1, refunded: true } }, gates);
    expect(out).not.toHaveProperty("gated");
    expect(out.details).toMatchObject({ charged: false, reason: expect.stringMatching(/withheld by Strale/) });
  });

  it("does not call a charged run stopped, whatever today's definition says", () => {
    const out = replay({ ...row, output: { "domain-reputation": { resolves: false } }, priceCents: 250, audit: { refunded: false } }, gates);
    expect(out).not.toHaveProperty("gated");
    expect(out.price_cents).toBe(250);
  });

  it("calls a run with a failed step partial and names the step", () => {
    const out = replay({
      output: { "vat-validate": { valid: true }, "ssl-check": { error: "timed out" } },
      audit: { steps: [step("vat-validate", "completed"), step("ssl-check", "failed", "timed out")], stepsFailed: 1, refunded: false },
    });
    expect(out).toMatchObject({ status: "partial", price_cents: 250, errors: ["ssl-check: timed out"] });
    expect(out.details?.errors).toEqual([{ capability_slug: "ssl-check", error: "timed out" }]);
    expect(out.details).not.toHaveProperty("charged");
  });

  it("says that a run without a usable step was not charged, and why", () => {
    const out = replay({
      status: "failed",
      output: { "ssl-check": { error: "timed out" } },
      priceCents: 0,
      audit: { steps: [step("ssl-check", "failed", "timed out")], stepsFailed: 1, refunded: true },
    });
    expect(out).toMatchObject({ status: "failed", price_cents: 0, details: { charged: false, reason: "no step produced usable output" } });
  });

  it("says that a refunded run with some output was not charged, and why", () => {
    const out = replay({
      output: { "vat-validate": { valid: true }, "ssl-check": { unavailable: true, platform_withheld: true, reason: "withheld" } },
      priceCents: 0,
      audit: { steps: [step("vat-validate", "completed"), step("ssl-check", "unavailable", "withheld")], stepsFailed: 1, refunded: true },
    });
    expect(out).toMatchObject({ status: "partial", price_cents: 0, errors: ["ssl-check: withheld"], details: { charged: false } });
    expect(out.details?.reason).toMatch(/withheld by Strale/);
  });

  it("gives the recorded error of a run that broke off before it had steps", () => {
    const out = replay({ status: "failed", output: null, error: "no such record", audit: { steps: [], stepsFailed: 0, refunded: true } });
    expect(out).toMatchObject({ status: "failed", price_cents: 0, details: { charged: false, reason: "no such record" } });
  });

  it("adds nothing to a run that went well", () => {
    const out = replay({ output: { "vat-validate": { valid: true } }, audit: { steps: [step("vat-validate", "completed")], stepsFailed: 0, refunded: false } });
    expect(Object.keys(out)).toEqual(["transaction_id", "solution_slug", "status", "steps", "price_cents", "latency_ms"]);
    expect(out.status).toBe("completed");
  });
});
