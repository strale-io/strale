import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APIError } from "@anthropic-ai/sdk";

const ONE_STEP: Array<{ capabilitySlug: string; inputMap: Record<string, string> | null }> = [{ capabilitySlug: "test-llm", inputMap: { text: "$input.text" } }];
const state = vi.hoisted(() => ({ executor: vi.fn(), noExecutor: false, inputSchema: undefined as object | undefined, steps: undefined as undefined | Array<{ capabilitySlug: string; inputMap: Record<string, string> | null }> }));
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => {
    const steps = state.steps ?? ONE_STEP;
    const rows = steps.map(({ capabilitySlug: slug }) => ({ slug, capabilityType: "ai_generated", isActive: true, visible: true, lifecycleState: "active", inputSchema: state.inputSchema }));
    return Object.assign(Promise.resolve(rows), { orderBy: async () => steps.map((step, stepOrder) => (
      { ...step, stepOrder, canParallel: false, parallelGroup: null, gateCondition: null })) });
  } }) }),
}) }));
vi.mock("../capabilities/index.js", () => ({ getExecutor: () => (state.noExecutor ? undefined : state.executor) }));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: vi.fn().mockResolvedValue(undefined) }));
import * as log from "./log.js";
import { executeSolution, isSuccessfulStepOutput } from "./solution-executor.js";
import { anyStepRetryable } from "./solution-step-failure.js";
import { targetUnavailable } from "./upstream-result.js";
import { inputRefusal } from "./capability-refusal.js";
import { recoveryDetails } from "./errors.js";
import { NO_COMPANY_NAME } from "./register-gap.js";
import { assertGuardedAllow, BudgetExhaustedError, CapabilityInvocationRefusedError, CapabilityNotClassifiedError } from "../capabilities/guarded-executor.js";

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); state.steps = undefined; state.inputSchema = undefined; });
it("a solution step succeeds after one real Anthropic 429", async () => {
  vi.useFakeTimers();
  state.executor.mockRejectedValueOnce(APIError.generate(429,
    { type: "error", error: { type: "rate_limit_error" } }, undefined, new Headers()))
    .mockResolvedValueOnce({ output: { answer: "done" }, provenance: { source: "test" } });
  const pending = executeSolution("test-solution", { text: "hello" }, { userId: null });
  await vi.advanceTimersByTimeAsync(1200);
  const result = await pending;
  expect(result?.errors).toEqual([]);
  expect(result?.steps["test-llm"]).toEqual({ answer: "done" });
  expect(isSuccessfulStepOutput(result?.steps["test-llm"])).toBe(true);
  expect(state.executor).toHaveBeenCalledTimes(2);
});

it("a solution step does not retry a non-transient Anthropic 400", async () => {
  state.executor.mockRejectedValueOnce(APIError.generate(400,
    { type: "error", error: { type: "invalid_request_error" } }, undefined, new Headers()))
    .mockResolvedValueOnce({ output: { answer: "should not run" }, provenance: { source: "test" } });
  const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
  expect(result?.errors.length).toBeGreaterThan(0);
  expect(state.executor).toHaveBeenCalledTimes(1);
});

