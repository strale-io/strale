import { describe, expect, it, vi } from "vitest";
import { Failure } from "../core/failures.js";
import { pricingProblem } from "../core/platform.js";
import { PER_SITE } from "../core/run.js";
import { defineTool, InputError, type Row } from "../core/tool.js";
import { byAddress, run } from "./fake.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tool = (check: (url: string) => Promise<Row>) =>
  defineTool({ name: "test", maxAddresses: 50, concurrency: 5, addressTimeoutMs: 200, options: () => null, check });
const sites = (count: number) => Array.from({ length: count }, (_, i) => `https://site${i}.example/`);

describe("a run", () => {
  it("gives one row for each address and is paid only for those with a result", async () => {
    const { rows, paid, summary } = await run(tool(async (url) => {
      if (url.includes("site1.")) throw new Failure("not_found", "(HTTP 404)");
      return { title: "Found" };
    }), { urls: [...sites(3), "not an address"] });
    expect(rows).toHaveLength(4);
    expect(paid.map((row) => row.input_url).sort()).toEqual(["https://site0.example/", "https://site2.example/"]);
    expect(byAddress(rows)["https://site1.example/"]).toMatchObject({ status: "failed", error_code: "not_found", error_message: "The page does not exist. (HTTP 404)" });
    expect(byAddress(rows)["not an address"]).toMatchObject({ status: "failed", error_code: "invalid_address" });
    expect(summary.message).toBe("2 of 4 addresses checked. 2 failed and were not charged.");
  });

  it("checks a repeated address once, however it is written", async () => {
    const check = vi.fn(async () => ({}));
    const { rows } = await run(tool(check), { urls: ["example.com", "https://example.com/", " https://EXAMPLE.com/#top ", "", { url: "https://example.com" }] });
    expect(check).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(1);
  });

  it("never checks more than the spending limit pays for, and names what it did not start in one go", async () => {
    const check = vi.fn(async () => { await sleep(5); return {}; });
    const { rows, paid, writes, summary } = await run(tool(check), { urls: sites(12) }, { affordable: 3 });
    expect(check).toHaveBeenCalledTimes(3);
    expect(paid).toHaveLength(3);
    expect(rows.filter((row) => row.error_code === "not_started")).toHaveLength(9);
    expect(writes).toBe(4);
    expect(summary.message).toContain("The run reached its spending limit.");
  });

  it("goes on past failed addresses, which use up none of the limit", async () => {
    const { paid } = await run(tool(async (url) => {
      if (/site[0-4]\./.test(url)) throw new Failure("timeout");
      return {};
    }), { urls: sites(12) }, { affordable: 3 });
    expect(paid).toHaveLength(3);
  });

  it("starts nothing it may not finish before the run is stopped", async () => {
    const check = vi.fn(async () => ({}));
    const { rows, summary } = await run(tool(check), { urls: sites(3) }, { endsAt: Date.now() + 1_000 });
    expect(check).not.toHaveBeenCalled();
    expect(rows.every((row) => row.error_code === "not_started")).toBe(true);
    expect(summary.message).toContain("The run reached its time limit.");
  });

  it("gives up on an address after its time and goes on", async () => {
    const { rows } = await run(tool(async (url) => (url.includes("site0.") ? new Promise(() => undefined) : {})), { urls: sites(2) });
    expect(byAddress(rows)["https://site0.example/"]).toMatchObject({ error_code: "timeout" });
    expect(byAddress(rows)["https://site1.example/"]).toMatchObject({ status: "ok" });
  });

  it("visits one site with a few requests at a time", async () => {
    let now = 0;
    let most = 0;
    await run(tool(async (url) => {
      if (!url.includes("busy.")) return {};
      most = Math.max(most, ++now);
      await sleep(5);
      now--;
      return {};
    }), { urls: [...Array.from({ length: 8 }, (_, i) => `https://busy.example/${i}`), ...sites(4)] });
    expect(most).toBe(PER_SITE);
  });

  it("skips the addresses that had their row before the run was moved", async () => {
    const { rows } = await run(tool(async () => ({})), { urls: sites(3) }, { finished: ["https://site0.example/", "https://site1.example/"] });
    expect(rows.map((row) => row.input_url)).toEqual(["https://site2.example/"]);
  });

  it("stops when a row cannot be written", async () => {
    await expect(run(tool(async () => ({})), { urls: sites(3) }, { writeFails: true })).rejects.toThrow("storage is down");
  });

  it("never shows the text of an unexpected error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { rows } = await run(tool(async () => { throw new Error("secret detail"); }), { urls: sites(1) });
    expect(rows[0]).toMatchObject({ error_code: "check_failed" });
    expect(JSON.stringify([rows, log.mock.calls])).not.toContain("secret detail");
    log.mockRestore();
  });

  it.each([
    [{}, '"urls" must be a list'],
    [{ urls: "example.com" }, '"urls" must be a list'],
    [{ urls: [] }, '"urls" is empty'],
    [{ urls: [7] }, "each one a text"],
    [{ urls: sites(51) }, "at most 50"],
  ])("refuses an input it cannot use", async (input, message) => {
    const refused = run(tool(async () => ({})), input);
    await expect(refused).rejects.toBeInstanceOf(InputError);
    await expect(refused).rejects.toThrow(message);
  });
});

describe("the prices of an Actor", () => {
  it("must not charge for failed rows, and must have the event the tools use", () => {
    expect(pricingProblem({ isPayPerEvent: false, perEventPrices: {} })).toBeNull();
    expect(pricingProblem({ isPayPerEvent: true, perEventPrices: { "address-checked": 1, "apify-actor-start": 1 } })).toBeNull();
    expect(pricingProblem({ isPayPerEvent: true, perEventPrices: { "address-checked": 1, "apify-default-dataset-item": 1 } })).toContain("charges for every row");
    expect(pricingProblem({ isPayPerEvent: true, perEventPrices: { "apify-actor-start": 1 } })).toContain('no "address-checked" event');
  });
});
