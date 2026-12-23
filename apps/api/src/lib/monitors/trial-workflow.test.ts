/** The monitors-trial workflow and its client: what may reach a public Actions log. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain Node workflow script; the transport is injected here
import { describeSummary, runTrial } from "../../../../../.github/scripts/monitors-trial.mjs";

const ID = "0f0e0d0c-1111-4222-8333-444455556666";
const summary = () => ({
  state: "running", switch_on: true, ends_at: "2026-12-31T10:00:00Z", slots_due: 5, slots_missing: 0, runs: 5, runs_in_progress: 0,
  outcomes: { ok: 4, monthly_cap_reached: 1 }, charged_twice: 0, charges_without_run: 0, billed_cents: 12, debited_cents: 12, cap_cents: 500,
  alerts: { changed_delivered: 3 }, reconciles: true,
  monitors: [{ tool: "url-health-check", status: "paused", pause_reason: "monthly_cap_reached", slots_due: 5, slots_missing: 0, runs: 5, changes: 3, billed_cents: 12 }],
});

async function run(action: string, answer: { http: number; body: unknown }, secretLength = 40) {
  const printed: string[] = [];
  const sent: unknown[] = [];
  const code = await runTrial({ action, secretLength }, async (...args: unknown[]) => { sent.push(args); return answer; }, (t: string) => printed.push(t));
  return { code, text: printed.join("\n"), sent };
}

describe("monitors-trial client", () => {
  it("sends the one chosen action and prints the counts, with times in Sweden", async () => {
    const r = await run("start", { http: 200, body: { created: ["uptime-check"], already_there: [], not_created: [], summary: summary() } });
    expect(r.code).toBe(0);
    expect(r.sent).toEqual([["POST", "/v1/internal/monitors-trial", { action: "start" }]]);
    expect(r.text).toContain("Created: uptime-check");
    expect(r.text).toContain("12 of at most 500");
    expect(r.text).toContain("2026-12-31 11:00 (Swedish time)");
    expect(r.text).toContain("| url-health-check | paused | monthly_cap_reached | 5 | 0 | 5 | 3 | 12 |");
  });

  it("never prints an unexpected value: an id, an address, a key or a new field", async () => {
    const leaky = [ID, "someone@example.test", "sk_live_0123456789abcdef", ID.replace(/-/g, "")];
    for (const leak of leaky) {
      const s = summary() as unknown as Record<string, unknown>;
      const text = describeSummary({
        ...s, state: leak, ends_at: leak, runs: leak, balance_cents: 987_654, account_id: leak, outcomes: { [leak]: 1, ok: leak },
        alerts: { [leak]: 2 }, monitors: [{ ...summary().monitors[0], tool: leak, pause_reason: leak, id: leak }],
      });
      const started = await run("start", { http: 200, body: { created: [leak], already_there: [leak], not_created: [{ tool: leak, reason: leak }], summary: s, account_id: leak } });
      const refused = await run("stop", { http: 409, body: { error: { code: leak, message: leak } } });
      expect(started.code).toBe(1);
      expect(refused.code).toBe(1);
      for (const out of [text, started.text, refused.text]) {
        expect(out).not.toContain(leak);
        expect(out).not.toContain("987");
      }
    }
  });

  it("explains a refusal in its own words, and fails the run", async () => {
    const r = await run("start", { http: 409, body: { error: { code: "balance_too_low", message: `balance 12 for ${ID}` } } });
    expect(r.code).toBe(1);
    expect(r.text).toContain("does not cover the trial's limit");
    expect(r.text).not.toContain(ID);
  });

  it("sends nothing for another action or without a real secret", async () => {
    for (const r of [await run("resume", { http: 200, body: {} }), await run("start", { http: 200, body: {} }, 8)]) {
      expect(r.code).toBe(1);
      expect(r.sent).toEqual([]);
    }
  });
});

describe("monitors-trial workflow", () => {
  const yml = readFileSync(resolve(import.meta.dirname, "../../../../../.github/workflows/monitors-trial.yml"), "utf8");
  it("starts only by hand, from main, behind the approval, with a choice as its one input", () => {
    expect(yml).toMatch(/^on:\n {2}workflow_dispatch:\n {4}inputs:\n {6}action:\n/m);
    expect(yml).not.toMatch(/schedule:|push:|pull_request|type: string|upload-artifact/);
    expect(yml).toContain("options: [status, start, stop]");
    expect(yml).toContain("if: github.ref == 'refs/heads/main'");
    expect(yml).toContain("environment: production-onboarding");
    expect(yml).toMatch(/permissions:\n {2}contents: read\n/);
    // The input reaches the script as data, never as shell text.
    expect(yml.split("run: ")[1]).toBe("node .github/scripts/monitors-trial.mjs\n");
  });
});
