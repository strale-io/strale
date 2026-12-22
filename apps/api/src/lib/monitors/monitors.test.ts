/**
 * Unit tests for paid recurring monitors (DEC-20261220-B layer 2). The money
 * invariants against a real wallet are in monitors.integration.test.ts; these
 * run in every lane and pin the pure decisions and the bind shape.
 */
import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { SQL } from "drizzle-orm";

vi.mock("../../db/index.js", () => ({ getDb: () => { throw new Error("no db in unit tests"); } }));

const { changedFields, monitorableTool, monitorableSlugs, runIdempotencyKey, MIN_INTERVAL_SECONDS } = await import("./config.js");
const { dispositionFor, claimNextDueRun, finishRun } = await import("./runner.js");
const { alertBody } = await import("./alerts.js");

function res(httpStatus: number, body: Record<string, unknown>) {
  return { httpStatus, body };
}

describe("what a /v1/do answer means for a run", () => {
  it("bills only a completed call, at the price it reports", () => {
    const ok = dispositionFor(res(200, { result: { status: "completed", price_cents: 5, transaction_id: "t1", output: { status: "up" } } }));
    expect(ok).toMatchObject({ state: "completed", billedCents: 5, transactionId: "t1", pause: null });
    expect(ok.output).toEqual({ status: "up" });
  });

  it("reads an idempotent replay's top-level shape the same way", () => {
    expect(dispositionFor(res(200, { status: "completed", price_cents: 5, transaction_id: "t1", output: {} })))
      .toMatchObject({ state: "completed", billedCents: 5 });
    expect(dispositionFor(res(200, { status: "failed", price_cents: 5, transaction_id: "t1" })))
      .toMatchObject({ state: "failed", billedCents: 0 });
  });

  it.each([
    [500, "execution_failed", "failed", null],
    [503, "timeout_exceeded", "failed", null],
    [402, "insufficient_balance", "skipped", "insufficient_balance"],
    [402, "budget_exceeded", "skipped", "price_changed"],
    [401, "unauthorized", "skipped", "api_key_revoked"],
    [429, "key_total_cap_exceeded", "skipped", "key_total_cap_reached"],
    [404, "no_matching_capability", "skipped", "capability_unavailable"],
    [400, "invalid_request", "skipped", "invalid_input"],
    [429, "spend_cap_exceeded", "skipped", null],
    [429, "rate_limited", "skipped", null],
    [503, "capability_unavailable", "skipped", null],
  ])("HTTP %i %s → %s, pause %s, never billed", (status, code, state, pause) => {
    const d = dispositionFor(res(status, { error_code: code, message: "x", details: {} }));
    expect(d.state).toBe(state);
    expect(d.pause).toBe(pause);
    expect(d.billedCents).toBe(0);
  });

  it("leaves a call still running elsewhere for recovery", () => {
    expect(dispositionFor(res(409, { error_code: "request_in_progress" })).state).toBeNull();
  });
});

describe("change detection", () => {
  it("treats the first run as the baseline", () => {
    expect(changedFields(null, { status: "up" })).toEqual([]);
  });
  it("names only the fields that differ", () => {
    expect(changedFields({ status: "up", status_code: 200 }, { status: "down", status_code: 200 })).toEqual(["status"]);
  });
  it("ignores order in list-valued fields", () => {
    const t = monitorableTool("tech-stack-detect")!;
    const a = t.watch({ technologies: [{ name: "React" }, { name: "Nginx" }] });
    const b = t.watch({ technologies: [{ name: "Nginx" }, { name: "React" }] });
    expect(changedFields(a, b)).toEqual([]);
  });
});

describe("what can be monitored", () => {
  it("lists paid web tools only, none hourly-or-faster below the floor", () => {
    const slugs = monitorableSlugs();
    expect(slugs).toContain("uptime-check");
    expect(slugs).not.toContain("page-speed-test"); // Google PSI terms check still pending
    expect(slugs).not.toContain("dns-lookup"); // free tool
    for (const s of slugs) expect(monitorableTool(s)!.minIntervalSeconds).toBeGreaterThanOrEqual(MIN_INTERVAL_SECONDS);
  });

  it("gives two slots in the same second different idempotency keys", () => {
    expect(runIdempotencyKey("m", "1797970826151000")).not.toBe(runIdempotencyKey("m", "1797970826229477"));
  });
});