// Promise-audit T1 follow-up 42: each failed step keeps the advice its error
// carried when it was caught. Before, only the error string survived, and the
// bundle routes rebuilt generic advice from it.
describe("follow-up 42: a failed step's own advice", () => {
  // The tests above leave a queued answer behind; clearAllMocks keeps it.
  beforeEach(() => { state.executor.mockReset(); state.noExecutor = false; });
  it("a step with no deployed executor advises no retry", async () => {
    state.noExecutor = true;
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(result?.failures).toEqual([{ capability_slug: "test-llm", details: expect.objectContaining({ retryable: false, error: "executor unavailable" }) }]);
  });

  it("a step with no deployed executor is platform-withheld, so the bundle is not billed (Google round-2 report 07)", async () => {
    state.noExecutor = true;
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(result?.steps["test-llm"]).toMatchObject({ unavailable: true, platform_withheld: true });
    const { aggregateSolutionOutcome, outcomeFromOutput } = await import("./execution-outcome.js");
    // Alongside a step that did deliver: before the fix this bundle billed in full.
    const outcome = aggregateSolutionOutcome([
      outcomeFromOutput("other-step", { answer: "delivered" }),
      outcomeFromOutput("test-llm", result!.steps["test-llm"]),
    ]);
    expect(outcome.billable).toBe(false);
    expect(outcome.fault).toBe("strale");
  });

  it("a step that returns files is withheld, not delivered half-empty and billed (Google round-2 report 07)", async () => {
    state.executor.mockResolvedValueOnce({
      output: { answer: "see attachment" }, provenance: { source: "test" },
      files: [{ name: "report.pdf", content_type: "application/pdf", data: Buffer.from("x") }],
    });
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(result?.steps["test-llm"]).toMatchObject({ unavailable: true, platform_withheld: true });
    expect(result?.errors[0]).toMatch(/returned files/);
    const { aggregateSolutionOutcome, outcomeFromOutput } = await import("./execution-outcome.js");
    const outcome = aggregateSolutionOutcome([
      outcomeFromOutput("other-step", { answer: "delivered" }),
      outcomeFromOutput("test-llm", result!.steps["test-llm"]),
    ]);
    expect(outcome.billable).toBe(false);
  });

  it("a step the guarded executor refuses advises no retry", async () => {
    vi.mocked(assertGuardedAllow).mockRejectedValueOnce(new CapabilityInvocationRefusedError("test-llm", "paid" as never, "customer_paid"));
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(result?.failures[0]?.details).toMatchObject({ retryable: false });
    expect(anyStepRetryable(result!.failures)).toBe(false);
    expect(state.executor).not.toHaveBeenCalled();
  });

  it.each([
    ["refused by the allow matrix", () => new CapabilityInvocationRefusedError("test-llm", "paid" as never, "customer_paid")],
    ["unclassified", () => new CapabilityNotClassifiedError("test-llm", { kind: "customer_paid", userId: null, transactionId: null })],
    ["over its budget", () => new BudgetExhaustedError("test-llm", { slug: "test-llm", cost_class: "paid" as never, quota_window: "monthly" as never, quota_cap: 10, quota_reset_dom: 1 }, { kind: "customer_paid", userId: null, transactionId: null })],
  ])("a step the dispatcher gate refuses (%s) is platform-withheld, so the bundle is not billed (PR #1237 follow-up)", async (_label, makeErr) => {
    vi.mocked(assertGuardedAllow).mockRejectedValueOnce(makeErr());
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(state.executor).not.toHaveBeenCalled();
    expect(result?.steps["test-llm"]).toMatchObject({ unavailable: true, platform_withheld: true });
    const { aggregateSolutionOutcome, outcomeFromOutput } = await import("./execution-outcome.js");
    // Alongside a step that did deliver: before the fix this bundle billed in full.
    const outcome = aggregateSolutionOutcome([
      outcomeFromOutput("other-step", { answer: "delivered" }),
      outcomeFromOutput("test-llm", result!.steps["test-llm"]),
    ]);
    expect(outcome.billable).toBe(false);
    expect(outcome.fault).toBe("strale");
  });

  it("control: a step that executed and failed still bills by the partial-delivery rule", async () => {
    state.executor.mockRejectedValueOnce(new Error("upstream said no"));
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(state.executor).toHaveBeenCalledTimes(1);
    expect(result?.steps["test-llm"]).not.toHaveProperty("platform_withheld");
    const { aggregateSolutionOutcome, outcomeFromOutput } = await import("./execution-outcome.js");
    const outcome = aggregateSolutionOutcome([
      outcomeFromOutput("other-step", { answer: "delivered" }),
      outcomeFromOutput("test-llm", result!.steps["test-llm"]),
    ]);
    expect(outcome.billable).toBe(true);
  });

  it("a caller's site answering 404 is not retryable", async () => {
    state.executor.mockRejectedValueOnce(targetUnavailable("URL", 404));
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(result?.failures).toEqual([{ capability_slug: "test-llm", details: expect.objectContaining({ retryable: false }) }]);
    expect(anyStepRetryable(result!.failures)).toBe(false);
  });

  it("a refusal keeps its exact fix and field", async () => {
    state.executor.mockRejectedValueOnce(inputRefusal("'text' is too long.", "text", "Send 'text' under 1,000 characters."));
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(result?.failures[0]?.details).toMatchObject({ retryable: false, field: "text", fix: "Send 'text' under 1,000 characters." });
  });

  it("a transient failure of the caller's site stays retryable", async () => {
    vi.useFakeTimers();
    state.executor.mockImplementation(async () => { throw targetUnavailable("URL", 503); });
    const pending = executeSolution("test-solution", { text: "hello" }, { userId: null });
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await pending;
    expect(result?.failures[0]?.details).toMatchObject({ retryable: true });
    expect(anyStepRetryable(result!.failures)).toBe(true);
  });

  it("an untyped failure keeps the advice it had before", async () => {
    state.executor.mockRejectedValueOnce(new Error("Invalid email address"));
    const result = await executeSolution("test-solution", { text: "hello" }, { userId: null });
    expect(result?.failures[0]?.details).toEqual(recoveryDetails("execution_failed", "", { error: "Invalid email address" }));
    expect(result?.errors).toEqual(["test-llm: Invalid email address"]);
  });
});

