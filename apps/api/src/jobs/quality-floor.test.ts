/**
 * "Promotion grace" fix (2026-08-16, DEC-20260812-A) — regression tests for
 * the quality-floor evidence-window clamp.
 *
 * Real incident this locks out: screenshot-url was quarantined 2026-08-12 on
 * a real 55%/30d completion driven by a bug that had already been fixed
 * 2026-08-05. Promoted 2026-08-13T07:34; the floor's next enforce tick
 * (07:47) re-quarantined it 13 minutes later because its 30d completion
 * window still averaged in the pre-fix failures — a promotion can never
 * survive its own tick under a flat 30-day window, however clean the traffic
 * since promotion. The fix clamps the window per capability to
 * max(now-30d, its own last ENFORCE-mode promotion timestamp).
 *
 * Per DEC-20260504-A every audit-follow-up ships a test that fails against
 * the un-applied fix and passes against the applied one. There is no
 * Postgres-backed harness for jobs/quality-floor.ts (it runs a hand-built
 * `postgres` tagged-template query directly, not through a mockable ORM
 * call) — per the CLAUDE.md test-harness exemption, coverage here is:
 *   (a) pins on the SQL text itself: quality-floor.sql-snapshot.test.ts holds
 *       every statement, and the source checks below cover the wiring;
 *   (b) a behavioral pin at the foldTrafficRows/evaluateFloor layer, feeding
 *       in exactly the rows the SQL would return before vs. after the clamp,
 *       to prove what the clamp is actually FOR: it is the difference between
 *       the bounce happening and not happening on identical underlying data.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { evaluateFloor } from "../lib/quality-floor.js";
import {
  FACT_SHORTFALL_MIN_TRANSACTIONS,
  FACT_SHORTFALL_RATIO,
  foldTrafficRows,
  isFactVolumeShortfall,
  type FloorTrafficRow,
} from "./quality-floor.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Source with comments stripped — these assertions are about what the code
 * does, and the fix's own docstring names the bug pattern it replaces. */
const readCode = (rel: string) =>
  readFileSync(join(HERE, rel), "utf8")
    // Line endings normalised FIRST. Git checks these files out with CRLF on
    // Windows and LF elsewhere, so a multi-line assertion would pass on one
    // machine and fail on the other, and one that fails only in CI is
    // indistinguishable from one that is simply wrong.
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

/**
 * WP9: revenue moved out of the fold. Facts carry no price by design — they
 * answer "did this work", and asking them what a call earned would be the same
 * category error the package exists to undo — so the job reads revenue from the
 * billing table and passes it in. Only consumer is `requiresHuman`, which none
 * of these window tests exercise, so a flat value keeps them about the clamp.
 */
const REVENUE = new Map<string, number>([["cap", 500]]);