describe("alerts carry no output", () => {
  it("sends ids, the event and changed field names, never values", () => {
    const body = JSON.parse(alertBody({
      run_id: "r", monitor_id: "m", user_id: "u", url: "https://x.test", attempts: 1, event: "monitor.changed",
      capability_slug: "uptime-check", scheduled_for: "2026-12-22T10:00:00Z", outcome: "ok",
      changed_fields: ["status"], pause_reason: null,
    }));
    expect(body).toEqual({
      event: "monitor.changed", monitor_id: "m", run_id: "r", capability_slug: "uptime-check",
      scheduled_for: "2026-12-22T10:00:00Z", changed_fields: ["status"], pause_reason: null,
      poll_url: "/v1/monitors/m/runs",
    });
  });
});

// DEC-20260504-A: no Date or Buffer may reach a sql`` bind (PR #43).
describe("bind shape of the scheduler's writes", () => {
  function fakeDb(rowsFor: (text: string) => unknown[]) {
    const executed: SQL[] = [];
    const text = (q: SQL): string =>
      q.queryChunks.map((c) => (c instanceof SQL ? text(c) : c && typeof c === "object" && "value" in c ? (c as { value: string[] }).value.join("") : "?")).join("");
    const tx = { execute: async (q: SQL) => { executed.push(q); return rowsFor(text(q)); } };
    const db = { ...tx, transaction: async (cb: (t: typeof tx) => unknown) => cb(tx) };
    return { db: db as never, executed };
  }
  function params(executed: SQL[]): unknown[] {
    const out: unknown[] = [];
    const collect = (q: unknown) => {
      if (q instanceof SQL) q.queryChunks.forEach(collect);
      else if (!(q && typeof q === "object" && "value" in (q as object))) out.push(q);
    };
    executed.forEach(collect);
    return out;
  }
  const due = {
    id: "00000000-0000-4000-8000-000000000001", user_id: "00000000-0000-4000-8000-000000000002", api_key_id: null,
    capability_slug: "uptime-check", inputs: { url: "https://x.test" }, max_price_cents: 2, monthly_cap_cents: 100,
    webhook_url: "https://hooks.x.test", slot_iso: "2026-12-22T10:00:00.000000Z", slot_micros: "1797933600000000",
  };

  it("claim, cap skip and finish bind only strings, numbers and null", async () => {
    for (const spent of ["0", "100"]) {
      const { db, executed } = fakeDb((t) =>
        t.includes("FROM monitors") && t.includes("FOR UPDATE SKIP LOCKED") ? [due]
          : t.includes("SUM(") ? [{ spent }]
          : t.includes("RETURNING id") ? [{ id: "run-1" }]
          : []);
      const claim = await claimNextDueRun(db, ["00000000-0000-4000-8000-000000000009"]);
      expect(claim.kind).toBe(spent === "0" ? "claimed" : "cap_reached");
      await finishRun(db, { runId: "run-1", monitorId: due.id, capabilitySlug: "uptime-check" }, {
        state: "completed", outcome: "ok", billedCents: 2, pause: "insufficient_balance",
        output: { status: "up", status_code: 200 }, transactionId: "t1",
      }, 200);
      const p = params(executed);
      expect(p.length).toBeGreaterThan(5);
      for (const v of p) {
        expect(v instanceof Date).toBe(false);
        expect(Buffer.isBuffer(v)).toBe(false);
        expect(v === null || ["string", "number"].includes(typeof v)).toBe(true);
      }
    }
  });
});

describe("dark launch", () => {
  it("answers 404 on every monitor route while the switch is off", async () => {
    const { monitorsRoute } = await import("../../routes/monitors.js");
    const app = new Hono();
    app.route("/v1", monitorsRoute);
    delete process.env.STRALE_MONITORS_ENABLED;
    for (const [method, path] of [["GET", "/v1/monitors"], ["POST", "/v1/monitors"], ["GET", "/v1/monitors/x/runs"], ["DELETE", "/v1/monitors/x"]]) {
      expect((await app.request(path, { method })).status).toBe(404);
    }
  });

  it("does not start the scheduler while the switch is off", async () => {
    const { startPaidMonitors } = await import("../../jobs/paid-monitors.js");
    delete process.env.STRALE_MONITORS_ENABLED;
    expect(startPaidMonitors()).toBe(false);
  });
});
