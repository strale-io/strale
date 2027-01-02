/**
 * Unit tests for paid recurring monitors (DEC-20261220-B layer 2). The money
 * invariants against a real wallet are in monitors.integration.test.ts; these
 * run in every lane and pin the pure decisions and the bind shape.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { SQL } from "drizzle-orm";

vi.mock("../../db/index.js", () => ({ getDb: () => { throw new Error("no db in unit tests"); } }));

const { changedFields, monitorableTool, monitorableSlugs, monitorsLaunched, monitorInternalAccountIds, monitorsMode, runIdempotencyKey, MIN_INTERVAL_SECONDS } = await import("./config.js");
const { dispositionFor, claimNextDueRun, finishRun } = await import("./runner.js");
const { alertBody, deliverDueAlerts } = await import("./alerts.js");
const { updateMonitor } = await import("./update.js");
const { capBelowPriceProblem, capProblem, inputsProblem, intervalProblem, nameProblem } = await import("./validate.js");

/** The SQL text of a drizzle statement, with "?" for each bound value. */
function sqlText(q: SQL): string {
  return q.queryChunks.map((c) => (c instanceof SQL ? sqlText(c) : c && typeof c === "object" && "value" in c ? (c as { value: string[] }).value.join("") : "?")).join("");
}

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

  it.each([[409, "request_in_progress"], [500, "internal_error"], [500, "transaction_finalization_failed"]])(
    "HTTP %i %s does not say what the call cost, so recovery reads it", (status, code) => {
      expect(dispositionFor(res(status, { error_code: code })).state).toBeNull();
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

  describe("keyword-rank-batch, one result per keyword", () => {
    const tool = monitorableTool("keyword-rank-batch")!;
    const row = (keyword: string, position: number | null, url: string | null) =>
      ({ keyword, found: position !== null, position, url, title: `title ${Math.random()}`, snippet: "x" });
    const base = tool.watch({ results: [row("shoes", 3, "https://a.test/s"), row("boots", 7, "https://a.test/b"), row("hats", null, null)] });

    it("does not count a new keyword order, title or snippet as a change", () => {
      const reordered = tool.watch({ results: [row("hats", null, null), row("boots", 7, "https://a.test/b"), row("shoes", 3, "https://a.test/s")] });
      expect(changedFields(base, reordered)).toEqual([]);
    });
    it("sees two keywords trading places, which a list of positions alone would miss", () => {
      const swapped = tool.watch({ results: [row("boots", 3, "https://a.test/b"), row("shoes", 7, "https://a.test/s"), row("hats", null, null)] });
      expect(changedFields(base, swapped)).toEqual(["position"]);
    });
    it("names found, position and url when a keyword starts to rank", () => {
      const ranked = tool.watch({ results: [row("shoes", 3, "https://a.test/s"), row("boots", 7, "https://a.test/b"), row("hats", 9, "https://a.test/h")] });
      expect(changedFields(base, ranked)).toEqual(["found", "position", "url"]);
    });
    it("keeps keywords out of the field names, which alerts carry", () => {
      expect(Object.keys(base).sort()).toEqual(["found", "position", "url"]);
    });
    it("runs at most hourly, like keyword-rank-check", () => {
      expect(tool.minIntervalSeconds).toBe(3600);
      expect(monitorableSlugs()).toContain("keyword-rank-batch");
    });
  });
});

