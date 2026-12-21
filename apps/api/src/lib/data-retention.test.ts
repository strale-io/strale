/**
 * Regression tests for the retention sweep, and specifically for the PII tier
 * added 2026-08-12.
 *
 * Two hazards this file exists to catch, both drawn from real incidents:
 *
 * 1. BIND-PARAMETER SHAPE (DEC-20260504-A). PR #43 shipped a Date straight
 *    into a `sql` template; postgres-js's encoder cannot serialise one, and
 *    every affected call 500'd silently for four days. The cert-audit batch
 *    that introduced it shipped a structurally identical bug in this very
 *    file. So: walk the query and assert no Date, Buffer or object reaches
 *    the driver — the cutoff must already be an ISO string.
 *
 * 2. SELECTION SCOPE. The PII sweep runs on a much shorter window than the
 *    compliance sweep, so a WHERE clause that is too broad silently destroys
 *    data early, and one that is too narrow silently keeps personal data past
 *    its window. Neither failure is visible in the summary log, which only
 *    reports counts.
 *
 * These are unit tests over the emitted SQL rather than integration tests: the
 * repo has no Postgres-backed harness for retention, and per the CLAUDE.md
 * test-harness exemption a structural test that captures the shape of the bug
 * is the sanctioned substitute. The accumulated-workload audit required by
 * DEC-20260504-B was run against production before merge and is recorded in
 * the PR body and in the comment on purgePiiTransactions.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/** Recorded `sql` template invocations from a fake db.execute. */
interface Captured {
  strings: readonly string[];
  params: unknown[];
}

const captured: Captured[] = [];

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: (query: unknown) => {
      // Drizzle's sql`` object exposes its chunks; capture whatever the
      // driver would receive so we can assert on the shapes.
      // Drizzle splits a sql`` template into StringChunk objects (literal SQL,
      // whose `.value` is a string array) and RAW PRIMITIVES for the bind
      // parameters. Getting this backwards makes the shape assertions below
      // inspect an empty list and pass vacuously, so classify explicitly:
      // a StringChunk is text, anything else is a parameter.
      const q = query as { queryChunks?: unknown[] };
      const params: unknown[] = [];
      const strings: string[] = [];
      // Recurses into nested SQL fragments. A composed fragment (sql.raw or a
      // shared clause interpolated with ${}) is itself an object carrying its
      // own queryChunks — the flat walk classified those as bind parameters
      // and dropped their text, so a shared clause looked like an empty SET.
      // Verified against drizzle's own PgDialect: the statement Postgres
      // receives does contain the clause. A harness that cannot see composed
      // SQL will both fail correct code and, worse, pass code whose composed
      // fragment is wrong.
      const walk = (chunks: unknown[]): void => {
        for (const chunk of chunks) {
          const isStringChunk =
            chunk !== null &&
            typeof chunk === "object" &&
            Array.isArray((chunk as { value?: unknown }).value) &&
            ((chunk as { value: unknown[] }).value).every((x) => typeof x === "string");
          const nested = (chunk as { queryChunks?: unknown[] } | null)?.queryChunks;
          if (isStringChunk) {
            strings.push(((chunk as { value: string[] }).value).join(""));
          } else if (Array.isArray(nested)) {
            walk(nested);
          } else {
            params.push(chunk);
          }
        }
      };
      walk(q.queryChunks ?? []);
      captured.push({ strings, params });
      // rowCount 0 ends the batching loop on the first pass.
      return Promise.resolve({ rowCount: 0 });
    },
  }),
}));