// Audit item 3 (2026-12-21): KYB Complete feeds the registry's officer list to
// officer-pep-screen. A registry that lists nobody returns [], and that step
// must be skipped like an omitted field, not run and failed (which would mark
// the whole bundle partial).
describe("an empty list counts as no input", () => {
  beforeEach(() => { state.executor.mockReset(); state.noExecutor = false; });
  it("skips a step whose only input resolved to an empty list", async () => {
    const result = await executeSolution("test-solution", { text: [] }, { userId: null });
    expect(state.executor).not.toHaveBeenCalled();
    expect(result?.steps["test-llm"]).toEqual({ skipped: true, reason: "All required inputs were not provided" });
    expect(result?.errors).toEqual([]);
  });
  it("still runs a step given a non-empty list", async () => {
    state.executor.mockResolvedValueOnce({ output: { answer: "done" }, provenance: { source: "test" } });
    const result = await executeSolution("test-solution", { text: ["a"] }, { userId: null });
    expect(state.executor).toHaveBeenCalledTimes(1);
    expect(result?.steps["test-llm"]).toEqual({ answer: "done" });
  });
});

it("a run logs a bundle input nobody has sorted, once for each bundle", async () => {
  const warn = vi.spyOn(log, "logWarn").mockImplementation(() => {});
  state.executor.mockReset().mockResolvedValue({ output: { answer: "done" }, provenance: { source: "test" } });
  for (const id of ["unsorted-one", "unsorted-one", "unsorted-two"]) await executeSolution(id, { text: "hello" }, { userId: null });
  const logged = warn.mock.calls.filter(([label]) => label === "solution-executor-unsorted-input").map(([, , details]) => details);
  expect(logged).toEqual([{ solution_id: "unsorted-one", field: "text" }, { solution_id: "unsorted-two", field: "text" }]);
  warn.mockRestore();
});