describe("quality-floor evidence window — the bounce it must not reproduce", () => {
  // 30d of real customer traffic BEFORE the 2026-08-13T07:34 promotion:
  // 10 completed, 20 failed (upstream — non-caller-attributable) spread over
  // two calendar days so the burst guard doesn't defer it. Completion
  // 10/30 = 33%, matching the real prod incident's <70% figure.
  const prePromotionRows: FloorTrafficRow[] = [
    { slug: "screenshot-url", lifecycle_state: "active", visible: true, x402_enabled: true,
      source: "transaction", success: null, counts: null,
      status: "completed", error: null, day: "2026-08-01", recent: false, n: 10 },
    { slug: "screenshot-url", lifecycle_state: "active", visible: true, x402_enabled: true,
      source: "transaction", success: null, counts: null,
      status: "failed", error: "upstream unavailable", day: "2026-08-06", recent: false, n: 10 },
    { slug: "screenshot-url", lifecycle_state: "active", visible: true, x402_enabled: true,
      source: "transaction", success: null, counts: null,
      status: "failed", error: "upstream unavailable", day: "2026-08-09", recent: false, n: 10 },
  ];
  // The 07:47 tick, 13 minutes after promotion: essentially no new real
  // traffic has landed yet. One clean call, dated "recent" (< 7d old).
  const tinyPostPromotionRows: FloorTrafficRow[] = [
    { slug: "screenshot-url", lifecycle_state: "active", visible: true, x402_enabled: true,
      source: "transaction", success: null, counts: null,
      status: "completed", error: null, day: "2026-08-13", recent: true, n: 1 },
  ];

  it("WITHOUT the clamp (SQL returns pre- and post-promotion rows together) the tick re-quarantines — this is the bounce", () => {
    const stats = foldTrafficRows([...prePromotionRows, ...tinyPostPromotionRows], REVENUE);
    const [d] = evaluateFloor(stats);
    expect(d.action).toBe("quarantine");
  });

  it("WITH the clamp (SQL returns only rows since the capability's own promotion) the tick has no verdict yet — the grace period", () => {
    // The clamp doesn't need to "know" the capability is healthy — it simply
    // never sees the contaminated pre-promotion rows, so eligibleCalls (1)
    // stays under minCalls (10) and evaluateFloor emits nothing at all: not
    // a quarantine, not a proposal. The ≥10-eligible-calls threshold is the
    // grace period.
    const stats = foldTrafficRows(tinyPostPromotionRows, REVENUE);
    expect(evaluateFloor(stats)).toEqual([]);
  });
});

describe("quality-floor evidence window — genuine new failures still re-quarantine", () => {
  // Days later: 15 NEW eligible calls have landed since promotion (well past
  // minCalls), and they are genuinely bad — 5 completed, 10 failed across two
  // distinct days. The clamp resets the window; it does not grant immunity.
  const genuinelyFailingPostPromotionRows: FloorTrafficRow[] = [
    { slug: "screenshot-url", lifecycle_state: "active", visible: true, x402_enabled: true,
      source: "transaction", success: null, counts: null,
      status: "completed", error: null, day: "2026-08-15", recent: true, n: 5 },
    { slug: "screenshot-url", lifecycle_state: "active", visible: true, x402_enabled: true,
      source: "transaction", success: null, counts: null,
      status: "failed", error: "upstream unavailable", day: "2026-08-15", recent: true, n: 5 },
    { slug: "screenshot-url", lifecycle_state: "active", visible: true, x402_enabled: true,
      source: "transaction", success: null, counts: null,
      status: "failed", error: "upstream unavailable", day: "2026-08-16", recent: true, n: 5 },
  ];

  it("re-quarantines on ≥10 genuinely-failing NEW calls, evaluated purely on post-promotion evidence", () => {
    const stats = foldTrafficRows(genuinelyFailingPostPromotionRows, REVENUE);
    const [d] = evaluateFloor(stats);
    expect(d.eligibleCalls).toBe(15);
    expect(d.action).toBe("quarantine");
  });
});

/**
 * WP9 — the SQL the floor actually issues.
 *
 * The first independent review found five blocking defects here and observed
 * that nothing tested this query at all: `foldTrafficRows` was fed hand-built
 * rows, so every assertion was about the fold and none about the thing that
 * decides which rows exist. These assertions read the source with comments
 * STRIPPED, so a claim in a docstring cannot satisfy one.
 */
