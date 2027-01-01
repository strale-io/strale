import { describe, expect, it } from "vitest";
import { paymentSource, signupSourceName, summarizePayerWeek, type SourceSignals } from "./payer-sources.js";

const FROM = new Date("2026-12-07T00:00:00.000Z");
const TO = new Date("2026-12-13T23:59:59.999Z");
const call = (actorKey: string | null, cents: number, signals: SourceSignals, funding: "x402" | "funded_account" | "trial_only" = "x402", cashCents = cents) =>
  ({ actorKey, wk: "2026-12-07", funding, cents, cashCents, group: JSON.stringify(signals) });
const week = (over: Partial<Parameters<typeof summarizePayerWeek>[0]> = {}) =>
  summarizePayerWeek({ from: FROM, to: TO, calls: [], priorPayers: new Set(), signups: [], attempts: [], ...over });

describe("naming a source", () => {
  it.each<[SourceSignals, "x402" | "account", string]>([
    [{ client: "strale-mcp", src: "claude-connector" }, "account", "Claude connector"],
    [{ client: "strale-mcp", src: "smithery" }, "account", "MCP (smithery)"],
    [{ client: "strale-mcp", src: "mcp-company-check" }, "account", "MCP (mcp-company-check)"],
    [{ client: "strale-mcp" }, "account", "MCP (listing not recorded)"],
    [{ client: "composio-strale", signup: "npm-readme" }, "account", "Composio"],
    [{ client: "n8n-nodes-strale" }, "account", "n8n"],
    [{ client: "strale-a2a" }, "account", "A2A"],
    [{ client: "clay-template", src: "clay-template" }, "account", "Clay template"],
    [{ src: "clay-template" }, "account", "Clay template"],
    [{ src: "context7", signup: "github" }, "account", "Direct API (context7)"],
    [{ src: "npm-readme" }, "account", "Direct API (npm-readme)"],
    [{ referer_host: "n8n.acme.com" }, "account", "n8n"],
    [{ referer_host: "strale.io", signup: "github" }, "account", "Direct API (sign-up: github)"],
    [{ signup: "search-engine" }, "account", "Direct API (sign-up: search-engine)"],
    [{}, "account", "Direct API (sign-up: not recorded)"],
    [{ src: "x402scan" }, "x402", "x402 (x402scan)"],
    [{ referer_host: "www.agentcash.dev" }, "x402", "x402 (agentcash)"],
    [{ agent: "x402-axios" }, "x402", "x402 (directory unknown, client x402-axios)"],
    [{ agent: "mozilla" }, "x402", "x402 (directory unknown, client browser)"],
    [{ referer_host: "api.strale.io" }, "x402", "x402 (directory and client unknown)"],
    [{ agent: "reqwest" }, "x402", "x402 (directory and client unknown)"],
    [{}, "x402", "x402 (directory and client unknown)"],
  ])("%j over %s is %s", (signals, rail, name) => expect(paymentSource(signals, rail)).toBe(name));

  it("never repeats text a caller wrote", () => {
    const text = "jane-doe-acme";
    for (const rail of ["x402", "account"] as const) {
      expect(paymentSource({ client: text, src: text, referer_host: `${text}.example`, agent: text, signup: text }, rail)).not.toContain(text);
    }
    expect(paymentSource({ src: text }, "x402")).toBe("x402 (other tag)");
    expect(paymentSource({ client: "constructor" }, "x402")).toBe("x402 (directory and client unknown)");
    expect(signupSourceName(text)).toBe("other tag");
  });
});

describe("counting a week", () => {
  it("splits payers into new and repeat, and leaves the largest payer out of the second total", () => {
    const w = week({
      priorPayers: new Set(["x402:v1:old"]),
      calls: [
        call("x402:v1:old", 600, { src: "x402scan" }),
        call("x402:v1:new", 300, { agent: "axios" }),
        call("user:v1:acc", 200, { client: "composio-strale", signup: "x" }, "funded_account", 100),
        call("user:v1:trial", 150, { signup: "x" }, "trial_only", 0),
        call(null, 50, {}),
      ],
    });
    expect(w).toMatchObject({
      cash_cents: 1050, billed_cents: 1300, cash_without_top_cents: 450, unattributed_cents: 50,
      payers: 3, new_payers: 2, returning_payers: 1, returning_cents: 600,
    });
    expect(w.top_share).toBeCloseTo(600 / 1050, 6);
    expect(w.sources.reduce((a, r) => a + r.cents, 0)).toBe(w.cash_cents);
    // Welcome credit alone makes nobody a buyer.
    expect(w.signup_sources).toEqual([{ source: "x", signups: 0, payers: 1, cents: 100 }]);
  });

  it("keeps the source rows equal to the total when a payer's cash splits into part cents", () => {
    const w = week({ calls: [1, 2, 3].map((n) => call("user:v1:a", 10, { client: ["strale-cli", "strale-mcp", "strale-a2a"][n - 1] }, "funded_account", 10 / 3)) });
    expect(w.cash_cents).toBe(10);
    expect(w.sources.map((r) => r.cents).sort()).toEqual([3, 3, 4]);
  });

  it("counts a payer once in the total and once in each source used", () => {
    const w = week({ calls: [call("x402:v1:a", 10, { src: "x402scan" }), call("x402:v1:a", 20, { src: "bazaar" })] });
    expect(w.payers).toBe(1);
    expect(w.sources.map((r) => [r.source, r.payers])).toEqual([["x402 (bazaar)", 1], ["x402 (x402scan)", 1]]);
  });

  it("says who is new only when the history is long enough", () => {
    const w = week({ priorPayers: null, calls: [call("x402:v1:a", 10, {})] });
    expect(w).toMatchObject({ payers: 1, new_payers: null, returning_payers: null, returning_cents: null });
    expect(w.sources[0]!.new_payers).toBeNull();
  });

  it("blames us for our failures only, and keeps unrecognised causes apart", () => {
    const w = week({ attempts: [
      { status: "completed", error: null, n: 90 },
      { status: "failed", error: "Request timed out after 30000ms", n: 6 },
      { status: "failed", error: "401 invalid x-api-key", n: 2 },
      { status: "failed", error: "Missing required field: iban", n: 3 },
      { status: "failed", error: "zzz something nobody has seen", n: 1 },
    ] });
    expect(w).toMatchObject({ attempts: 102, failed_our_side: 8, failed_unclassified: 1 });
  });

  it("has no largest payer in an empty week", () => {
    expect(week()).toMatchObject({ cash_cents: 0, cash_without_top_cents: 0, payers: 0, top_share: null, sources: [] });
  });
});
