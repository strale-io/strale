/**
 * The commercial pack — step A of the daily run.
 *
 * Prints the twelve commercial questions DAILY-RUN.md requires, each with its
 * reading. The point is the readings: a session that prints only the numbers
 * will write a brief that reports "€56.89, a record" and miss that the same
 * week deepened a single-customer dependency.
 *
 * Reads production read-only. Computes nothing itself — every figure comes from
 * src/lib/metrics, which owns the window, the population and the instrument
 * guard for each one.
 *
 * Run:  cd apps/api && npx tsx scripts/commercial-brief.ts [--json]
 */
import { config } from "dotenv";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
// Before the metrics module, which opens a database connection on import.
config({ path: resolve(REPO, ".env") });

const {
  monthlyFreeFunnel, marginPerTool, discreteWeeks, growth, payerTrend, payerFacts, concentration, quietPayers, activatingSlugs, interpret,
  trailingQuietWindow,
  startOfIsoWeek,
  cashVsTrialBreakdown,
} = await import("../src/lib/metrics/commercial.js");
const { windowOf } = await import("../src/lib/metrics/metrics.js");
const { closeDbPool } = await import("../src/db/index.js");

const eur = (c: number) => `€${(c / 100).toFixed(2)}`;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

async function main() {
  const now = new Date();
  const asJson = process.argv.includes("--json");

  const weeksM = await discreteWeeks(6, now);
  const weeks = weeksM.status === "unavailable" ? [] : weeksM.value;
  // The trend reads cash, like the GOALS rungs and the daily email
  // (DEC-20261220-A); billed usage per week is still printed below.
  const g = growth(weeks.map((w) => ({ ...w, cents: w.cashCents })));
  const payerTrendResult = payerTrend(weeks);

  // The payer questions are answered on the LAST COMPLETED ISO week, for the
  // same reason growth() refuses a partial week for revenue: on a Monday the
  // week in progress is one buyer and a handful of calls, and every reading
  // derived from it -- dependency, repeat, acquisition -- is then a statement
  // about the calendar. Before 2026-08-31 this script asked them of the week in
  // progress and never passed `partialWindow`, so `comparable` came back true
  // on day 1 of 7 and the pack's headline read "the business currently has one
  // customer and one point of failure" off EUR 0.72 across 17 calls.
  //
  // Silencing the false verdict is only half the repair. LESSONS.md F1's
  // transferable lesson is that removing a default asks "what did the old
  // default carry that nothing else now does" -- here, the concentration read
  // itself, which is the most important commercial fact this pack produces. So
  // the headline population moves to the last completed week rather than
  // vanishing every Monday, and the week in progress is still printed, plainly
  // labelled, with no verdict attached.
  const weekStart = startOfIsoWeek(now);
  const lastFullStart = new Date(weekStart.getTime() - 7 * 86_400_000);
  const priorFullStart = new Date(weekStart.getTime() - 14 * 86_400_000);
  const soFar = { from: weekStart, to: now, label: "this week so far" };
  const lastFull = { from: lastFullStart, to: weekStart, label: "last completed week" };
  const priorFull = { from: priorFullStart, to: lastFullStart, label: "the week before that" };

  const freeFunnel = await monthlyFreeFunnel({
    from: new Date(now.getTime() - 90 * 86_400_000),
    to: now, label: "D10: rolling 90 days, grouped by UTC calendar month",
  });
  const margins = await marginPerTool(lastFull);
  const factsM = await payerFacts(lastFull);
  const facts = factsM.status === "unavailable" ? [] : factsM.value.payers;
  const unattributed = factsM.status === "unavailable" ? 0 : factsM.value.unattributedCents;
  const conc = facts.length > 0 ? await concentration(lastFull, facts, unattributed) : null;
  const cashSplit = await cashVsTrialBreakdown(lastFull);

  // Printed for visibility only. `partialWindow: true` is what stops a verdict
  // being drawn from it, and it is passed explicitly rather than left to the
  // default, because the default is false and that is what produced the
  // 2026-08-31 reading.
  const soFarFactsM = await payerFacts(soFar);
  const soFarConc = soFarFactsM.status === "unavailable" || soFarFactsM.value.payers.length === 0
    ? null
    : await concentration(soFar, soFarFactsM.value.payers, soFarFactsM.value.unattributedCents,
        { partialWindow: true });

  const priorFactsM = await payerFacts(priorFull);
  const priorConc = priorFactsM.status === "unavailable" || priorFactsM.value.payers.length === 0
    ? null
    : await concentration(priorFull, priorFactsM.value.payers, priorFactsM.value.unattributedCents);

  // As of now, not as of the last completed week: asked of a week that ended
  // days ago, "has this buyer stopped?" is days stale, and on 2026-09-11 it
  // read the card customer as 9 days quiet at 13.5. The completed-week list is
  // still printed below it, labelled, for comparison.
  const quietM = await quietPayers(trailingQuietWindow(now));
  const quietWeekM = await quietPayers(lastFull);
  // The lookback is clamped to the payer-identity instrument rather than the
  // metric refused, so the narrowing travels with the claim rather than sitting
  // beside it: `interpret()` writes the sentence a founder reads and the JSON is
  // what any other consumer sees, and printing the caveat only on the
  // interactive path left both of those unqualified.
  const quiet = quietM.status === "unavailable" ? null : quietM.value.payers;
  const quietNarrowedSince = quietM.status === "unavailable" ? null : quietM.value.narrowedSince;
  const quietCaveat = quietM.status === "observed" ? quietM.caveat ?? null : null;

  const slugs = conc ? activatingSlugs(facts, conc.newPayerKeys) : [];
  const conclusions = interpret({
    weeks, growth: g, growthBasis: "cash", concentration: conc, quiet, quietNarrowedSince, activatingSlugs: slugs,
    // Only when BOTH windows are comparable. The prior week straddles the day
    // payer identity switched on, so its share is a share of two days' worth of
    // visibility; presenting the move would invent a trend out of coverage.
    priorTopShare: conc?.comparable && priorConc?.comparable ? priorConc.topShare : null,
  });

  if (asJson) {
    console.log(JSON.stringify({
      freeFunnel, margins, weeks, growth: { ...g, basis: "cash" }, payerTrend: payerTrendResult,
      concentration: conc ? { ...conc, newPayerKeys: [...conc.newPayerKeys] } : null,
      cashVsTrial: cashSplit,
      quiet,
      quietNarrowedSince: quietNarrowedSince ? quietNarrowedSince.toISOString() : null,
      quietCaveat,
      activatingSlugs: slugs, conclusions,
    }, null, 2));
    return;
  }
  console.log("Per-tool marginal upstream cost (EUR estimate, matched known-cost cohort; flags after 20 calls):");
  console.log("D10 monthly free funnel", JSON.stringify(freeFunnel));
  console.table(margins);


  console.log("\n═══ COMMERCIAL PACK ═══\n");

  console.log("Discrete weeks (newest first)");
  if (weeks.length === 0) {
    console.log(`  unavailable — ${weeksM.status === "unavailable" ? weeksM.reason.kind : "no data"}`);
  } else {
    for (const w of weeks) {
      const tag = w.partial ? `  [in progress, day ${w.daysElapsed} of 7 — NOT comparable]` : "";
      console.log(`  ${w.startsOn}  ${eur(w.cents).padStart(9)} billed  ${eur(w.cashCents).padStart(9)} cash  ${String(w.payers).padStart(3)} payers  ${String(w.calls).padStart(5)} calls${tag}`);
    }
  }
  console.log(`\nGrowth (cash): ${g.kind}${g.kind === "not_comparable" ? ` — ${g.why}` : ""}`);
  console.log(`Payer trend: ${payerTrendResult.verdict === "insufficient" ? "insufficient completed weeks" : payerTrendResult.sentence}`);

  console.log("\nPayers, last completed week (the week in progress cannot answer these)");
  if (!conc) {
    console.log("  unavailable — no attributable payer in the window");
  } else {
    console.log(`  distinct payers            ${conc.payers}`);
    console.log(`  largest payer share        ${pct(conc.topShare)}  (${eur(conc.topCents)} vs ${eur(conc.othersCents)} from all others)`);
    console.log(`  unattributed revenue       ${eur(conc.unattributedCents)}`);
    console.log(`  new payers                 ${conc.newPayers ?? "cannot tell yet — a buyer active before the identity instrument carries no identity, so it would read as new"}`);
    console.log(`  returning payers           ${conc.returningPayers ?? "cannot tell yet — identity instrument is younger than the lookback"}`);
    console.log(`  bought on >1 day           ${conc.repeatPayers}`);
    console.log(`  days anyone paid us        ${conc.activePayingDays}`);
    console.log(`  revenue traced to a payer  ${pct(conc.attributedShare)}${conc.comparable ? "" : "  (window not comparable — see below)"}`);
    if (priorConc) {
      console.log(`  the week before that       ${pct(priorConc.topShare)} across ${priorConc.payers} payers` +
        (priorConc.comparable ? "" : `  ← NOT COMPARABLE: only ${pct(priorConc.attributedShare)} of that week was traceable`));
    }
  }
  console.log("\nReal cash vs trial credit (last completed week)");
  console.log(`  real cash payers           ${cashSplit.realCashPayers} (${cashSplit.x402Payers} x402, ${cashSplit.fundedAccountPayers} Stripe-funded) · ${eur(cashSplit.realCashCents)}`);
  console.log(`  real cash concentration    top 1: ${pct(cashSplit.realCashTopShare)} · top 2: ${pct(cashSplit.realCashTopTwoShare)}`);
  console.log(`  credit spent by funded accts ${eur(cashSplit.givenCreditSpentByFundedCents)} (top-up bonus, welcome or operator credit: billed, not cash)`);
  console.log(`  trial-credit-only accounts ${cashSplit.trialOnlyPayers} · ${eur(cashSplit.trialOnlyCents)} (welcome credit burn, not cash)`);

  // Deliberately after the verdict block, and deliberately without a verdict.
  // This is the number a reader reaches for on a Monday, so it is shown; the
  // whole point of the 2026-08-31 repair is that nothing is concluded from it.
  if (soFarConc) {
    const w = weeks.find((x) => x.partial);
    console.log(`\nWeek in progress (day ${w?.daysElapsed ?? "?"} of 7 - no conclusion is drawn from this)`);
    console.log(`  payers so far              ${soFarConc.payers}`);
    console.log(`  largest share so far       ${pct(soFarConc.topShare)}  (${eur(soFarConc.topCents)} vs ${eur(soFarConc.othersCents)})`);
  }

  console.log("\nFirst purchase of a new payer");
  if (conc && conc.newPayers === null) {
    // The keys are still populated, but "new" is not answerable yet, so
    // presenting these as activations would launder an unmeasurable claim
    // through a list that looks like evidence.
    console.log("  unavailable — cannot yet tell a first purchase from a returning buyer");
    // NOT "each payer": activatingSlugs() drops anyone seen in the lookback,
    // so this is a subset and printing it beside the payer count invites the
    // reader to pair them. Labelled for what it is.
    console.log(`  (unattributed subset, reference only — excludes payers seen earlier: ${
      slugs.map((s) => s.slug).join(", ") || "none"})`);
  } else {
    console.log(slugs.length === 0
      ? "  none — no new payer this week"
      : slugs.map((s) => `  ${s.slug}  ${s.payers} payer(s)`).join("\n"));
  }

  console.log("\nPreviously paying, now quiet (nothing bought in the last 7 days)");
  if (quiet === null) {
    console.log(`  unavailable — ${quietM.status === "unavailable" ? quietM.reason.kind : ""}`);
  } else if (quiet.length === 0) {
    console.log("  none");
  } else {
    for (const q of quiet) console.log(`  ${eur(q.cents).padStart(9)}  last bought ${q.daysQuiet}d ago`);
  }
  // The lookback is clamped to the payer-identity instrument rather than the
  // metric refused, so the narrowing has to be visible wherever the list is —
  // an unqualified "2 have gone quiet" reads as a complete answer and is a floor.
  if (quietM.status === "observed" && quietM.caveat) console.log(`  (${quietM.caveat})`);
  if (quietWeekM.status === "observed") {
    const first = quietWeekM.value.payers[0];
    console.log(`  for comparison, as of the end of the last completed week: ${quietWeekM.value.payers.length} quiet` +
      (first ? `, the largest ${eur(first.cents)} at ${first.daysQuiet}d` : ""));
  }

  console.log("\n─── THE READING (this is what the brief carries) ───\n");
  for (const c of conclusions) {
    console.log(`  ${c.headline ? "★" : "·"} ${c.text}`);
  }
  console.log("");
}

try {
  await main();
} finally {
  await closeDbPool();
}