describe("WP9 — the volume cross-check thresholds", () => {
  // Round 2 found the thresholds untested: setting the ratio to 0 -- which makes
  // the check permanently unable to fire -- passed the entire suite, because the
  // comparison lived in SQL that no test executed. These assert the behaviour,
  // so the numbers cannot be moved to nothing silently.
  it("stays quiet below the minimum transaction count, however few facts there are", () => {
    // Low-volume capabilities are noisy by nature; a delisting must not be
    // suppressed forever because one call in nine went unrecorded.
    expect(isFactVolumeShortfall(0, 9)).toBe(false);
    expect(isFactVolumeShortfall(0, FACT_SHORTFALL_MIN_TRANSACTIONS - 1)).toBe(false);
  });

  it("fires when facts fall below half the billed calls", () => {
    expect(isFactVolumeShortfall(4, 10)).toBe(true);
    expect(isFactVolumeShortfall(0, 100)).toBe(true);
  });

  it("stays quiet when facts merely trail billed calls a little", () => {
    // Facts and transactions do not correspond one-to-one by design, so a tight
    // ratio would fire on every solution step and every rolled-back wallet
    // transaction -- and a check that fires constantly gets ignored.
    expect(isFactVolumeShortfall(5, 10)).toBe(false);
    expect(isFactVolumeShortfall(90, 100)).toBe(false);
  });

  it("never fires when facts exceed billed calls, which is the normal bundle case", () => {
    // A solution step produces a fact with no transaction of its own. That is
    // the whole point of WP9, and it must not read as evidence loss.
    expect(isFactVolumeShortfall(300, 100)).toBe(false);
  });

  it("the shipped thresholds are the ones these cases describe", () => {
    // Pins the constants themselves: the cases above use explicit numbers, so
    // without this a change to the defaults would leave them all passing while
    // production behaved differently.
    expect(FACT_SHORTFALL_MIN_TRANSACTIONS).toBe(10);
    expect(FACT_SHORTFALL_RATIO).toBe(0.5);
  });
});

