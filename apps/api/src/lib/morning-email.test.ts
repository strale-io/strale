import { describe, expect, it } from "vitest";
import { renderNeedsYou, renderOutageBlock, loadNeedsYou, collectMorningExtras } from "./morning-email.js";
import { renderBusinessSummary, type BusinessSummary } from "./business-summary.js";
import { renderOutageSections, type DependencyOutageSummary } from "./external-outage-digest.js";

const outage: DependencyOutageSummary = {
  dependency: "x", displayName: "Example registry", outages: 2, downMinutes: 90, longestMinutes: 60,
  stillDown: true, downSince: new Date("2026-12-21T05:00:00Z"), downSinceIsLowerBound: false,
} as DependencyOutageSummary;

const period = { from: "2026-12-20T00:00:00Z", to: "2026-12-21T00:00:00Z", revenue_cents: 120, payers: 1, top_share: 1, other_identified_payers_cents: 0, unattributed_cents: 0, repeat_payers: 0, repeat_payer_revenue_cents: 0, identity_status: "ok" };
const summary = {
  report_day: "2026-12-21", daily: period, last_completed_week: period, completed_weeks: [], growth: { kind: "not_comparable" },
  daily_activity: { completed_paid_calls: 1, failed_priced_attempts: 0, settled_x402_calls: 0, settled_x402_revenue_cents: 0, anonymous_free_calls: 0, anonymous_free_ip_hashes: 0 },
  top_tools: [], failures_7d: { from: "2026-12-14T00:00:00Z", to: "2026-12-21T00:00:00Z", failed: 0, completed: 1, by_class: {}, tools: [] },
} as unknown as BusinessSummary;

describe("morning email", () => {
  it("says so when nothing needs Petter", () => {
    expect(renderNeedsYou([])).toContain("Nothing needs you today");
  });
  it("lists founder alerts and escalations", () => {
    const html = renderNeedsYou([
      { kind: "founder", subject: "Vendor balance low", at: "2026-12-21T05:00:00Z" },
      { kind: "escalated", subject: "Queue stuck <b>", at: "2026-12-21T05:00:00Z" },
    ]);
    expect(html).toContain("Vendor balance low");
    expect(html).toContain("no session fixed it");
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("Nothing needs you");
  });
  it("puts revenue first, then needs-you, then outside sources, in one email", () => {
    const extras = { needsYou: [{ kind: "founder" as const, subject: "Vendor balance low", at: "x" }], outageHtml: renderOutageSections([outage]), outageCount: 1 };
    const { subject, html } = renderBusinessSummary(summary, extras);
    expect(subject).toMatch(/1 needs you$/);
    const a = html.indexOf("Previous complete day"), b = html.indexOf("Needs you"), c = html.indexOf("Outside data sources");
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(html).toContain("Example registry");
  });
  it("without extras (ALERT_EMAIL_MODE=all) the summary is unchanged", () => {
    const { subject, html } = renderBusinessSummary(summary, null);
    expect(html).not.toContain("Needs you");
    expect(html).not.toContain("Outside data sources");
    expect(subject).not.toMatch(/need/);
  });
  it("no outages: no outside-sources block", () => {
    expect(renderOutageBlock({ needsYou: [], outageHtml: "", outageCount: 0 })).toBe("");
  });
  it("reads founder alerts and escalations from the ledger, deduplicated", async () => {
    let sqlText = "";
    const db = { execute: async (q: { queryChunks?: unknown[] }) => { sqlText = JSON.stringify(q.queryChunks); return [
      { event_type: "alert_sent", subject: "A", created_at: "2026-12-21T05:00:00Z" },
      { event_type: "alert_sent", subject: "A", created_at: "2026-12-21T04:00:00Z" },
      { event_type: "alert_escalated", subject: "B", created_at: "2026-12-21T03:00:00Z" },
    ]; } } as any;
    const items = await loadNeedsYou(new Date("2026-12-21T06:00:00Z"), db);
    expect(items.map((i) => `${i.kind}:${i.subject}`)).toEqual(["founder:A", "escalated:B"]);
    expect(sqlText).toContain("founder");
    expect(sqlText).toContain("alert_escalated");
  });
  it("collects nothing in ALERT_EMAIL_MODE=all", async () => {
    process.env.ALERT_EMAIL_MODE = "all";
    try { expect(await collectMorningExtras(new Date())).toBeNull(); } finally { delete process.env.ALERT_EMAIL_MODE; }
  });
});
