/**
 * Pins who each alert is for (docs/operations/alert-routing.md). A call site that
 * loses its flag silently changes where Petter's email goes, so the flags are
 * asserted against the source. Fails if the flag is removed.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/** The alertOnce/sendAlert call that contains `marker`, from its opening to the marker's end. */
function callAround(src: string, marker: string): string {
  const at = src.indexOf(marker);
  expect(at, `marker not found: ${marker}`).toBeGreaterThan(-1);
  const start = Math.max(src.lastIndexOf("alertOnce(", at), src.lastIndexOf("sendAlert(", at));
  expect(start, `no call before: ${marker}`).toBeGreaterThan(-1);
  return src.slice(start, at + marker.length + 400);
}

const FOUNDER: Array<[string, string]> = [
  ["lib/anthropic-client.ts", "Anthropic API credit balance exhausted"],
  ["lib/vendor-control-tower.ts", "account is ${assessment.status}"],
  ["routes/dispute.ts", "disputeRoute"],
  ["routes/webhook.ts", "closed account"],
  ["routes/webhook.ts", "Card payment disputed"],
  // A dead API cannot escalate a bus post, so the startup page always emails.
  ["index.ts", "API failed to start"],
  ["jobs/invariant-checker.ts", "Capability auto-deactivated"],
];
const BUS_ONLY: Array<[string, string]> = [
  ["capabilities/guarded-executor.ts", "our own test harness using a vendor allowance"],
  ["jobs/revenue-heartbeat.ts", "customer-data boundary"],
  ["jobs/invariant-checker.ts", "a repair for a session"],
];

describe("alert audience classification", () => {
  it.each(FOUNDER)("%s: %s is founder-only", (file, marker) => {
    const src = read(file);
    expect(src).toContain(marker.startsWith("disputeRoute") ? "audience: \"founder\"" : marker);
    expect(src).toMatch(/audience: "founder"/);
    if (marker === "API failed to start" || marker === "Capability auto-deactivated") {
      const at = src.indexOf(marker);
      expect(src.slice(at, at + 1200)).toMatch(/audience: "founder"/);
    }
  });
  it.each(BUS_ONLY)("%s: %s is bus-only", (file, marker) => {
    expect(callAround(read(file), marker) + read(file).slice(read(file).indexOf(marker) - 300, read(file).indexOf(marker))).toMatch(/busOnly: true/);
  });
  it("only the hard stop of the budget alerts can still reach email", () => {
    const src = read("capabilities/guarded-executor.ts");
    expect(src.match(/busOnly: true/g)?.length).toBe(1);
  });
});
