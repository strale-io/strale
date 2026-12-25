/**
 * A missing or empty `from` means EUR. The sepa-readiness bundle tells buyers to
 * leave source_currency out when it is EUR, and maps it to `from`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchMock, steps } = vi.hoisted(() => ({ safeFetchMock: vi.fn(), steps: [] as unknown[] }));
vi.mock("../lib/safe-fetch.js", () => ({ safeFetch: safeFetchMock, discardBody: vi.fn(async () => undefined) }));
// The bundle run: its real step definition, the real exchange-rate tool, the other tools stubbed.
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => {
    const rows = ["iban-validate", "vat-validate", "exchange-rate"].map((slug) => ({ slug, isActive: true, visible: true, lifecycleState: "active" }));
    return Object.assign(Promise.resolve(rows), { orderBy: async () => steps });
  } }) }),
}) }));
vi.mock("./index.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./index.js")>();
  const stub = async () => ({ output: { valid: true }, provenance: { source: "test" } });
  return { ...real, getExecutor: (slug: string) => (slug === "exchange-rate" ? real.getExecutor(slug) : stub) };
});
vi.mock("./guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./guarded-executor.js")>(),
  assertGuardedAllow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../lib/invocation-facts.js", () => ({ recordPaidInvocation: vi.fn().mockResolvedValue(undefined) }));

import { SOLUTIONS } from "../db/solution-catalogue.js";
import { __resetDataAccessForTests, registerDataAccess } from "../lib/data-access.js";
import { __resetFxRateCachesForTests } from "../lib/fx/rates.js";
import { executeSolution } from "../lib/solution-executor.js";
import { getExecutor } from "./index.js";
import "./exchange-rate.js";

const XML = `<Envelope><Cube><Cube time="2026-11-06"><Cube currency="USD" rate="1.2"/><Cube currency="SEK" rate="12"/></Cube></Cube></Envelope>`;
const run = (input: Record<string, unknown>) => getExecutor("exchange-rate")!(input);
steps.push(...SOLUTIONS.find((s) => s.slug === "sepa-readiness")!.steps.map((s) => ({ ...s, gateCondition: null })));

beforeEach(() => {
  __resetFxRateCachesForTests();
  safeFetchMock.mockReset();
  safeFetchMock.mockImplementation(async () => new Response(XML));
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-06T16:30:00Z"));
  registerDataAccess("exchange-rate", { lane: "allowed_with_checks", acquisition_method: "vendor_api", upstream_vendor: "Frankfurter", checks: "recorded" });
});
afterEach(() => {
  __resetDataAccessForTests();
  vi.useRealTimers();
});

describe("exchange-rate without a source currency", () => {
  it.each([{}, { from: "" }, { from: "  " }, { from: null }])("reads %j as EUR, so EUR to EUR is 1", async (source) => {
    const answer = await run({ ...source, to: "EUR" });
    expect(answer.output).toMatchObject({ from: "EUR", to: "EUR", rate: 1, inverse_rate: 1 });
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it("quotes from EUR for another target", async () => {
    const answer = await run({ to: "USD" });
    expect(answer.output).toMatchObject({ from: "EUR", to: "USD", rate: 1.2 });
  });

  it("keeps a source currency that is sent", async () => {
    const answer = await run({ from: "usd", to: "EUR" });
    expect(answer.output).toMatchObject({ from: "USD", to: "EUR", rate: 0.833333 });
  });
});

describe("sepa-readiness currency step", () => {
  const input = { iban: "DE89370400440532013000", vat_number: "DE136695976" };

  it.each([{}, { source_currency: "" }, { source_currency: "EUR" }])("answers a rate of 1 for %j", async (source) => {
    const result = await executeSolution("sepa", { ...input, ...source }, { userId: null });
    expect(result?.errors).toEqual([]);
    expect(result?.steps["exchange-rate"]).toMatchObject({ from: "EUR", to: "EUR", rate: 1 });
  });

  it("answers the rate of a source currency that is sent", async () => {
    const result = await executeSolution("sepa", { ...input, source_currency: "SEK" }, { userId: null });
    expect(result?.steps["exchange-rate"]).toMatchObject({ from: "SEK", to: "EUR", rate: 0.083333 });
  });
});