describe("WP9 — the floor's fact/transaction sources", () => {
  const src = readCode("quality-floor.ts");

  it("asks whether the fact table exists before mentioning it in a query", () => {
    // Postgres resolves relations at parse time, so a query that merely NAMES a
    // missing table fails however it is guarded internally. Block 0101 is
    // defer-not-throw, so the table genuinely may not be there -- and an
    // unguarded probe would throw past the decision loop, leaving the tick with
    // no decisions AND no heartbeat. The heartbeat is the DEC-20260504-C proof
    // that the job ran, so the failure would erase its own evidence, on a floor
    // that is armed in production rather than dry-run.
    expect(src).toContain(`to_regclass('public.capability_invocations') IS NOT NULL AS ready`);
    // And the fact query must be conditional on that answer, not merely the
    // epoch value.
    expect(src).toMatch(/const factRows = factsReady\s*\?/);
    expect(src).toMatch(/const epoch = factsReady\s*\?/);
    // And what the epoch IS. MIN -> MAX moves it to the newest fact, so the fact
    // branch matches nothing and the transaction branch reclaims the whole
    // window: the floor silently reverts to pre-WP9 behaviour with solution
    // steps invisible again, while the heartbeat reports a plausible fact_epoch
    // and facts_table_present: true.
    expect(src).toContain("SELECT COALESCE(MIN(created_at), NOW()) AS epoch");
  });

  it("actually feeds both sources to the fold", () => {
    // Every pin on the fact query is a slice assertion bounded by
    // `const rows = [`, so dropping `...factRows` leaves all of that SQL in the
    // file and none of it reaching foldTrafficRows. Once the table outlives the
    // window the transaction branch returns nothing either, and the floor sees
    // no traffic on any capability, forever, reporting `evaluated: 0` on a
    // heartbeat indistinguishable from a quiet day.
    //
    // This is the package's entire exit condition, and nothing asserted it.
    expect(src).toContain("const rows = [...transactionRows, ...factRows];");
  });

  it("cross-checks fact volume against billed volume, not only marker events", () => {
    // The module's own safety argument calls this the load-bearing defence, on
    // the grounds that a marker event is written to the same database that just
    // refused the fact -- so it is absent exactly when the cause is "the
    // database was unreachable". It was documented and not implemented.
    expect(src).toContain("async function detectFactVolumeShortfall");
    expect(src).toContain("FROM capability_invocations");
    expect(src).toMatch(/volumeShortfall = factsReady/);
    // Populated FROM the detector. Asserting only that the function exists and
    // that a variable is assigned would pass against a version that computes an
    // always-empty map -- a check that can never fire, which is the shape this
    // finding had in the first place.
    expect(src).toContain("await detectFactVolumeShortfall(");
    // And it must actually gate the action, not merely be computed.
    expect(src).toContain("holes > 0 || shortfall !== null");
    // And the wiring, which was unpinned: emptying the set or dropping the
    // third argument both typecheck (the parameter defaults to an empty set)
    // and restore the pre-round-12 defect where three holed capabilities hold
    // the entire three-slot quarantine budget for the thirty days the marker
    // window looks back, while clean broken capabilities are told "budget
    // exhausted, next tick" every tick.
    expect(src).toContain(
      "const incomplete = new Set<string>([...holedEvidence.keys(), ...volumeShortfall.keys()]);",
    );
    expect(src).toContain("evaluateFloor(stats, DEFAULT_FLOOR_CONFIG, incomplete)");
    // Suppression must remain its OWN outcome. Round 12's reordering made the
    // event unemittable: every suppressed slug arrived as action "none" and was
    // logged `flagged_only` at tier 1 -- the vocabulary for "we looked and it
    // is fine" -- so an operator querying for suppression found nothing, ever,
    // and the one string naming the shortfall never reached a human.
    expect(src).toContain("d.suppressedForIncompleteEvidence === true");
    expect(src).toContain("actionTaken: evidenceIncomplete");
    expect(src).toContain('? "suppressed_incomplete_evidence"');
    expect(src).toContain('tier: d.action === "quarantine" || evidenceIncomplete ? 2 : 1,');
    expect(src).toContain("mode === \"enforce\" && !evidenceIncomplete");
  });

  it("puts the fact-source state on the heartbeat, where a zero-decision tick can be verified", () => {
    // WP9's own post-deploy verification asks whether the floor is reading
    // complete evidence. A zero-decision tick is the expected steady state, so
    // a field that appears only on per-decision events cannot answer it, and a
    // proof query returning nothing is the same as skipping verification.
    const heartbeat = src.slice(src.indexOf(`actionTaken: "tick_complete"`));
    expect(heartbeat).toContain("facts_table_present: tablePresent");
    expect(heartbeat).toContain("fact_epoch: epoch.toISOString()");
    expect(heartbeat).toContain("evidence_holes: holedEvidence.size");
    expect(heartbeat).toContain("evidence_shortfalls: volumeShortfall.size");
  });

  it("refuses to treat an unprotected facts table as evidence", () => {
    // A table without its append-only trigger is worse than no table: it still
    // reads as present, so the floor would decide delistings from rows anything
    // could have rewritten. The consumer checks rather than trusting the
    // producer, because a deferred migration can leave exactly that state.
    // The SENSE. `toContain("EXISTS (")` is satisfied by `NOT EXISTS (`, and
    // that mutation survived: inverted, `factsProtected` is true exactly when
    // the trigger is ABSENT, so a healthy production would never read facts at
    // all (WP9 silently delivering nothing) while an unprotected table would be
    // trusted. Sixth hollow assertion in this program, and the second in a row
    // to appear inside the remediation for the previous one.
    expect(src).toContain("          EXISTS (");
    expect(src).toContain("WHERE tgname = 'capability_invocations_immutable_trg'");
    expect(src).toContain("AND tgrelid = to_regclass('public.capability_invocations')");
    expect(src).toContain("const factsReady = tablePresent && factsProtected;");
    const heartbeat = src.slice(src.indexOf(`actionTaken: "tick_complete"`));
    expect(heartbeat).toContain("facts_table_protected: factsProtected");
  });

  it("thresholds the volume cross-check in code, where a test can reach it", () => {
    // The comparison used to live in the SQL, so setting the ratio to 0 -- which
    // makes the check permanently unable to fire -- passed every test. The
    // behaviour of the threshold is now asserted directly, below.
    expect(src).toContain(".filter((r) => isFactVolumeShortfall(r.facts, r.txns))");
  });

  it("bounds the cross-check to the decision window, not the whole fact table", () => {
    // Bounding on the epoch alone let the comparison window grow to the 180-day
    // retention, so a total loss confined to the recent 30 days scored 150/180
    // and never fired. It worked the day it shipped and weakened daily after.
    expect(src).toContain("Math.max(epoch.getTime(), Date.now() - 30 * 24 * 60 * 60 * 1000)");
  });
});
