/**
 * One busy answer from the Singapore register must not end in a bundle without
 * a name: the documented single retry applies to it. Real tool, stubbed source.
 */
import { afterEach, expect, it, vi } from "vitest";
import "./singapore-company-data.js";
import { getDirectExecutor } from "./index.js";
import { executeWithTransientRetry } from "../lib/retry.js";

const RECORD = { uen: "197200078R", entity_name: "EXAMPLE PTE. LTD.", uen_status_desc: "Registered", entity_type_desc: "Local Company" };
const answer = (status: number, records: object[] = []) =>
  new Response(JSON.stringify({ success: status === 200, result: { records, total: records.length } }), { status, headers: { "content-type": "application/json" } });

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function lookUp(...answers: Array<() => Response>) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const fetchSpy = vi.fn(async () => answers[Math.min(fetchSpy.mock.calls.length, answers.length) - 1]!());
  vi.stubGlobal("fetch", fetchSpy);
  const pending = executeWithTransientRetry(getDirectExecutor("singapore-company-data")!, { company_name: RECORD.uen }, { slug: "singapore-company-data" });
  const settled = pending.then(({ output }) => ({ output }), (error: Error) => ({ error }));
  await vi.advanceTimersByTimeAsync(3000);
  return { ...(await settled) as { output?: Record<string, unknown>; error?: Error }, calls: fetchSpy.mock.calls.length };
}

it("asks the register once more after a 429", async () => {
  const { output, calls } = await lookUp(() => answer(429), () => answer(200, [RECORD]));
  expect(output).toMatchObject({ entity_name: RECORD.entity_name });
  expect(calls).toBe(2);
});

it("asks only once more, and not again after an empty answer", async () => {
  expect(await lookUp(() => answer(429))).toMatchObject({ error: expect.objectContaining({ message: expect.stringContaining("rate-limited") }), calls: 2 });
  expect((await lookUp(() => answer(200))).calls).toBe(1);
});