describe("what can be monitored", () => {
  it("lists paid web tools only, none hourly-or-faster below the floor", () => {
    const slugs = monitorableSlugs();
    expect(slugs).toContain("uptime-check");
    expect(slugs).not.toContain("page-speed-test"); // not planned as a monitor yet: each run holds a browser for up to 50 seconds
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
    const tx = { execute: async (q: SQL) => { executed.push(q); return rowsFor(sqlText(q)); } };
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

  it("a settings change binds only strings, numbers and null, and never writes the agreed price", async () => {
    // drizzle's own builder; its SQL is captured before it would reach Postgres.
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { sql } = await import("drizzle-orm");
    const sent: Array<{ query: string; params: unknown[] }> = [];
    const client = {
      options: { parsers: {}, serializers: {} },
      unsafe: (query: string, params: unknown[]) => {
        sent.push({ query, params });
        return Object.assign(Promise.resolve([]), { values: async () => [] });
      },
    };
    const real = drizzle(client as never);
    const db = Object.assign(Object.create(real), { transaction: async (cb: (tx: typeof real) => unknown) => cb(real) });
    await updateMonitor(due.id, sql`true`, { intervalSeconds: 7200, monthlyCapCents: 5, webhookUrl: null, name: "n" }, db as never);
    expect(sent).toHaveLength(1); // no row came back, so nothing else was written
    expect(sent[0]!.query).toMatch(/^update "monitors" set/);
    expect(sent[0]!.query.split("where")[0]).not.toContain("max_price_cents");
    expect(sent[0]!.params.length).toBeGreaterThan(5);
    for (const v of sent[0]!.params) expect(v === null || ["string", "number"].includes(typeof v)).toBe(true);
  });
});

describe("the launch switch", () => {
  afterEach(() => { delete process.env.STRALE_MONITORS_ENABLED; });
  const setSwitch = (value: string | undefined) => {
    if (value === undefined) delete process.env.STRALE_MONITORS_ENABLED;
    else process.env.STRALE_MONITORS_ENABLED = value;
  };

  const A = "00000000-0000-4000-8000-00000000000a";
  const B = "00000000-0000-4000-8000-00000000000b";

  it.each([
    ["true", "on"], [`internal:${A}`, "internal"], [`internal:${A},${B}`, "internal"], [`internal: ${A.toUpperCase()} , ${B}`, "internal"],
    [undefined, "off"], ["", "off"], ["false", "off"], ["TRUE", "off"], ["1", "off"],
    // No list, or one that does not parse whole, lets nobody in.
    ["internal", "off"], ["internal:", "off"], ["internal:,", "off"], [`internal:${A},`, "off"], [`internal:${A},nonsense`, "off"],
    [`internal:${A} ${B}`, "off"], ["internal:ops@strale.io", "off"], [`Internal:${A}`, "off"], [A, "off"], [`internal${A}`, "off"],
  ])("%s means %s, and only \"true\" is launched", (value, mode) => {
    setSwitch(value);
    expect(monitorsMode()).toBe(mode);
    expect(monitorsLaunched()).toBe(mode === "on");
  });

  it("lists the accounts let in, in the database's own spelling, and nobody otherwise", () => {
    setSwitch(`internal:${A.toUpperCase()}, ${B}`);
    expect(monitorInternalAccountIds()).toEqual([A, B]);
    for (const value of ["true", "internal", `internal:${A},x`, undefined]) {
      setSwitch(value);
      expect(monitorInternalAccountIds()).toEqual([]);
    }
  });

  /** The statements a claim and an alert send put to the database. */
  async function claimStatements(): Promise<string[]> {
    const texts: string[] = [];
    const tx = { execute: async (q: SQL) => { texts.push(sqlText(q)); return []; } };
    const db = { ...tx, transaction: async (cb: (t: typeof tx) => unknown) => cb(tx) } as never;
    await claimNextDueRun(db);
    await deliverDueAlerts(db);
    expect(texts).toHaveLength(3); // a run's claim, the expiry of old alerts, an alert's claim
    return texts;
  }

  it("claims runs and alerts only for the listed accounts in internal mode", async () => {
    setSwitch(`internal:${A},${B}`);
    for (const t of await claimStatements()) expect(t).toMatch(/user_id IN \(\?::uuid, \?::uuid\)/);
  });

  it.each(["internal", undefined, "nonsense"])("claims nothing for anybody when it is %s", async (value) => {
    setSwitch(value);
    for (const t of await claimStatements()) expect(t).toMatch(/AND false/);
  });

  it("claims for every account once launched", async () => {
    setSwitch("true");
    for (const t of await claimStatements()) expect(t).not.toMatch(/user_id IN|AND false/);
  });
});

describe("the settings create and change share", () => {
  it("holds the interval to the tool's own minimum", () => {
    const whois = monitorableTool("whois-lookup");
    expect(intervalProblem(3600, monitorableTool("uptime-check"))).toBeNull();
    expect(intervalProblem(3600, whois)).toContain("86400");
    expect(intervalProblem(86_400, whois)).toBeNull();
    for (const bad of [3599, 31 * 86_400 + 1, 3600.5, "3600", null]) expect(intervalProblem(bad, null)).not.toBeNull();
  });
  it("holds the cap between one run's price and the ceiling", () => {
    expect(capProblem(10_000)).toBeNull();
    for (const bad of [0, -1, 10_001, 1.5, "5", null]) expect(capProblem(bad)).not.toBeNull();
    expect(capBelowPriceProblem(4, 5)).toContain("5");
    expect(capBelowPriceProblem(5, 5)).toBeNull();
  });
  it("limits the name", () => {
    expect(nameProblem("x".repeat(120))).toBeNull();
    expect(nameProblem("x".repeat(121))).not.toBeNull();
    expect(nameProblem("Butik på nätet 🛒")).toBeNull();
    for (const c of ["\u0000", "\u0007", "\n", "\u001f", "\u007f", "\u0085"]) expect(nameProblem(`a${c}b`)).toContain("control characters");
    for (const half of ["\ud83d", "x\udc00y"]) expect(nameProblem(half)).toContain("cannot be stored");
  });
  it("refuses inputs that nest deeper than a call may", () => {
    const nested = (levels: number) => JSON.parse(`{"a":`.repeat(levels) + "1" + "}".repeat(levels));
    expect(inputsProblem(nested(100))).toBeNull();
    expect(inputsProblem(nested(101))).toBe("The input has lists or objects nested more than 100 levels deep. Nothing was run or charged. Send an input with at most 100 levels of nesting.");
  });

  it("refuses inputs Postgres cannot store, and only those", () => {
    for (const ok of ["a\nb", "\\u0000", "\\\\ud800", "🛒"]) expect(inputsProblem({ q: ok })).toBeNull();
    for (const bad of ["\u0000", "\\\u0000", "\ud83d", "x\udc00"]) {
      expect(inputsProblem({ list: [{ q: bad }] })).toContain("cannot be stored");
      expect(inputsProblem({ [bad]: 1 })).toContain("cannot be stored");
    }
    for (const bad of [null, [], "x", { q: "x".repeat(4_000) }]) expect(inputsProblem(bad)).not.toBeNull();
    const deep = JSON.parse(`${'{"a":'.repeat(20_000)}1${"}".repeat(20_000)}`);
    expect(inputsProblem(deep)).toBe("'inputs' is too large for a monitor.");
  });
});

describe("dark launch", () => {
  it("answers 404 on every monitor route while the switch is off", async () => {
    const { monitorsRoute } = await import("../../routes/monitors.js");
    const app = new Hono();
    app.route("/v1", monitorsRoute);
    delete process.env.STRALE_MONITORS_ENABLED;
    for (const [method, path] of [["GET", "/v1/monitors"], ["POST", "/v1/monitors"], ["GET", "/v1/monitors/x/runs"], ["DELETE", "/v1/monitors/x"], ["PATCH", "/v1/monitors/x"]]) {
      expect((await app.request(path, { method })).status).toBe(404);
    }
  });

  it("does not start the scheduler while the switch is off", async () => {
    const { startPaidMonitors } = await import("../../jobs/paid-monitors.js");
    delete process.env.STRALE_MONITORS_ENABLED;
    expect(startPaidMonitors()).toBe(false);
  });
});
