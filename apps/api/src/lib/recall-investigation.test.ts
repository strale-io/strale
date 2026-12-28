import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getExecutor } from "../capabilities/index.js";
import "../capabilities/us-product-recall-search.js";
import { resetRegister } from "../capabilities/lib/cpsc-register.js";

/** The least register that is accepted, 30 recalls of it from January 2026. */
const upstream = Array.from({ length: 10_100 }, (_, i) => ({
  RecallID: i + 1, RecallDate: i < 30 ? "2026-01-15T00:00:00" : ["1990", "2005", "2012", "2020"][i % 4] + "-01-01T00:00:00", LastPublishDate: new Date().toISOString(),
  Title: `Synthetic Recalls Test Product ${i + 1}`, Manufacturers: [{ Name: "Synthetic Manufacturer Inc." }], Retailers: [{ Name: "Stores nationwide" }],
  Hazards: [{ Name: "Test hazard" }], Products: [{ Name: "Test product" }],
}));
const register = (url: unknown) => {
  const { RecallDateStart: from, RecallDateEnd: to = "9999" } = Object.fromEntries(new URL(String(url)).searchParams);
  return new Response(JSON.stringify(upstream.filter((r) => r.RecallDate >= from && r.RecallDate <= to)));
};
// The tool lets a caller go after 11 seconds. That clock stands still here, so a busy machine fails no test.
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); resetRegister(); });
afterEach(() => { resetRegister(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("recall search applies every filter and caps the mapped response after reading the upstream body", async () => {
  const fetcher = vi.fn(async (url: unknown) => register(url));
  vi.stubGlobal("fetch", fetcher);
  const search = getExecutor("us-product-recall-search")!;
  const result = await search({ query: "test", manufacturer: "Synthetic manufacturer", date_from: "2026-01-01", date_to: "2026-01-31" });
  expect(fetcher.mock.calls.every(([url]) => new URL(String(url)).origin === "https://www.saferproducts.gov")).toBe(true);
  expect(result.output.result_count).toBe(25);
  expect(result.output.recalls).toHaveLength(25);
  // The 25-row cap is stated, not passed off as the count.
  expect(result.output).toMatchObject({ total_matches: 30, truncated: true });
  expect((result.output.recalls as any[])[24]).toMatchObject({ recall_id: 6, hazard: "Test hazard" });
  expect((await search({ query: "other", manufacturer: "Synthetic manufacturer" })).output.total_matches).toBe(0);
  expect((await search({ query: "test", manufacturer: "Another manufacturer" })).output.total_matches).toBe(0);
});

it("recall upstream timeouts and HTTP errors remain failures rather than empty successful searches", async () => {
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  const fetcher = vi.fn<(url: unknown) => Promise<Response>>().mockRejectedValue(timeout);
  vi.stubGlobal("fetch", fetcher);
  const execute = getExecutor("us-product-recall-search")!;
  await expect(execute({ query: "test" })).rejects.toThrow("Upstream unavailable: CPSC Recalls API: timeout");
  fetcher.mockImplementation(async () => new Response("Unavailable", { status: 503 }));
  await expect(execute({ query: "test" })).rejects.toThrow("HTTP 503");
  // An empty reply is no register, and so no answer either.
  fetcher.mockImplementation(async () => new Response("[]"));
  await expect(execute({ query: "test" })).rejects.toThrow("Upstream unavailable");
  fetcher.mockImplementation(async (url) => register(url));
  expect((await execute({ query: "no-matching-title" })).output).toMatchObject({ result_count: 0, recalls: [] });
  const asked = fetcher.mock.calls.length;
  await expect(execute({})).rejects.toThrow("required");
  await expect(execute({ query: "test", date_from: "yesterday" })).rejects.toThrow("ISO date");
  expect(fetcher).toHaveBeenCalledTimes(asked);
});