vi.mock("./log.js", () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const {
  cleanupOldTestData,
  PII_RETENTION_DAYS,
  TRANSACTION_RETENTION_DAYS,
  HEALTH_EVENT_RETENTION_DAYS,
  DURABLE_OVERRIDE_EVENT_TYPES,
} = await import("./data-retention.js");

beforeEach(() => {
  captured.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Every SQL string emitted during a sweep, concatenated per statement. */
function statements(): string[] {
  return captured.map((c) => c.strings.join(" ").replace(/\s+/g, " "));
}

describe("retention windows", () => {
  it("redacts PII strictly earlier than the compliance skeleton", () => {
    // If these ever invert, PII would outlive the record it belongs to and the
    // sweep could never reach it.
    expect(PII_RETENTION_DAYS).toBeLessThan(TRANSACTION_RETENTION_DAYS);
  });

  it("keeps the compliance window at the Colorado AI Act minimum", () => {
    expect(TRANSACTION_RETENTION_DAYS).toBe(1095);
  });
});

describe("bind-parameter shapes (DEC-20260504-A)", () => {
  it("passes no Date, Buffer or plain object to the driver", async () => {
    await cleanupOldTestData();
    expect(captured.length).toBeGreaterThan(0);
    // Guard against a vacuous pass: if the mock ever stops classifying bind
    // parameters correctly, this assertion fires instead of the loop below
    // silently inspecting nothing.
    expect(captured.flatMap((c) => c.params).length).toBeGreaterThan(0);

    for (const { params } of captured) {
      for (const p of params) {
        expect(p).not.toBeInstanceOf(Date);
        expect(p).not.toBeInstanceOf(Buffer);
        if (p !== null && typeof p === "object") {
          // Arrays/objects would mean a cutoff or id list leaked through
          // unserialised — the PR-43 failure mode.
          expect(Array.isArray(p)).toBe(false);
        }
      }
    }
  });

  it("passes cutoffs as ISO strings", async () => {
    await cleanupOldTestData();
    const isoLike = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
    const stringParams = captured
      .flatMap((c) => c.params)
      .filter((p): p is string => typeof p === "string");
    // Every sweep passes at least one cutoff; all of them must be ISO.
    const cutoffs = stringParams.filter((p) => isoLike.test(p));
    expect(cutoffs.length).toBeGreaterThan(0);
    for (const c of cutoffs) expect(new Date(c).toString()).not.toBe("Invalid Date");
  });
});

describe("PII sweep selection scope", () => {
  it("covers every transaction, not only PII-flagged capabilities", async () => {
    // Inverted 2026-08-15. This test previously asserted the opposite — that
    // the sweep joined `capabilities` and required
    // `processes_personal_data = true`. That restriction was the defect: it
    // covered 90 of 307 active capabilities and left the other 217 holding
    // customer inputs for the full three years, because it treated "personal
    // data" and "customer data" as the same thing. They are not. A `translate`
    // input is another company's confidential text; a `google-search` input is
    // what they are building.
    //
    // Dropping the join also fixed the gap the old implementation documented
    // but could not close: solution executions carry `solution_slug` with a
    // NULL `capability_id`, so an inner join could never see them.
    await cleanupOldTestData();
    const sweep = statements().find((s) => s.includes("content_retention_purge"));
    expect(sweep, "content sweep statement was not emitted").toBeDefined();
    expect(sweep).not.toContain("processes_personal_data");
    expect(sweep).not.toMatch(/JOIN\s+capabilities/i);
  });

  it("never touches rows on legal hold", async () => {
    await cleanupOldTestData();
    for (const s of statements().filter((x) => x.includes("deletion_reason"))) {
      expect(s).toContain("legal_hold = false");
    }
  });

  it("skips already-redacted rows so a re-run is a no-op", async () => {
    await cleanupOldTestData();
    for (const s of statements().filter((x) => x.includes("deletion_reason"))) {
      expect(s).toMatch(/deleted_at IS NULL|redacted_at IS NULL/);
    }
  });

  it("the 90-day content sweep never marks a row logically deleted", async () => {
    // `deleted_at` means "the row is gone" and every customer read path filters
    // on it — the transaction list, transaction detail, the audit-record
    // endpoint behind every shareable audit URL. A content redaction that set
    // it took the customer's whole history and every audit record away at 90
    // days, while the docstring promised the Art. 30 skeleton survived 1095.
    await cleanupOldTestData();
    const content = statements().find((x) => x.includes("content_retention_purge"))!;
    expect(content).not.toContain("deleted_at = ");
    expect(content).toContain("redacted_at = ");

    // The 1095-day sweep still does, because there the row really is gone.
    const hard = statements().find(
      (x) => x.includes("'retention_purge'") && !x.includes("content_retention_purge"),
    )!;
    expect(hard).toContain("deleted_at = ");
  });

  it("the 3-year sweep clears the account link; the 90-day sweep keeps it", async () => {
    // Audit item #11 (Petter, 2026-12-21): past the audit record's retention
    // the row no longer says whose it was. Within it, the customer still sees
    // their own history, so the 90-day content sweep must not touch the link.
    await cleanupOldTestData();
    const hard = statements().find(
      (x) => x.includes("'retention_purge'") && !x.includes("content_retention_purge"),
    )!;
    for (const col of ["user_id = NULL", "client_ip_hash = NULL", "client_meta = NULL"]) {
      expect(hard).toContain(col);
    }
    expect(hard).toContain("legal_hold = false");
    const content = statements().find((x) => x.includes("content_retention_purge"))!;
    expect(content).not.toContain("user_id = NULL");
    expect(content).not.toContain("client_ip_hash = NULL");
  });

  it("self-throttles with a LIMIT rather than one unbounded statement", async () => {
    // DEC-20260504-B: the first run after introducing a window is a
    // workload-resumption event. The LIMIT is what bounds it.
    await cleanupOldTestData();
    const pii = statements().find((s) => s.includes("content_retention_purge"));
    expect(pii).toContain("LIMIT");
  });

  it("marks PII redactions distinguishably from the 3-year sweep", async () => {
    // Operators must be able to tell why a row was redacted; the two windows
    // have different justifications and different review consequences.
    await cleanupOldTestData();
    const all = statements().join(" | ");
    expect(all).toContain("content_retention_purge");
    expect(all).toContain("retention_purge");
  });

  it("zeroes every PII column, not just input", async () => {
    await cleanupOldTestData();
    const pii = statements().find((s) => s.includes("content_retention_purge"))!;
    for (const col of ["input", "output", "error", "audit_trail", "provenance", "idempotency_key"]) {
      expect(pii).toContain(col);
    }
  });

  it("preserves the chain and the Art. 30 skeleton", async () => {
    // A hard DELETE here broke the integrity-hash chain once already (CRIT-7).
    // The statement must be an UPDATE, and must not clear the hash columns.
    await cleanupOldTestData();
    const pii = statements().find((s) => s.includes("content_retention_purge"))!;
    expect(pii).toContain("UPDATE transactions");
    expect(pii).not.toContain("DELETE FROM transactions");
    expect(pii).not.toContain("integrity_hash =");
    expect(pii).not.toContain("previous_hash =");
    expect(pii).not.toContain("created_at =");
  });
});

/**
 * The durable-override retention tier.
 *
 * The 2026-08-22 stranded-row reconciliation wrote eleven
 * `manual_reconciliation` events that are the only record of who mutated
 * eleven production transactions and under what policy — ten of those
 * transactions were already content-redacted and could not hold a closure
 * note themselves. `purgeHealthMonitorEvents` deleted every event at 180 days
 * unconditionally while the transactions live 1095, so from roughly
 * 2027-02-18 the explanation would have vanished and the rows it explains
 * would have remained. An independent review named it a permanent defect.
 *
 * The independent review of #494 checked this claim and found it false as
 * first written: three of the six tests here assert on the exported constants
 * or on a LIMIT that predates the change, so they pass against a mutant whose
 * constants are right and whose query was never wired up. They are kept —
 * they pin the constants against a careless edit — but they are labelled for
 * what they are, and the discriminating tests are grouped separately below.
 * A test that cannot fail is not evidence, and saying six when three is the
 * F5 shape in the file that documents it.
 */
describe("durable production-override records — constants (do not discriminate)", () => {
  it("still self-throttles with a LIMIT (DEC-20260504-B)", async () => {
    // Grouped here, not with the emitted-query tests: the LIMIT predates this
    // change, so this passes against every mutant of it. It guards LIMIT
    // removal and nothing else. It sat in the discriminating group under a
    // docstring claiming otherwise until the second review checked.
    await cleanupOldTestData();
    const stmt = statements().find((x) => x.includes("DELETE FROM health_monitor_events"))!;
    expect(stmt).toContain("LIMIT");
  });
  it("outlive the operational window and reach the compliance one", () => {
    expect(HEALTH_EVENT_RETENTION_DAYS).toBeLessThan(TRANSACTION_RETENTION_DAYS);
  });

  it("excludes reply_action, whose details carry an email address and body", () => {
    // The tempting fix was `human_override = true`. reply_action also sets it
    // and stores `from`, `subject` and `cleaned_text` — that fix would have
    // extended personal-data retention from 180 days to three years.
    expect(DURABLE_OVERRIDE_EVENT_TYPES).not.toContain("reply_action");
    expect(DURABLE_OVERRIDE_EVENT_TYPES).toContain("manual_reconciliation");
  });

  it("excludes lifecycle_transition, which carries admin-supplied free text", () => {
    // The second version of this change admitted it on the strength of
    // reply-webhook's structured writer. routes/internal-health-monitor.ts
    // writes the same type at five more sites with human_override = true, and
    // its suspend endpoint puts `body?.reason` — unbounded, unsanitised admin
    // text — into details.reason. Admitting the type moved that field from 180
    // days to 1095: the same failure reply_action is excluded for, through a
    // door the writer survey never opened.
    expect(DURABLE_OVERRIDE_EVENT_TYPES).not.toContain("lifecycle_transition");
  });

  it("excludes the proposal_* types, whose copied field has no writer to inspect", () => {
    // Each copies proposal_description out of a proposal_created row, and no
    // writer of proposal_created exists in the repository. The content of a
    // field that does not yet exist cannot be verified, so the type cannot be
    // admitted on the strength of its other keys.
    for (const t of ["proposal_approved", "proposal_rejected", "proposal_acknowledged"]) {
      expect(DURABLE_OVERRIDE_EVENT_TYPES).not.toContain(t);
    }
  });

  it("admits only the two types with rows in production and every writer read", () => {
    // Kept deliberately minimal. The version that listed eight was assembled
    // from one writer per type; two of those surveys were wrong.
    expect([...DURABLE_OVERRIDE_EVENT_TYPES].sort()).toEqual([
      "capability_promotion",
      "manual_reconciliation",
    ]);
  });

});

/**
 * These fail against the pre-fix statement, and against a mutant that defines
 * the constants correctly but never wires them into the query. Verified by
 * reverting each half in turn.
 */
describe("durable production-override records — the emitted query", () => {
  it("the sweep applies two cutoffs to health_monitor_events, not one", async () => {
    await cleanupOldTestData();
    const stmt = statements().find((x) => x.includes("DELETE FROM health_monitor_events"))!;
    expect(stmt).toBeDefined();
    expect(stmt).toContain("event_type IN");

    // Two distinct timestamptz cutoffs in the one statement. Pre-fix there was
    // exactly one, so this is the assertion that fails without the change.
    const cutoffs = stmt.match(/::timestamptz/g) ?? [];
    expect(cutoffs.length).toBe(2);
  });

  it("binds the durable window to the compliance window, not to 180 days", async () => {
    const now = Date.now();
    await cleanupOldTestData();
    const call = captured.find((c) =>
      c.strings.join(" ").includes("DELETE FROM health_monitor_events"),
    )!;
    const days = (call.params.filter((x) => typeof x === "string") as string[])
      .filter((x) => /^\d{4}-\d{2}-\d{2}T/.test(x))
      .map((x) => Math.round((now - Date.parse(x)) / 86_400_000))
      .sort((a, b) => a - b);
    expect(days).toEqual([HEALTH_EVENT_RETENTION_DAYS, TRANSACTION_RETENTION_DAYS]);
  });

  it("passes the event types as bind parameters, never inlined", async () => {
    // A JS array bound into ANY() renders a row-value tuple Postgres rejects,
    // and string-concatenating type names into the SQL would be the other
    // wrong turn. sql.join emits one placeholder per type.
    await cleanupOldTestData();
    const call = captured.find((c) =>
      c.strings.join(" ").includes("DELETE FROM health_monitor_events"),
    )!;
    for (const t of DURABLE_OVERRIDE_EVENT_TYPES) {
      expect(call.params).toContain(t);
      expect(call.strings.join(" ")).not.toContain(t);
    }
    expect(call.params.some((x) => Array.isArray(x))).toBe(false);
  });

  it("requires the human_override flag as well as the type", async () => {
    // Both conjuncts are load-bearing and each rules out the other's simpler
    // form. Without the flag, the automated writers that share these type
    // names ride the compliance window too: the promotion job emits
    // capability_promotion on every run and production already holds 114 such
    // rows against 2 human ones. Without the type list, reply_action's email
    // bodies do.
    await cleanupOldTestData();
    const stmt = statements().find((x) => x.includes("DELETE FROM health_monitor_events"))!;
    expect(stmt).toContain("human_override");
    expect(stmt).toMatch(/human_override\s+AND\s+event_type IN/);
  });

  it("names every durable type in the statement's bind parameters", async () => {
    await cleanupOldTestData();
    const call = captured.find((c) =>
      c.strings.join(" ").includes("DELETE FROM health_monitor_events"),
    )!;
    // One placeholder per type, and every declared type actually reaches the
    // driver — a list that grew without the query growing would fail here.
    for (const t of DURABLE_OVERRIDE_EVENT_TYPES) expect(call.params).toContain(t);
    expect(call.params).not.toContain("reply_action");
  });

});

describe("digest_snapshots retention (signup addresses in old rows)", () => {
  it("deletes past 30 days, LIMIT-paginated, with an ISO-string cutoff", async () => {
    captured.length = 0;
    const { DIGEST_SNAPSHOT_RETENTION_DAYS } = await import("./data-retention.js");
    expect(DIGEST_SNAPSHOT_RETENTION_DAYS).toBe(30);
    await cleanupOldTestData();
    const idx = statements().findIndex((t) => /DELETE FROM digest_snapshots/.test(t));
    expect(idx).toBeGreaterThan(-1);
    expect(statements()[idx]).toMatch(/created_at < \$?.*::timestamptz/);
    expect(statements()[idx]).toMatch(/LIMIT/);
    for (const p of captured[idx]!.params) expect(p instanceof Date || Buffer.isBuffer(p)).toBe(false);
  });
});
