/**
 * WP8 bypass guard: "may this be served" has one answer.
 *
 * The predicate `isX402PayableCapability` already existed and was already
 * correct. It was imported by exactly ONE file. That is how two authorities
 * came to exist without anyone deciding to create them: the wallet rail gated
 * on `isActive`, the x402 gateway open-coded `lifecycle_state IN (…)` in its
 * cache query, and solution steps checked nothing at all. In production those
 * two rules already disagree about six capabilities.
 *
 * A shared predicate that nothing is required to use is a convention. This test
 * is what makes it an authority.
 */

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const API_SRC = join(import.meta.dirname, "..");

/**
 * Open-coded eligibility: a lifecycle-state comparison, or an is_active filter
 * standing in for "may we serve this", written anywhere other than the module
 * that owns the decision.
 */
const OPEN_CODED_LIFECYCLE = [
  // A direct comparison or a drizzle inArray on the column.
  /lifecycleState\s*(?:===|!==|,)\s*["']|lifecycle_state\s*(?:=|<>|!=|IN)\s*|inArray\(\s*capabilities\.lifecycleState/,
  // A BARE ARRAY LITERAL of the states. Review finding: routes/a2a.ts held a
  // fifth copy written exactly this way and the guard could not see it — which
  // is the worst possible miss, because it is the literal body of
  // isServableCapability and therefore the most likely copy-paste.
  /\[\s*["']active["']\s*,\s*["'](?:probation|degraded)["']/,
];

/*
 * `is_active` is deliberately NOT a pattern here.
 *
 * The review was right that a rail gating on isActive alone is the /v1/do
 * divergence in miniature. But `eq(capabilities.isActive, true)` appears in
 * every backfill script, test generator and listing query in the tree —
 * scanning for it flagged twenty legitimate files. A guard that needs a
 * thirty-entry allowlist is not a guard; it is noise, and noise gets silenced.
 *
 * The lifecycle patterns are what actually diverged, they are rare, and they
 * are unambiguous about intent. Narrow and enforced beats broad and disabled.
 */

/**
 * Files reviewed once and found NOT to be deciding servability.
 *
 * A ratchet, in the shape this codebase already uses for console calls and
 * migration blocks: the existing set is grandfathered, anything NEW fails.
 * Every entry was read, and each falls into one of three groups — it WRITES
 * lifecycle transitions, it REPORTS on them, or it filters a listing for
 * display. None of them gate execution or payment.
 *
 * Adding an entry here is a claim that the file does not decide whether a
 * capability may run. Make that claim only after reading it.
 */
const REVIEWED_NOT_DECIDING = new Set([
  // Owns the decision.
  "lib/x402-eligibility.ts",
  // WRITE lifecycle transitions — they must name the states they move between.
  "jobs/quality-floor.ts",
  // Selects which capabilities the floor EVALUATES (active + degraded). That is
  // a different question from whether they may be served — a degraded one is
  // exactly what the floor exists to assess.
  "lib/quality-floor.ts",
  "jobs/capability-promotion.ts",
  // The same kind of WRITE for new tools (DEC-20270102-B): from the hidden state
  // onboarding leaves to 'active'. The rule names states only to pick which
  // hidden rows it may look at; no request path reads it.
  "lib/same-day-launch.ts",
  // Picks which tests of a waiting new tool run sooner. It runs tests, and never
  // says whether a tool may be served.
  "jobs/test-scheduler.ts",
  "jobs/fix-lifecycle-anomalies.ts",
  // WP10: selects rows in 'hook_failed' to re-run the onboarding hook, and on
  // success moves them to 'draft'. A WRITE of a lifecycle transition, like the
  // floor and the promoter above. It decides whether to RETRY ONBOARDING, never
  // whether a capability may be served — and 'draft' is deliberately the least
  // permissive destination, so it cannot widen serving eligibility.
  "jobs/onboarding-retry.ts",
  // Startup-migration blocks that WRITE a one-time lifecycle transition:
  // 0111 suspends german-company-data, 0112 promotes eight free APIs.
  "startup-migrations/blocks/0111-vendor-control-tower.ts",
  "startup-migrations/blocks/0112-promote-free-api-eight.ts",
  // 0170 promotes cobalt-us-company-data to 'active' once its key is set,
  // only from validating/probation/active, so a deactivated row stays off.
  "startup-migrations/blocks/0170-list-cobalt-when-keyed.ts",
  // 0178 restores the row the billing pause switched off, only while its
  // lifecycle is already 'active'.
  "startup-migrations/blocks/0178-relist-cobalt.ts",
  // 0182 restores the three holiday rows the vendor-terms pause switched off,
  // only while their lifecycle is already 'active'.
  "startup-migrations/blocks/0182-relist-holiday-tools.ts",
  // 0191 WRITES one transition, once: us-medical-device-check from 'validating'
  // to 'active' after a finished onboarding. It names states only to match the
  // hidden row onboarding leaves, and to see that the row was moved another way
  // and must be left alone. No request path calls it.
  "startup-migrations/blocks/0191-list-us-medical-device-check.ts",
  // 0213 does the same for search-and-read, after a recorded passing paid check.
  "startup-migrations/blocks/0213-list-search-and-read.ts",
  // 0206 WRITES one transition, once: the switched-off hong-kong-company-data row
  // to 'validating', the hidden state onboarding starts from. It never writes
  // visible or x402_enabled, so it cannot put the row on sale.
  "startup-migrations/blocks/0206-hong-kong-row-for-onboarding.ts",
  // 0212 WRITES the same transition as 0191, once each, for the two other openFDA tools.
  "startup-migrations/blocks/0212-list-us-openfda-tools.ts",
  // 0232 restores the brazilian-company-data row the vendor-terms pause switched
  // off, only while its lifecycle is already 'active', as 0182 did.
  "startup-migrations/blocks/0232-relist-brazilian-company-data.ts",
  // Writes and reverses vendor-owned suspensions. It never gates a request;
  // the shared serving predicates observe the resulting capability state.
  "lib/vendor-control-tower.ts",
  "lib/capability-persistence.ts",
  "lib/capability-onboarding.ts",
  // Extracted CLI pipeline creates dark-launch rows and reports lifecycle;
  // it does not decide serving or payment eligibility.
  "lib/onboarding-pipeline.ts",
  // REPORT on lifecycle — dashboards, digests, monitors, issue filing.
  "jobs/invariant-checker.ts",
  "lib/digest-compiler.ts",
  "lib/event-triggers.ts",
  "lib/github-issues.ts",
  "lib/meta-monitoring.ts",
  "lib/platform-facts.ts",
  "lib/test-runner.ts",
  "lib/metrics/metrics.ts",
  "routes/admin.ts",
  "routes/internal-health-monitor.ts",
  "routes/reply-webhook.ts",
  // Filter a LISTING for display. Stricter than the floor, never more
  // permissive, which is the direction that stays safe.
  "routes/capabilities.ts",
  "lib/suggest.ts",
]);

function readdirRecursive(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...readdirRecursive(full));
    else out.push(full);
  }
  return out;
}

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("one authority answers 'may this capability be served'", () => {
  it("no rail open-codes a lifecycle-state rule", () => {
    const offenders: string[] = [];

    // Every source directory, not a hand-listed subset: a new top-level dir
    // (src/middleware/, src/web3-assurance/) was a free bypass.
    for (const file of readdirRecursive(API_SRC)) {
      {
        if (!file.endsWith(".ts") || file.includes(".test.")) continue;
        const rel = file.slice(API_SRC.length + 1).replace(/\\/g, "/");
        if (REVIEWED_NOT_DECIDING.has(rel)) continue;

        const src = stripComments(readFileSync(file, "utf8"));
        if (!OPEN_CODED_LIFECYCLE.some((re) => re.test(src))) continue;

        // A file that CALLS the authority is feeding it, not deciding.
        //
        // Was `src.includes("x402-eligibility.js")` — an import line exempted
        // the WHOLE file, so x402-gateway-v2.ts became invisible the moment it
        // imported the module, including the open-coded SQL it still contains.
        // Requiring a call is narrower; a file that both calls and open-codes
        // is still exempt, which is a known and accepted limit of a regex guard.
        // Calling a predicate, or consuming the shared state list, both count
        // as deferring to the authority.
        if (
          /isServableCapability\(|isX402RailEligible\(|isX402PayableCapability\(/.test(src) ||
          /SERVABLE_LIFECYCLE_STATES|X402_PAYABLE_LIFECYCLE_STATES/.test(src)
        ) {
          continue;
        }

        offenders.push(rel);
      }
    }

    expect(
      offenders,
      "this file reads lifecycle state without consulting lib/x402-eligibility.ts. " +
        "If it DECIDES whether a capability may run, use the shared predicate — two " +
        "authorities is how the wallet and x402 rails came to disagree about six " +
        "capabilities in production. If it only reports or lists, read it and add it " +
        "to REVIEWED_NOT_DECIDING with which group it falls into.",
    ).toEqual([]);
  });

  // The two below are lint assertions, not behavioural tests, and the review
  // caught them being satisfied by an IMPORT LINE alone — delete the logic,
  // keep the import, and they stayed green. They now require a CALL with an
  // argument, which an import cannot satisfy. Behavioural coverage lives in
  // routes/solution-reservations.integration.test.ts, which quarantines a
  // capability the way the quality floor actually does and asserts the step
  // does not run.

  it("the solution executor CALLS the authority", () => {
    const src = stripComments(
      readFileSync(join(API_SRC, "lib/solution-executor.ts"), "utf8"),
    );
    expect(src).toMatch(/isServableCapability\(\s*\{/);
    // And on the quarantine signal specifically — the field whose absence made
    // the first version of this package miss every floor quarantine.
    expect(src).toMatch(/visible:/);
  });

  it("the x402 gateway CALLS its rail predicate against a live row", () => {
    const src = stripComments(
      readFileSync(join(API_SRC, "routes/x402-gateway-v2.ts"), "utf8"),
    );
    expect(src).toMatch(/isX402RailEligible\(\w+\)/);
  });
});