describe("a step that an earlier one gave no value for", () => {
  beforeEach(() => { state.executor.mockReset(); });
  const answer = (output: object) => ({ output, provenance: { source: "test" } });
  const A = { capabilitySlug: "step-a", inputMap: { url: "$input.url" } };
  const B = { capabilitySlug: "step-b", inputMap: { v: "$steps[0].v" } };
  const C = { capabilitySlug: "step-c", inputMap: { w: "$steps[1].w", use_case: "$input.use_case" } };
  const run = () => executeSolution("chain", { url: "https://example.com", use_case: "commercial" }, { userId: null });

  it("is listed when the step before it was skipped without being listed", async () => {
    state.steps = [A, B, C];
    state.executor.mockResolvedValueOnce(answer({ found: true }));
    const result = await run();
    expect(state.executor).toHaveBeenCalledTimes(1);
    expect(result?.steps).toEqual({
      "step-a": { found: true },
      "step-b": { skipped: true, reason: "All required inputs were not provided" },
      "step-c": { skipped: true, reason: "An earlier step returned no value for 'w'" },
    });
    expect(result?.errors).toEqual(["step-c: An earlier step returned no value for 'w'"]);
    expect(result?.failures.map((f) => f.capability_slug)).toEqual(["step-c"]);
  });

  it("is not listed again behind a step that is listed", async () => {
    state.steps = [A, { capabilitySlug: "step-b", inputMap: { v: "$steps[0].v", use_case: "$input.use_case" } }, C];
    state.executor.mockResolvedValueOnce(answer({ found: true }));
    expect((await run())?.errors).toEqual(["step-b: An earlier step returned no value for 'v'"]);
    state.steps = [A, { ...C, inputMap: { ...C.inputMap, w: "$steps[0].w" } }];
    state.executor.mockRejectedValueOnce(new Error("The register is closed."));
    expect((await run())?.errors).toEqual(["step-a: The register is closed."]);
  });

  it("a step whose definition has no input map fails alone, not the whole run", async () => {
    state.steps = [A, { capabilitySlug: "step-b", inputMap: null }];
    state.executor.mockResolvedValue(answer({ found: true }));
    const result = await run();
    expect(result?.steps["step-a"]).toEqual({ found: true });
    expect(result?.failures.map((f) => f.capability_slug)).toEqual(["step-b"]);
  });
});

describe("a check whose input can come from the register only", () => {
  const REGISTER = { capabilitySlug: "swedish-company-data", inputMap: { org_number: "$input.org_number" } };
  const check = (inputMap: Record<string, string>) => ({ capabilitySlug: "vat-validate", inputMap });
  const VAT = { vat_number: "$steps[0].vat_number" };
  const run = (inputs: Record<string, string>) => executeSolution("test-solution", inputs, { userId: null });
  beforeEach(() => {
    state.executor.mockReset().mockResolvedValue({ output: { org_number: "1", company_name: "", vat_number: "" }, provenance: { source: "test" } });
    state.noExecutor = false;
    state.steps = [REGISTER, check(VAT)];
  });

  it("is listed as not run when the register gave none", async () => {
    const result = await run({ org_number: "1" });
    const reason = "The company register gave no VAT number, so this check did not run. If you know the VAT number, run vat-validate with it";
    expect(result?.steps["vat-validate"]).toMatchObject({ skipped: true, reason });
    expect(result?.errors).toEqual([`vat-validate: ${reason}`]);
    expect(state.executor).toHaveBeenCalledTimes(1);
  });

  it("is not reached when it is the sanctions check and the register gave no company name: the run stops, uncharged", async () => {
    state.steps = [REGISTER, { capabilitySlug: "sanctions-check", inputMap: { name: "$steps[0].company_name" } }, check(VAT)];
    const result = await run({ org_number: "1" });
    expect(result?.gated).toMatchObject({ capabilitySlug: "swedish-company-data", field: "company_name", reason: NO_COMPANY_NAME });
    expect(state.executor).toHaveBeenCalledTimes(1);
  });

  it("does not blame the register when the register step was not run either", async () => {
    const result = await run({});
    expect(result?.steps["vat-validate"]).toMatchObject({ skipped: true });
    expect(JSON.stringify(result)).not.toContain("The company register gave");
  });

  it("does not blame the register when its own answer is that it was skipped", async () => {
    state.executor.mockResolvedValue({ output: { skipped: true, reason: "nothing to look up" }, provenance: { source: "test" } });
    expect(JSON.stringify(await run({ org_number: "1" }))).not.toContain("The company register gave");
  });

  it("names the input that the caller left out first, and lists nothing", async () => {
    state.inputSchema = { type: "object", required: ["country"], properties: { country: { type: "string" }, vat_number: { type: "string" } } };
    state.steps = [REGISTER, check({ ...VAT, country: "$input.country", type: "$input.type" })];
    const result = await run({ org_number: "1", type: "organization" });
    expect(result?.steps["vat-validate"]).toEqual({ skipped: true, reason: "The input 'country' was not provided" });
    expect(result?.errors).toEqual([]);
  });
});
