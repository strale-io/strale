# Strale Goals — the document every agent reads first

**Reviewed:** 2026-11-10 (catch-up for weeks 2026-10-26 and 2026-11-02) · next review at each Sunday synthesis · quarterly deep review.

## Mission

The data layer for AI agents: independently tested, audit-logged data sources,
purchasable by agents without human ceremony. Vertical-agnostic; sell what
buyers demonstrate they want.

## The goal that ranks everything

**$2,000/week gross revenue (medium-term).**

**Baseline, measured 2026-08-15 with the canonical external filter:**
**€45.58/week** (last 7d, 641 calls) · €30.02/week (30d average, €128.66 total).
In USD ≈ **$50/week**. The goal is therefore **~40×**, and M1 is **~5×**, not 2.2×.

> **Week of 2026-08-17 (measured 2026-08-22, ISO weeks, canonical population,
> one day still to run):** **€56.89 on 878 calls** — the highest week in the
> series on both counts, and the fourth consecutive rise: 08-03 €27.38 / 451 ·
> 08-10 €39.24 / 620 · 08-17 €56.89 / 878. Earlier weeks for shape: 07-27
> €10.85 · 07-20 €37.98 · 07-13 €27.42. Rolling `revenueCents` agrees and adds
> nothing else: 7d €64.39, 14d €55.31/wk, 30d €36.06/wk — the rate still rises
> as the window shortens, which is what a genuinely rising series looks like.
> Roughly **4× short of M1**, down from 5× a week ago.
>
> **Concentration is the binding constraint and it got worse, not better.**
> `payingActors` over 7d now returns **4 identified wallets with a 99.3% top
> share** — a week ago it was 2 wallets at 94.7%. Three of the four are
> rounding error. M1 needs ≥5 distinct payers with none above 60%, so the
> revenue bar will be cleared long before the concentration bar, and the extra
> wallets appearing did not move the concentration at all. Reading the two
> numbers together: **we are selling more to the same buyer.** A session aimed
> at where a *second* payer comes from is worth more than any capability work
> until that changes.
>
> **Correction to the run of weeks, 2026-08-22.** "Four consecutive rises" is
> wrong; it is **two**. Computed by `growth()` over the same series: 07-13
> €27.42 · 07-20 €37.98 · 07-27 €10.85 · 08-03 €27.38 · 08-10 €39.24 · 08-17
> €56.89 (in progress). Four completed points carry at most three transitions,
> 07-20 → 07-27 is a fall, and the €56.89 belongs to a week with a day still to
> run — so it is neither a record nor a rise yet. The trend is genuinely up and
> the direction is unchanged; only the count was inflated, by eyeballing a table
> that included the partial week. The run is now computed rather than counted by
> hand, and a partial week cannot enter the comparison in either direction.
>
> **Correction to the concentration comparison, 2026-08-22 (the level stands,
> the movement does not).** The "94.7% a week ago → 99.3% now" reading is not sound, and the
> first production run of `metrics/commercial.ts` is what caught it. Payer
> identity only began recording on 2026-08-15, so any window reaching back
> before that divides one visible payer by revenue nothing was attributing:
> measured over discrete ISO weeks, the week of 08-10 reads **19.0% top share
> with only 19.0% of its revenue traceable at all**. Presenting 19% → 99.3% as a
> movement would have been a pure coverage artefact, and the 94.7% figure is the
> same artefact in a milder form. **What survives:** this week is 100%
> attributable and its top share really is 99.3% (€56.49 against €0.40 from
> everyone else across 4 payers). **Whether any of those 4 is new is NOT
> measurable and must not be written down as if it were** — a buyer active in
> July carries no recorded identity, so it is absent from the lookback and reads
> as a first-time buyer. `newPayers` returns null rather than a flattering
> count for exactly this reason; the first honest new-vs-returning split is
> available once the lookback sits entirely after 2026-08-15. That level is the
> finding, and
> it is enough — the conclusion above is unchanged. What we cannot yet say is
> whether concentration is *rising*; the first honest week-on-week comparison is
> available once two full weeks sit entirely after 2026-08-15. `Concentration
> .comparable` now enforces this, so the same comparison cannot be made by hand
> again. Logged as a new instance of failure family F2 in
> [LESSONS.md](LESSONS.md).

> **Week of 2026-08-17, measured 2026-08-23 on its final day: €59.42 on 929
> calls.** The last *completed* week is 08-10 at €39.24 / 620, and `growth()`
> over the discrete series still reads **rising** — two consecutive completed
> rises (07-27 €10.85 · 08-03 €27.38 · 08-10 €39.24), with the week now closing
> ahead of all of them. Concentration is unchanged and total: **4 payers, top
> share 99.3%** (€59.02 against €0.40 from everyone else), 100% of the week's
> revenue traceable to a payer. One payer bought on more than one day; nobody
> else has a pattern. New-vs-returning is still `unavailable` and must not be
> guessed — the lookback for this week reaches back past 2026-08-15, when payer
> identity began recording.
>
> **The concentration risk stopped being theoretical on 2026-08-22.** The x402
> settlement-volume watch paged at 20:47Z: 65 settled transactions in 24h
> against a ~149/day trailing baseline. Measured independently through
> `lib/metrics` on the canonical population, daily external revenue reads
> 08-17 €16.29 / 186 calls · 08-18 €10.97 / 190 · 08-19 €8.72 / 195 ·
> 08-20 €9.29 / 141 · 08-21 €9.32 / 145 · **08-22 €4.74 / 69** · 08-23 (to
> 06:00Z) €0.09 / 3.
>
> **It is not ours, and that was checked rather than assumed.** Four
> independent ways: the settlement state machine is healthy (192 of 195 intents
> reached the terminal `recorded` state; the only 3 failures were on 08-21 at
> 12:54, three minutes apart and before the fall); the 402 challenge path is
> unchanged, with third-party monitor traffic flat across the boundary at 1,535
> refusals in the last 48h against 1,525 in the 48h before; there were two
> failed external transactions on 08-22 and none on 08-23; and a live call to
> `/x402/email-validate` returns a valid challenge. The same payer hash
> (`e9e672ef…`) is still calling — 3 times overnight — so this is one buyer
> slowing, not churning. Their whole basket fell together: `email-validate`
> 151 → 29 → 3 across five days, `keyword-suggest` 37 → 0, `google-search`
> 35 → 9 → 0.
>
> **What is not yet known, and must not be written down as if it were:** whether
> this is a durable decline. It is one full day plus an overnight. The first six
> hours of 08-23 carry 3 calls, and the matched 00:00–06:15Z window on 08-21
> also carried 3 — overnight variance at this volume swamps a one-day signal.
> The read that survives is the one GOALS.md has carried for three weeks, now
> demonstrated rather than argued: **a single buyer is the whole business, and
> when they pause, the business pauses.** The alert's own 24h cooldown means it
> can page again after 20:47Z today if it continues; that is the thing to watch.

> **Read revenue week-over-week, not as a rolling 7d figure.** On 2026-08-17 the
> rolling 7d read €36.64 against the €45.58 baseline and looked like a 20% fall.
> Discrete weeks say the opposite: w-0 €36.64, w-1 €29.98, w-2 €10.85, w-3
> €37.73, and the per-week rate rises monotonically as the window shortens
> (90d €19.67 → 30d €27.95 → 14d €33.31 → 7d €36.64). At this volume a rolling
> window is dominated by which individual days fall in or out. Trend is up.

> An earlier draft of this file said "$115/week". That was a 30-day figure
> relabelled as weekly — caught by cross-provider review 2026-08-15 and
> re-measured against production. Every milestone below is denominated in EUR
> to match the ledger; USD conversion is display-only.

From 2026-12-20 (DEC-20261220-A) every rung is measured in **cash**: the
week's `cashCents` (x402 in full, wallet calls only for the part paid by a
top-up), not billed usage. Top-up bonus, welcome and operator credit spent
are billed but do not count toward a rung, and the payer and concentration
bars use cash per payer too.

| milestone | proves | bar |
|---|---|---|
| **M1 · €230/wk** | conversion works | two consecutive weeks, **≥5 distinct external payers**, no single payer >60% |
| **M2 · €550/wk** | repeat usage + mix | ≥30% revenue from repeat payers |
| **M3 · €1,100/wk** | scale | new experiments cost < 1 session each |
| **M4 · €1,850/wk** (≈$2,000) | the goal | — |

A revenue number alone never clears a milestone — concentration and repeat
matter more than the total at this size. One wallet buying more is not
conversion.

## What we currently know (update as evidence lands)

- **Read 2026-12-05 — a weak Friday, not yet a trend.** Friday 2026-12-04
  brought €10.69 from 3 payers (daily summary), against €16–24 on each of the
  three days before; the largest payer's day was about €5.40, roughly half its
  usual ~€11.70. Week 2026-11-30 at day 6: €85.91 from 10 payers (commercial
  pack); trailing 7 days €126.06 (CEO dashboard), level with the closed week's
  €126.23. Monday's dip recovered the next day; one low day is watched, not
  read. German lookups stay off until the 2026-12-07 reset; OpenRegister's
  terms on caching could not be read (site refuses automated fetches).
  Detail: [operating record](../../handoff/_general/from-code/2026-12-05-checkin-morning.md).

- **Read 2026-12-04 — the bulk-work account tried German company lookups and
  used up the month's free supplier allowance in one sitting.** On 2026-12-02
  the registered account that runs bulk days asked for 41 German company
  records (a list of German trades and engineering firms); 28 were answered,
  9 were correct refusals, and the last 4 met the exhausted OpenRegister
  allowance. German lookups and the three German bundles are switched off by
  the vendor tower until the allowance resets on 2026-12-07 (about 01:30
  Swedish time). The earlier break-even (OpenRegister Pro at €59/month needs
  ~295 paid lookups a month at €0.20) is not met by one 41-lookup day plus a
  second account's ~6 lookups a day, and the standing no-fixed-costs rule
  decides it: nothing bought. Re-open if the account returns to German after
  the reset and exhausts it again within a week. Week 2026-11-30 at day 5:
  €79.80 from 10 payers, on pace with the closed week, so the 12-01 x402 dip
  did not become a trend. Detail:
  [operating record](../../handoff/_general/from-code/2026-12-04-checkin-morning.md).

- **Read 2026-11-24 — the second buyer repeated a bulk day.** The account that
  spent €63 last week, almost all on two days, spent €20.20 on Monday 2026-11-23
  over about 400 calls, against about €1 on its ordinary days. Two bulk episodes
  in six days is the start of a pattern, not yet a habit. The week in progress
  stood at €28.65 from 5 payers after a day and a quarter; no conclusion is drawn
  from a partial week. The same Monday, the largest buyer's 294 concurrent
  address lookups were all refused by the free geocoding source after 21
  succeeded (unbilled); the cause was our own throttle. Detail:
  [operating record](../../handoff/_general/from-code/2026-11-24-checkin-morning.md).
- **Read 2026-11-23 — completed week 2026-11-16: the highest week on record, and
  the first with a real second buyer.** €190.35 from 8 payers (commercial pack;
  the dashboard's trailing seven days agree at €190.64). The largest payer was
  €118.78 (62.4%); one registered account was €63.12, almost all of it on two
  days of bulk work across a dozen tools, after €5.04 the week before; a third
  account was €8.12 on all seven days. Against M1 this is one week at about 83%
  of the revenue bar with the top share just above the 60% limit, so M1 is not
  met and one week is not a trend. Payer count fell from 17 to 8: the long tail
  of one-call buyers thinned while the top three grew. Detail and second
  sources: [operating record](../../handoff/_general/from-code/2026-11-23-checkin-morning.md).
- **Reviewed 2026-11-10 — completed weeks 2026-10-26 and 2026-11-02.**
  The full commercial synthesis and fresh read-only aggregates are retained
  outside this public repository under the founder's financial-data boundary.
  It covers both completed weeks, concentration, repeat use, the retained-payer
  revenue bridge, first-purchase tools, quiet payers, free use and margin gaps.
  The existing milestone definitions and experiment constraints remain in force.
  Next: finish the missing weekly free-caller and listings checks, then apply
  the roadmap's reliability review before further listing expansion. The daily
  summary's first delivery is verified; its observation-period acceptance stays
  open. ChatGPT business verification is deferred by the founder and the draft
  is not a published listing. See the [review checkpoint](../../handoff/_general/from-code/2026-11-10-weekly-revenue-review.md)
  for private evidence locations and the next review window. Earlier dated
  entries below remain historical observations, including partial-week reads.

- **Measured 2026-10-31 — the week in progress looks like a record, but about
  €64 of its €139.57 (day 6) is one-off.** The largest x402 payer ran 1,055
  `mx-lookup` calls in one day on 2026-10-30 (€21.10; two calls in the prior
  nine days), and two registered accounts ran catalogue-wide sweeps (€39.18 and
  €3.33). What remains is about €76, level with the prior two completed weeks.
  Second-sourced: `commercial-brief` largest-payer movement (+€39.51 since the
  previous run) against that payer's `transactions` (+€39.25, 1,435 calls).
  The same payer repeatedly asks `exchange-rate` and `forex-history` for
  currencies our ECB-based sources lack (NGN 17, KES 5 and others; 28 and 14
  failures in two days): unserved demand from the buyer we most depend on.
- **Measured 2026-10-30 — a registered account at an agent-integration
  platform is buying across almost the whole catalogue with its own money.**
  The account (signed up 2026-09-02, €100 card top-up on 2026-09-24) made 339
  paid wallet calls between 2026-10-29T12:36Z and 2026-10-30T06:46Z across 283
  distinct tools, €19.78 captured; its inputs ("QA Fixture Cafe", an
  `example.com/qa-fixture` URL) are not ours (repo grep: no match), so this
  reads as the platform's own automated quality check of a Strale toolkit.
  Second-sourced: wallet holds (314 captured / 49 released across the three
  wallet payers, zero invariant violations) against `transactions` status
  (295 completed, 44 failed for this account). This is also the first real
  traffic through the H4 hold path. Of the 44 failures, most are its own test
  inputs hitting 404s or empty registries (correct refusals); two were our
  bugs (`openapi-validate` crashing on an object spec, `prompt-compress` failing
  on an unreadable model reply, most likely raw newlines, cause unconfirmed — both
  patched in #845), two were the
  robots.txt-refused tools (DQ-42, `price-compare`). One week in progress
  (day 5): €77.08 across 11 payers, top share 63.1% — no verdict drawn.
  Whether it becomes recurring use is the question; no outreach derives from
  this (CHARTER customer-data boundary).

- **Measured 2026-09-11 — revenue fell for the first time in five completed
  weeks, and nine-tenths of the fall is the smaller buyers not coming back.**
  Week of
  08-31 closed at **€58.77 / 1,168 calls** against €73.03 / 1,295; `growth()`
  reads falling, ending the run 07-27 €10.85 · 08-03 €27.38 · 08-10 €39.24 ·
  08-17 €66.31 · 08-24 €73.03. Decomposed through `payerFacts` over both
  discrete weeks (second source to `commercial-brief.ts`, which agrees on every
  total): the largest buyer went **€55.49 → €54.26** (−€1.23, flat); everyone
  else went **€17.54 → €4.51** (−€13.03 of the −€14.26). Ten payers, top share 92.3%, two bought on more than one
  day, someone paid on all seven.

  *The week in progress (day 5 of 7, no verdict drawn):* €38.97 across 11
  payers, top share 94.5%. The largest buyer's daily rate is ~€8.7 against
  ~€7.8 last week — steady, which is what makes the concentration bar the only
  bar that matters.

  *Two facts worth carrying, both small.* One wallet other than the largest has
  now bought in **three separate weeks** (08-27, 09-06, 09-10; €4.20 in all,
  address, search and bank-code utilities) — the only cross-week habit outside
  the largest buyer, and again a general utility rather than the compliance
  wedge. And the card customer has been silent **thirteen and a half days**
  (last purchase 2026-08-28T19:16Z), against a previous longest gap of two.

  *German, closed as a watch.* OpenRegister's allowance reset and the tower
  restored `german-company-data` and the three German bundles at
  2026-09-06T23:46Z, verified on the rail. The largest buyer has **not** returned
  to German since (one unrelated paid lookup on 09-10, a correct not-found), so
  the trigger set on 08-27 — re-open only if the reset is exhausted again
  immediately — did not fire, and that verdict stands. 498 of 500 credits
  remain.

- **Measured 2026-09-11 — screenshots and PDFs have failed on every call since
  2026-08-26, and the monitors said everything was healthy.** Screenshots and
  PDFs: 52 of 52 refused, 20 of them paying. Page extraction and company
  enrichment, which call the browser the same way: 8 more paying calls failed.
  28 paying customers in all, none charged. The cause is a key replaced on
  2026-08-25 to satisfy a monitor that was reading the wrong account; the fix is
  one setting, blocked only on a Railway sign-in (DECISION-QUEUE DQ-31). Worth
  knowing when reading any capability's history in that window: the capabilities
  that use the browser only as a last resort (reading pricing pages, reviews,
  policies and the like) kept answering from their plain-fetch tiers, so their
  numbers look normal while pages that need a real browser may quietly have got
  worse. That degradation is not measured and is not claimed. Evidence: `archive/receipts/2026-09-11-audit-browserless-credential-outage.json`;
  mechanism in LESSONS.md F7 incident 10 and F5 incident 10.

- **Correction, measured 2026-09-06 — four fifths of what the entry below calls
  a refusal was not a refusal. It was our German data vendor's free allowance
  running out in the middle of the customer's list.** Read twice, read-only
  against production, once through the sanctioned caller-class tool
  (`who-called.ts --slug german-company-data --days 13 --errors`) and once as a
  per-day breakdown over `populations.ts`'s own external-customer filter. Both
  agree, and every one of the 195 calls falls on **2026-08-24**:

  | outcome | calls | share of the day |
  |---|---|---|
  | answered | 36 | 18% |
  | **`OpenRegister returned HTTP 402: Payment Required`** | **127** | **65%** |
  | refused — no confident registry match | 17 | 9% |
  | refused — several registrations tie | 15 | 8% |

  So the entry below is right that the customer walked away and right that the
  32 genuine refusals are correct behaviour, and **wrong about what lost the
  workload**. Two thirds of their list met "Payment Required" from us. The
  refusal-shape change it names as "the highest-value open product change we
  have" addresses **32 of 159 failures**; the vendor allowance addresses 127.
  A second consequence, in the entry further down that priced OpenRegister Pro:
  it computed break-even against the **36 calls we answered** (€7.20) rather
  than the **195 the customer asked for** (€39.00 at list price), which is the
  same wrong-denominator shape this file has now recorded several times. The
  conclusion "not justified" may still be right — it rests on one day that has
  never repeated — but it rested on the wrong number.

  **Nothing is bought or changed on this today**, and that is deliberate rather
  than blocked: the free allowance resets **2026-09-06T23:40Z**, and whether
  this customer returns to German afterwards is measurable within a day. The
  trigger the 08-27 entry set — "re-open if the free reset is exhausted again
  immediately" — is the right one and now has the right arithmetic behind it.

- **Measured 2026-09-06 — last week's fall in concentration has not repeated,
  and the buyers who caused it did not come back.** The week of 08-24 closed at
  €73.03 across 13 payers with the largest at 76%, and that was read as
  diversification beginning. The week of 08-31, on its final day (€51.56, 9
  payers), reads **98.6% top share — €50.85 against €0.71 from everyone else**.
  Computed twice: once by `commercial-brief.ts` on both discrete weeks, once as
  a per-payer carry-over through `payerFacts` on the same population.

  The carry-over is the finding, not the percentage. Of the €17.54 that
  everyone-but-the-largest paid in the 08-24 week, **€16.58 came from three
  buyers** — the card account (€9.09), and two wallets at €5.44 and €2.05. This
  week those three paid **€0.47 between them**, and two of them nothing at all.
  Five wallets appeared that were not there last week; all five bought once,
  for €0.02 to €0.05. So last week's thirteen payers were one habitual buyer
  plus three short bursts plus nine trials, and the reading "we added buyers
  without losing the big one" survives only in the trivial sense.

  *Stated with its limit:* the 08-31 week still had ~18 hours to run when this
  was measured, so it is not a completed-week comparison and no verdict is
  drawn from the total. €0.71 across six days does not become €17.54 in
  eighteen hours, which is what the concentration statement rests on.

- **Measured 2026-09-05 — the largest customer brought us a new workload, we
  refused 82% of it in a single day, and they have not come back to it since.**
  *(Superseded in its causal account by the 2026-09-06 correction above; the
  refusal analysis in it stands for the 32 calls that were actually refusals.)*
  On **2026-08-24** the wallet behind ~€175 of the last 30 days' revenue ran
  **195 `german-company-data` calls**. 36 completed; **159 were refused**. Every
  refused query is a German insurance broker by name — "Beckmann
  Versicherungsmakler GmbH", "Assekuranz Stahl GmbH", "Martens & Prahl" — so
  this is one buyer working a list, not scattered traffic. In the twelve days
  since: **zero German calls**, while the same wallet keeps buying 160–320 calls
  a day of everything else. `german-company-data` is the **only** thing in their
  basket that fails: email-validate 1631/1631, google-search 297/297,
  keyword-suggest 204/204, startup-domain-check 159/159, image-to-text 92%,
  german-company-data **18%**.

  **Nobody was charged for the refusals.** Revenue is `status = 'completed'`
  only, so the €7.95 of list price attached to those 159 rows is *demand we
  declined to serve*, not money taken — **4.4 times the €1.80 we earned on the
  36 we answered**. (Both figures are the single day. An earlier draft of this
  entry paired the day's refusals with the 30-day earnings, €1.85 on 37 calls,
  which silently mixed two windows in one sentence; the 37th completed call was
  an unrelated German lookup earlier in the month. Caught by independent review,
  2026-09-05.)

  **The refusals are correct and must not be weakened.** `pickByName` refuses
  when two distinct German registrations tie at the same confidence, because
  "Otto GmbH" and "Otto GmbH & Co KG" are separate legal entities with separate
  liability, and silently returning one is the #161 wrong-company class that
  FI/NO/EE/CH were already fixed for. For a KYB product, returning the wrong
  entity is worse than returning nothing. Trust is the product.

  **What is actually broken is the shape of the refusal, not the decision to
  refuse.** The candidates already exist — `pickByName` lists up to four of them,
  with register type, register number and company_id — and then embeds them in
  the prose of a thrown `Error`. An agent buyer cannot act on an English
  sentence. The same information returned as structured candidates would turn
  "we refused" into "here are your two options, call again with this id", which
  the caller's own agent can resolve on the next request without a human.
  That is the highest-value open product change we have: it is pointed at the
  one buyer who already pays us most, it costs no trust, and the evidence for
  it is a measured workload rather than a guess.

  *Sequencing note:* this cannot be verified end-to-end until **2026-09-06
  23:40Z**, when OpenRegister's free allowance resets — see the next entry. The
  refusal logic itself is a pure function of (query, results) and is unit-
  testable today; only the live path has to wait.

- **Measured 2026-09-05 — the largest category of "failure" against real
  customers is us correctly declining to answer, and nothing measures it.**
  Every external capability with **≥20 real calls in 30 days and under 75%
  completion** — the whole list, not a sample:

  | capability | external calls | completed | declined, at list price |
  |---|---|---|---|
  | `german-company-data` | 196 | 19% | €7.95 |
  | `product-reviews-extract` | 25 | 8% | €5.75 |
  | `brazilian-company-data` | 33 | 64% | €0.60 |
  | `url-to-text` | 49 | 71% | €0.28 |

  **€14.58 of declined demand in 30 days**, against €252.87 of external
  revenue in the same window — so about one euro refused for every seventeen
  earned. And on inspection **not one of these is a defect**:
  `german-company-data` refuses ambiguous entity matches (above);
  `product-reviews-extract` refuses Trustpilot **14 times** because its Terms of
  Service prohibit automated access, which is DEC-20260428-A (now DEC-20261023-A) working exactly as
  written, plus 404s and 403s that are the caller's URLs and someone else's bot
  protection. Nothing here is owed a bug fix.

  **The finding is the missing instrument, not the capabilities.** Completion
  percentage — the number the quality floor acts on, and the number a trust
  surface displays — cannot tell "we broke" from "we declined". It scored a
  correct ToS refusal, a correct ambiguity refusal and a caller's 404 the same
  way, and on `german-company-data` that arithmetic reached 21% and produced a
  deactivation proposal against a capability doing precisely what it was built
  to do. The burst guard is what stopped it, and a burst guard is a timing
  accident, not a semantics fix.

  Two things follow, and they point in opposite directions, which is why they
  need separating rather than averaging. A refusal is **not** a quality signal
  and must stop being counted as one. A refusal **is** a demand signal, and a
  good one: 14 requests for Trustpilot is a customer telling us which review
  source they want, and the answer is a licensed one, never a doctrine
  exception. We currently throw both signals away in the same subtraction.

- **Measured 2026-09-05 — German company data is suspended until 2026-09-06,
  and both automatic mechanisms behaved correctly.** OpenRegister reads
  **0/500 credits** with no overage on its free plan; the vendor tower
  auto-suspended `german-company-data` and the three German bundles
  (`invoice-verify-de`, `kyb-complete-de`, `kyb-essentials-de`) on **2026-08-25
  16:07Z**, "until OpenRegister reports usable credits", observed reset
  **2026-09-06T23:40Z**. It restores itself; nothing is owed.

  **Correction to the obvious hypothesis, which was mine and was wrong.** The
  capability shows `x402_enabled = false`, and the natural read — given that
  this repository has a tracked family for exactly it — is that the quality
  floor delisted a capability for refusing bad input. **It did not.** The floor
  evaluated it in `enforce` mode on 2026-08-24 and again on 2026-08-25 and both
  times recorded `flagged_only`, `quarantined: []`, with the reason "completion
  21% on 179 eligible calls/30d, but counted failures span only 1 day(s) (< 2) —
  burst, not a trend; deferred". The burst guard is there for precisely this
  shape and it held. The delisting is the **vendor suspension**, and that is
  correct too — a capability whose upstream has no credits should not be sold.

  Worth keeping because the wrong version is more memorable than the right one:
  a capability can be off the paid rail for a reason that has nothing to do with
  its quality, and `x402_enabled = false` alone does not say which. The
  distinguishing evidence is in `health_monitor_events`, not in the flag.

  *Also worth noting on causation:* the customer's last German attempt was
  **2026-08-24**, and the suspension landed **2026-08-25**. They stopped
  before we turned it off. The suspension did not cost us this workload; the
  18% success rate did.

- **Measured 2026-09-04 — the card customer's silence is now seven days, and a
  day-by-day payer series says it is not a measurement artefact.** Every day
  from 2026-08-22 to 2026-09-03 was resolved to its payers through
  `lib/metrics`'s `payerFacts`. `provider@dlgt.io` bought on 08-23 (EUR 2.00),
  08-25 (EUR 3.09), 08-26 (EUR 3.00) and 08-28 (EUR 3.00) — never a gap longer
  than two days — and **nothing since**. This is a second, independent route to
  yesterday's finding: yesterday read it off a distinct-payers-per-day count,
  today off the per-payer series itself, and they agree.

  Still a fact and still not a verdict, for the same reason as yesterday: four
  active days of history make a seven-day gap weak evidence, and the week
  closing **2026-09-06** is what settles it. What is new is only that the gap
  grew and that a different instrument confirms it.

  *Meanwhile the concentration picture has not improved in the week in
  progress.* At day 5 of 7 the largest buyer holds 98.7% (EUR 47.44 against
  EUR 0.61 from six others), against 76.0% in the last completed week. **That
  comparison is not made**, and is recorded here only so a later session does
  not make it: a partial week against a whole one is the artefact this file has
  rejected three times. The 09-06 close is the first honest reading.

- **Measured 2026-09-03 — the "who has stopped buying" instrument returned a
  value for the first time, and the buyer worth watching is not in it.**
  `quietPayers` had never once answered: it demanded the payer-identity
  instrument (2026-08-15) cover a full 90-day lookback, which it will not do
  until mid-November. That refusal is right for `newPayers`/`returningPayers`
  and wrong here, and the difference is the error direction — a pre-instrument
  buyer reads as *new* (flattering, so gate it) but is simply *invisible* among
  the quiet (pessimistic, so a narrowed lookback under-reports rather than
  invents). The lookback is now clamped to the instrument and the narrowing
  stated in the caveat. First reading over the last completed week: **one quiet
  payer, €0.30, nine days silent** — a trial, not a buyer. Read it as a floor.

  *What the metric deliberately cannot see yet, and it is the thing that
  matters.* `provider@dlgt.io` — the card customer, and the only registered
  buyer whose behaviour DQ-21 left as the sole instrument — **has bought nothing
  since 2026-08-28**. Twelve of their calls were `competitor-compare` at €1.00,
  which is the multi-entity-comparison evidence this file already leans on. Six
  days against a previous longest gap of two. It does not appear above because
  the metric judges the last *completed* week and 08-28 falls inside it; the
  in-progress week is not judged, on purpose. **This is a fact, not yet a
  verdict** — with three active days of history a gap is weak evidence, and the
  week closing 2026-09-06 is what settles it. Corroborated independently by the
  daily external-payer series, which ran at 4 distinct payers a day through
  08-29 and reads 1 on both 09-02 and 09-03.

- **Measured 2026-08-31 — the first honest week-over-week concentration
  comparison the company has ever been able to make, and dependence fell.**
  Two consecutive *completed* ISO weeks now sit entirely after the payer-identity
  instrument switched on (2026-08-15), which is the condition this file has been
  waiting on since 08-22. Both are 100% attributed and both return
  `comparable = true`:

  | completed week | revenue | payers | largest share | non-top buyers who returned |
  |---|---|---|---|---|
  | 2026-08-24 | €73.03 / 1,295 calls | 13 | **76.0%** (€55.49 vs €17.54) | **3** |
  | 2026-08-17 | €66.31 / 1,000 calls | 5 | **96.4%** | 0 |

  Revenue is rising for the fourth completed week running. **The share reading
  is the more important one:** 96.4% → 76.0% is a real movement between two
  comparable windows, not the coverage artefact this file rejected twice before.
  The M1 concentration bar (no payer above 60%) is still not cleared, but it has
  moved for the first time.

  *The count still overstates the customer base, in the same way as yesterday.*
  Thirteen payers is four buyers and nine trials: €55.49 / €9.09 / €5.44 / €2.05
  account for €72.07 of the €73.03, and the remaining nine wallets spent €0.96
  between them, one day each. Quote four.

  *The signal worth acting on:* three buyers other than the largest bought on
  more than one day — up from zero the week before. That is the first evidence
  of a second habit forming, and it is what a second payer looks like at the
  start. New-vs-returning remains `unavailable` and must still not be guessed.

- **The instrument that produced the above was itself wrong on 2026-08-31, and
  the failure direction was pessimistic.** The commercial pack answered the
  payer questions on the *week in progress*. Run on a Monday it read one buyer,
  100% share, and emitted as its headline "the business currently has one
  customer and one point of failure" — from €0.72 across 17 calls — while also
  reporting that nobody had bought on more than one day. Both statements are the
  exact inverse of the truth above. `concentration()` had computed
  `partialWindow` all along and its own comment predicted this outcome word for
  word; nothing read the field and the caller never set it. Repaired: the payer
  questions now run on the last completed week, as `growth()` already does for
  revenue, and a partial window states no verdict at all. Logged as
  [LESSONS.md](LESSONS.md) F2.

- **Measured 2026-08-30. "Twelve payers" is four payers and eight trials — and
  the two genuinely new ones did not come through the compliance wedge.**
  Rolling 7d, canonical population via `lib/metrics`: €75.84 across 12 paying
  identities, 100% attributed. The distribution is the finding, not the count:
  `x402:e9e672ef71` €56.55 (74.6%), the card customer `user:e3c68534` €11.09,
  `x402:35f8dfc00f` €5.44, `x402:6bfcaec686` €2.05 — and **eight further
  wallets that spent €0.62 combined**, one day and one or two calls each. Any
  plan built on "twelve customers" is built on eight trials. Real buyers: four,
  up from one.

  **Do not quote a week-over-week concentration movement.** `concentration()`
  returns `comparable = false` for this window (`partialWindow = true`), which
  is precisely the guard that exists because the module's first production run
  read 99.3% against a prior 19.0% where the prior figure was an artefact of
  identity coverage. The within-week distribution above needs no cross-window
  comparison and is what should be cited.

  **The strategic part: entry capabilities.** The card customer entered through
  `competitor-compare` — confirming the multi-entity comparison as *the*
  experiment, exactly as the DQ-21 consequence below predicted. But the two new
  non-trivial wallets entered through **`address-geocode` (€5.44)** and
  **`image-to-text` (€2.05)** — general-purpose utilities, not company-data or
  compliance. Corroborated by the 90-day external top sellers, which are led by
  `email-validate`, `google-search`, `serp-analyze`, `brand-mention-search` and
  `image-to-text`; `competitor-compare` is the only company-data-adjacent slug
  in the top eight, at €10.00 on 10 calls.

  **What this does and does not license.** Two buyers in one week is a hint, not
  a verdict, and it is *not* grounds to retire the compliance wedge — that is a
  DEC-level change. It is grounds to stop treating further KYB country
  build-out as automatically the highest-value next capability. If a third and
  fourth non-trivial buyer also arrive through general utilities, the ranking
  in this document should change explicitly rather than by drift.

  **Also confirmed: the card customer's return is a habit.** Four separate
  buying days in the window, €11.09 — not the single episode the 08-29 brief
  could only call "the beginning of". A fifth and sixth buying day makes
  `competitor-compare` the clearest build signal we have.

- **We will not be asking the card customer why they stopped — Petter declined
  the outreach on 2026-08-28 (DQ-21), and that decision reranks the work.** The
  08-28 recommendation was to write one short note on 04-09 if they were still
  silent; declined. The charter's boundary (no outreach from transaction
  evidence; a registration is a relationship, a payment is not) is unchanged and
  remains the operative default, so this is not a narrow exception to a
  permissive rule — it is the strict rule holding.

  **The consequence is the useful part.** The cheap way to learn why our only
  card-paying customer went quiet is closed, so the *only* remaining instrument
  is their behaviour. That promotes the multi-entity comparison from "strongest
  product lead" to **the actual experiment**: they paid €3.00 and waited ~45
  seconds to assemble by hand a three-way comparison we sell only pairwise, and
  building it is now the only lever we have on whether they return. It is also
  falsifiable in a way asking them is not — if we ship it and they still do not
  come back, the hypothesis that the product shape was the problem is wrong, and
  that is worth more than an answer we would have had to take on trust.

  Do not re-raise the outreach question as a standing policy item. Raise it only
  for a concrete case the charter genuinely does not resolve.

- **The single-buyer dependency broke this week, and the sound way to say so is
  in euros rather than in a percentage** (measured 2026-08-28, canonical
  external population, `lib/metrics`). Revenue from *everyone except that
  week's largest payer*, by discrete ISO week: 07-13 €0.00 · 07-20 €2.15 ·
  07-27 €0.45 · 08-03 €0.73 · 08-10 €7.47 · 08-17 €2.40 · **08-24 €14.03 with
  two days still to run.** That already beats every completed week in the
  series, and the previous best was €7.47. Distinct payers over the same two
  weeks: 5 → 9.

  **Why this comparison is legitimate where the concentration ratio is not.**
  `Concentration.comparable` returns false on the current window because it is
  a partial week, and it is right to: the *ratio* on a Tuesday is an artefact
  of which days have elapsed. But an absolute count of euros from non-largest
  payers in a partial week can only **understate** the completed week, and the
  same holds for a payer count, which only accumulates. So the direction is
  safe in a way the percentage is not. The top share does read 70.7% against
  last week's 96.4%; that pair is **not** written down here as a movement, per
  the correction of 2026-08-22.

  **The largest buyer did not shrink to produce this.** `e9e672ef719ee934` ran
  €9.13/day across the completed week of 08-17 and €8.08/day across the four
  completed days of 08-24 — an 11% per-day difference at a volume where a
  single day moved 3.4× in either direction last week, so it is noise and is
  not reported as a decline. The business grew *around* its largest buyer
  rather than away from him. That is the first evidence for M1's concentration
  bar since the bar was written.

- **Our only card-paying customer stopped while still funded, which is a
  different fact from the one the 08-27 brief was watching for** (measured
  2026-08-28). `provider@dlgt.io` last bought at 2026-08-26T19:02:51Z. Their
  wallet still holds **€3.91** — roughly four more purchases of the thing they
  actually buy — and it has not moved for two days.

  The 08-27 read framed the next event as *"they run out in days; watch for a
  second top-up"*. They did not run out. **Nothing on our side turned them
  away, and that was checked rather than assumed:** 19 transactions, every one
  `completed`, zero rows in any other status, zero `failed_requests`, no error
  string on any row. So the honest statement is that we have no evidence of a
  cause, and the absence is itself the finding — a customer who stops while
  funded and unblocked is a demand or fit signal, not a reliability one.

  **What their calls cost them in time is the one lead worth pulling.** Every
  `competitor-compare` call they made took between 11.9 and 15.0 seconds
  (14,949 · 14,276 · 14,056 · 11,892 · 14,791 · 14,776 · 14,855 ms). Their
  final session was three of those inside 49 seconds — the hand-assembled
  three-way comparison the 08-27 entry identified — so the shape they want
  costs them **€3.00 and about 45 seconds of waiting**. A multi-entity
  capability would be cheaper for them on both axes and cheaper for us on page
  fetches. Note for anyone tempted to file this as a defect: the capability
  declares `avg_latency_ms = 15000`, which is above `/v1/do`'s 10s async
  threshold, so these route async and the 15s in-transaction ceiling does not
  apply. No timeout has been demonstrated, and none is claimed here.

- **E4 is at day 10 of 14 with zero external sales across all four bundles**
  (measured 2026-08-28; kill criterion fires 2026-09-01). The control
  `lead-email-verify` is the only bundle selling at all — 8 external orders
  for €1.60 since 08-18, last sale 08-24 — and it is itself quieter than the
  week before (26 orders in the week of 08-17, 3 so far in the week of 08-24).
  **That weakens the inference the kill criterion is about to license:** "the
  four do not sell" and "bundle traffic is down generally" are not
  distinguishable from this data alone. Whoever closes E4 on 09-01 should say
  which of the two it is, or record that it could not.

- **Correction to the entry below, 2026-08-27: the card customer's money goes
  to competitive intelligence, not to compliance — and their runway is days,
  not weeks.** Measured per-day over the canonical external population. They
  have now been active on **three** days, the third being 08-26, which no
  session was watching: 08-23 two calls €2.00 on trial credit; 08-25 fourteen
  calls €3.09; **08-26 three calls €3.00, all `competitor-compare`**. Zero
  failures throughout.

  **€7.00 of the €10.09 they have spent — 69% — is `competitor-compare` at
  €1.00 a call.** The eleven-capability compliance burst that the 08-25 entry
  built its conclusion on was 12 calls for **€1.09 in total**, at €0.02–€0.25
  each, and the very next day they went back to the expensive capability. Under
  GOALS' own "follow the money" rule this customer is a competitive-intelligence
  buyer who *sampled* compliance once. What survives from 08-25: a card payer
  exists, they are an agent integration, and compliance got its first
  supporting evidence rather than only the argument. What does not survive:
  "they are buying the compliance wedge" as a description of their spending.

  **Their wallet holds €3.91** — under four more `competitor-compare` calls.
  The 08-25 correction that replaced "wait for a second payment" with "watch
  the balance" was right, and its own estimate ("weeks of the cheap compliance
  checks they mostly buy") is superseded by the same evidence: at their actual
  basket this is days.

  **They are assembling N-way comparisons by hand, and paying three times for
  it.** All three 08-26 calls were *different* domain pairs covering three
  companies, inside 49 seconds — every pairwise combination of a three-company
  set. Our catalogue sells only pairwise, so a three-way question costs them
  €3.00 and costs us six page renders across three distinct domains. This is
  demonstrated, paid-for demand for a multi-entity comparison from the only
  customer who has ever paid us by card, and it is the strongest product lead
  on the board. Not yet built; a new slug goes through the onboarding pipeline
  (DEC-20260320-B).

  **What is still NOT established:** that they are a durable customer. Three
  days and €12. The honest next measurement is unchanged — a second top-up —
  and it is now close enough to observe rather than to wait for.

- **The 24h `competitor-compare` result cache is confirmed working in
  production** (2026-08-27), closing the `unverified:` the 08-25 handoff filed
  because `STRALE_API_KEY` is dead. Production traffic settled it without a
  key: the same input at 08-25 08:43:28Z and 08:44:05Z returned
  `cache_hit=false` then `cache_hit=true, cache_age_hours=0`. Self-second-
  sourcing — the `cache_hit` field exists only in the post-`f992fd5` build, and
  every earlier row has it null, so the rows also evidence which build served
  them. The exercising account was internal, so this is our own production
  call, not a customer's. Note for anyone reasoning about its value: **the
  cache cannot help the card customer**, who never repeats a pair. Its value is
  against the double-charge shape (same pair twice in 43 minutes, 08-25) that
  prompted it.

- **The German suspension costs €1.80, from the buyer who is already ours**
  (measured 2026-08-27). All 36 external `german-company-data` calls landed on
  a single day, 2026-08-24, and every one came from `e9e672ef719ee934` — the
  dominant wallet, not a new customer. OpenRegister Pro at €59/month needs
  ~295 paid calls/month to break even against a corrected €0.20 price; one day
  of 36 calls is €7.20. Buying it is not justified and is therefore **not a
  founder decision**. Re-open only if the 2026-09-06 free reset is exhausted
  again immediately.
  *Denominator corrected 2026-09-06:* the €7.20 counts the calls we **answered**.
  The customer **asked for 195** that day — €39.00 at list price, two thirds of
  a month's subscription in one day — and 127 of the 159 failures were this
  vendor's exhausted allowance, not a refusal. See the correction at the top of
  this section. The verdict is left standing rather than reversed, because it
  still rests on a single day that has not repeated; only its arithmetic is
  replaced.

- **The first customer to pay us by card arrived, and they are buying the
  compliance wedge — not the growth cluster** (measured 2026-08-25). A domain we
  had never seen registered at 2026-08-23T21:12Z, spent the €2 trial credit on
  `competitor-compare` within six minutes, and then on 2026-08-24T23:58Z **paid
  €10.00 through Stripe** and resumed buying immediately. 16 paid calls, €5.09
  spent, **zero failures**, across two separate days. Their user agents are
  `Python-urllib`, `python-httpx` and `curl` — an agent integration, not a
  person clicking.

  **This is the only Stripe top-up in the last 120 days.** Every euro before it
  arrived over x402. Second-sourced four ways: the wallet ledger shows the
  trial-credit grant, the two trial purchases, the €10.00 `top_up` carrying a
  Stripe session id, and the purchases after it; the domain is outside
  `INTERNAL_EMAIL_SUFFIXES`, so the canonical filter counts them as external by
  the same rule every revenue number uses; it is the only account on that
  domain; and there are no failed calls to explain away.

  **What they bought contradicts a claim this file has carried since
  2026-08-16.** "All revenue is one cluster — SEO and growth research" is no
  longer true. After topping up they called `pep-check`, `insolvency-check`,
  `vat-validate`, `lei-lookup`, `uk-company-data`,
  `uk-disqualified-director-check` and `us-company-data` — the KYB/compliance
  wedge, in one burst of seven capabilities inside five seconds, which is a
  screening workflow. DQ-9 (Petter, 2026-08-16) declined to re-point the company
  at SEO/growth and keep compliance's investment. That decision now has its
  first supporting evidence rather than only the argument.

  **What is NOT established, and must not be written down as if it were:** that
  this is a durable customer. It is two days and €10. The honest next
  measurement is whether they top up a second time.

- **The 2026-08-22 "the business pauses when one buyer pauses" scare did not
  become a decline** (re-measured 2026-08-25 per-day through `lib/metrics`):
  08-17 €16.29 · 08-18 €10.97 · 08-19 €8.72 · 08-20 €9.29 · 08-21 €9.32 ·
  **08-22 €4.74** · 08-23 €6.98 · **08-24 €11.51** · 08-25 €3.90 by 05:40Z.
  The dip was one day. The week of 08-17 closed at **€66.31 on 1,000 calls** —
  the highest week in the series — and `growth()` over the discrete completed
  series reads **rising**, now three consecutive completed rises (07-27 €10.85 ·
  08-03 €27.38 · 08-10 €39.24 · 08-17 €66.31).

  The GOALS entry written on 08-23 was right to refuse to call one day a trend,
  and the refusal is what kept a wrong conclusion out of the record. Worth
  keeping as the worked example: **at this volume a single day is inside the
  noise in both directions**, and the alert that paged at 20:47Z on 08-22 was
  measuring variance, not churn.

  Concentration in the current partial week reads 79.3% top share across 5
  payers against last week's 96.4% across 5. **That is not a comparison and must
  not be presented as one** — `Concentration.comparable` returns `false` on the
  current window because it is a partial week, which on any Monday or Tuesday
  reads as a movement that is purely an artefact of which days have elapsed. The
  first honest read is after this week closes.

- **An agent that asked for something we sell, the way we tell agents to ask,
  got HTTP 500 — for five and a half months** (found and fixed 2026-08-23,
  `e8c36cb`). `/v1/do` takes either a `capability_slug` or a free-text `task`.
  The unauthenticated auth gate was entered only in the first case, so a caller
  who *described* what they wanted matched normally, fell past every anonymous
  branch, and landed in the paid path with no user; the wallet read threw and
  the top-level handler answered `internal_error`. Verified against production
  before the change: `{"task":"search the web for news"}` → 500,
  `{"task":"take a screenshot of this page"}` → 500,
  `{"capability_slug":"google-search"}` → 402 with a price. So the rail worked
  for anyone who already knew our slugs and returned an error to everyone else
  — and `task` is what the MCP server, the SDKs and the docs all tell an agent
  to send. Live since `1e8ebe6` (2026-03-08), the commit that added the gate.
  After the fix, on production: the screenshot task now returns **402 quoting
  $0.054 USDC**, and the search task returns the 401 that names the free
  capabilities.

  This bears directly on E1 and on "176 agents/week reach MCP; ~0 converted".
  It does not by itself explain zero conversion — arrivals are dominated by
  monitors and indexers, and nothing measures how many arrivals took the
  task-shaped route — so it is **a wall that was there**, not the wall. The
  honest follow-up is to attribute anonymous `/v1/do` arrivals by shape, which
  nothing does today.

- **The failure taxonomy's default direction is the F1 root cause, and it is now
  measured rather than argued** (2026-08-23, `scripts/f1-failure-attribution.ts`).
  Every distinct error string a failed transaction has carried in the 90-day
  window, run through `classifyTransactionFailure`: **541 strings, 280,945
  calls.** 154 strings and 47,582 calls land in `internal` — "everything else,
  OUR bug until proven otherwise" — which is the only class the quality floor
  counts against a capability. Applying deliberately conservative rules that
  claim a string only on positive evidence it is *not* about our code,
  **82.0% of those calls (39,039 of 47,582) are misattributed**, and that is a
  lower bound because anything unclaimed stays in "possibly ours". The largest
  single member is `fetch failed` — 13,874 calls across 26 capabilities, still
  arriving today — a bare runtime transport error that by construction says
  nothing about our logic. Also inside: 2,438 calls of **our own guards
  refusing correctly** (the paid-API budget guard, the redirect limiter, the
  reserved-IP-range refusal, documented coverage limits).

  Second-sourced on a different population: external paid traffic only, the
  only traffic the floor acts on. 446 failed calls, 92 of them `internal`; the
  same conservative rules claim 25%, and the bulk of the remainder is a vendor
  API quoting the *caller's* bad URL back at us ("Unable to download the file.
  Please verify the URL") — not claimed by the rules because the string names
  the vendor's error type rather than ours.

  **The repair is designed and deliberately not shipped today.** `internal`
  must stop being the fallback: it should be reachable only by positive match,
  with an `unclassified` class that leaves the correctness denominator and
  surfaces as an evidence shortfall so it is visible rather than silent. That
  touches `execution-outcome.ts` (WP4's authority, which writes
  `counts_against_capability` into the durable fact table) and
  `jobs/quality-floor.ts` — both under concurrent modification by the
  remediation programme — and LESSONS.md's three-strike rule forbids shipping a
  seventh single-string patch in its place. One thing checked and found *not*
  to be a blocker: both branches of `classifyExecutionOutcome` already set
  `billable: false`, so widening what the floor ignores does not change what
  any customer is charged.

- **176 agents/week reach MCP; ~0 converted.** The wall was a web signup form;
  fixed 2026-08-15 (#249) — x402 pay-per-call is now advertised at the point of
  refusal. Measure whether it moves.
- **x402 buyers buy utility primitives** (google-search, email-validate,
  keyword-suggest, translate), not the KYB wedge. Follow the money.
- **All revenue is one cluster — SEO and growth research.** Measured 2026-08-16:
  €129.09 over 30 days, which is half of the last 90 days' €252.73, so it is
  accelerating. The six biggest earners (`google-search`, `serp-analyze`,
  `email-validate`, `email-deliverability-check`, `brand-mention-search`,
  `keyword-suggest`) had **zero** failures. Of 98 active bundles exactly one is
  still selling — `lead-email-verify`, 60 sales, €0.20 — and it is a growth
  bundle; the €2.50 compliance bundles sold in April and stopped. Bundling
  raises revenue per call ~6.7× (`email-validate` €11.01/368 calls vs
  `lead-email-verify` €12.00/60).
- **Asked and answered, do not re-raise:** whether to re-point the company at
  SEO/growth and stop investing in compliance. Petter said **no** on 2026-08-16
  (DQ-9). Positioning is unchanged and compliance keeps its investment. The
  growth bundles are being built regardless — that was never part of the
  question. A future session reading the revenue table will reach the same
  conclusion I did; it has been put to him already.
- **Bundles that sell are cheap and narrow.** €0.20 is the only proven price.
  Everything at €0.27 and above has sold ≤4 times; `competitor-snapshot` at
  €1.54 has never sold. One question, three cheap steps, ~1.8× markup over
  parts.
- **Distinct-payer count is not yet measurable.** `x402_payer_hash` shipped
  2026-08-15; as of that date it holds **1 hash / 2 calls / €0.06** — that is
  the age of the instrument, not the size of the customer base. Any dashboard
  reading of "1 payer" before ~2026-08-22 is an artifact. Do not plan on it.
- **`failed_requests` is a partial demand signal.** Verified 2026-08-15: it is
  written only by `/v1/do` (four call sites in `routes/do.ts`), never by the
  x402 route — which is where nearly all revenue is. Catalog work must read
  x402 refusals too, or it will mine demand from the rail nobody pays on.
- **…but the x402 refusal capture is currently dominated by an automated
  enumerator, and must not be read as demand** (measured 2026-08-18). The
  instrument shows 1,317 `x402_not_on_rail` events, which reads as a large
  unmet-demand signal and is the single most misleading number on the platform
  right now. The evidence against that reading:
  - Every event falls in the ~41 hours since the instrument switched on
    (first row 2026-08-16 13:30). "1,317 over 14 days" is the age of the
    instrument, not the size of the demand — the same trap as DQ-10.
  - `user_id` is null on all 1,317, and the arrival rate is flat around the
    clock, ~26 distinct slugs per hour including 03:00 UTC.
  - The per-slug counts are near-uniform across unrelated capabilities
    (44/44/44/43/42/41/41/38/36/34…). Real demand is not uniform.
  - The same slug population appears under `x402_unknown_slug`, **including
    slugs that are live on the rail** (`us-company-data`, `screenshot-url`,
    `url-to-text`). A client with a genuine need does not ask for a slug it
    just successfully bought.

  Read together: one machine is walking the catalogue. **Do not rank catalog
  work off this table until the traffic is attributed.** What would falsify
  this: a payer hash or client attribution showing multiple distinct sources,
  or a non-uniform distribution once the enumerator is excluded. Attributing
  the source is the next measurement job, and it is a prerequisite for the
  catalog role using this table at all.
- ~98% of traffic is our own test harness. Every revenue/usage number must use
  the canonical internal-account filter.

- **The advertisement and the servability rule were two different rules, and
  the quality floor found the gap** (2026-08-22, fixed and deployed `c6a3b16`).
  The floor quarantined `url-to-markdown` — one of the eleven no-signup
  free-tier capabilities — at 05:58Z. `matchCapability` then refused it, as
  quarantine is designed to, while the 401 body kept listing it among "these
  11 capabilities are free with no signup". An agent doing exactly what the
  refusal instructed was refused again. Two more surfaces (`auth.ts`'s signup
  gate, `/v1/pricing`) carried hand-written slug literals that no query
  touched, so `/v1/pricing` had been advertising 5 of the 11 since before six
  of them existed. `lib/free-tier.ts` now produces every such list through
  `isServableCapability` — the WP8 predicate that decides whether the call
  gets served. **The generalisation: any list we publish must be generated by
  the predicate that answers the request, not by a second query that happens
  to agree today.**

- **The quarantine that exposed it was itself wrong, and the taxonomy gap E3
  found is not closed.** Reproducing the floor's population returned its exact
  numbers (15 eligible, 10 completed, 66.7%), so the arithmetic was right and
  the evidence was not: one correct no-content refusal, two target-site HTTP
  400s, two target-site HTTP 429s — no defect among them. The refusal now
  classifies `caller_input`. **This is the fifth time an instrument has scored
  "no evidence" or "not our fault" as "evidence of our defect"** (DQ-12, E3,
  #341, #346, and now this). What is different here is the blast radius: the
  floor's remedy withdraws the *free* surface, which the floor deliberately
  does not measure — free-tier calls are excluded from its population as an
  anti-Sybil measure. So a capability can be delisted from the front door on
  the evidence of fifteen paid calls while its actual usage is invisible to
  the decision. That asymmetry is unfixed and is the next thing to look at in
  the floor.
- **The harness does not measure what customers experience** (found 2026-08-16).
  Three capabilities score 100% on the internal harness over a full week while
  the quality floor delisted them for 39–59% completion on real paid calls:
  `url-to-text` 425/425 vs 39% (18 calls), `brazilian-company-data` 455/455 vs
  59% (29), `screenshot-url` 518/518 vs 55% (47). Harness green is therefore not
  evidence a capability works; only real traffic is. Any decision that reads a
  pass rate must say which instrument produced it.
- **The floor counts correct refusals as capability faults.** Verified by running
  `classifyTransactionFailure` over the actual error strings: `"Invalid URL
  format."`, `"This URL targets a restricted address."` (our own SSRF guard
  working), `No US company found matching "…"` and registry `HTTP 404` all
  classify as `internal` and count against the floor, while the sibling string
  `No confident SEC EDGAR match` is correctly `caller_input`. The floor is armed
  in **enforce** mode, so this actively removes working capabilities from the
  catalogue and from x402. `us-company-data` was delisted at "64% completion on
  11 calls" — 7 successes, 1 genuine upstream 500, and the rest caller input.
- **The harness also fails the other way: it blamed capabilities for the world.**
  Measured 2026-08-17. Ten capabilities were emitting "ALGORITHMIC CORRECTNESS
  VIOLATION — correctness 0%" every ~36 minutes for over 24 hours (~400 Tier-1
  alerts/day) while **every one of them answered correctly when called directly
  on production**. The invariant counted a test-budget guard (whose own message
  reads "Customer traffic is unaffected"), an expired vendor token, upstream
  5xx/429s and timeouts as evidence of broken capability logic. Its premise —
  "algorithmic capabilities have zero environmental variability" — is false:
  `transparency_tag` describes how an answer is derived, not whether the
  capability makes a network call. Fixed 2026-08-17 (#305): environmental
  failures leave the denominator and report at Tier 2 instead. Six capabilities
  went quiet; seven still violate and are genuine.
- **The Codebase Quality Program's exit measurement passed** (T4.3, run
  2026-08-19 on the clean 24h window it was deferred for). **3 capabilities
  under 90%** against a ≤5 target, down from 30 at program start, across 210
  capabilities and 13,779 runs: `uk-gazette-notice-search` 60.0% (vendor API
  returns 500 to everyone — DQ-14 item 2, Petter to file),
  `eu-regulation-search` 60.4% (**not a capability fault at all** — every
  failure was the fixture-staleness guard; #341 stopped it being *scored* as a
  defect and #346, 2026-08-21, removed the churn that was firing it) and
  `canadian-company-data` 88.1%. Cross-checked at 12h/48h/7d: the same three
  dominate, and the 7d window additionally carries pre-fix rows from the
  program's own remediation, which is why the clean window was the one
  specified.

- **The seven fixture-contract bugs are closed.** `iso-country-lookup`,
  `skill-extract`, `company-id-detect`, `incoterms-explain`,
  `dangerous-goods-classify`, `beneficial-ownership-lookup` and `name-parse`
  were all failing on `guaranteed_field_missing` or `high_null_ratio` while
  answering correctly in production — fixtures asserting a flattened shape
  against a nested response. Re-measured 2026-08-21: **every one is at 100%
  over 48h** (144, 138, 143, 143, 144, 214 and 143 runs respectively). Blocks
  0090/0091 realigned the declared contracts and the suites followed. Nothing
  is owed here; do not re-open it from this file's history.
- **`screenshot-url`'s `waitForSelector` bug is fixed** (re-checked 2026-08-19).
  The entry below is kept because the *diagnosis* was right and worth
  remembering; the defect itself is gone. `screenshot-url.ts` on `main` carries
  the v1/v2 wait-dialect probe (`toV1WaitFor`, `waitDialectByHost`), and over
  the last 14 days external traffic shows **one call, completed, no error** —
  so the fix is confirmed by real traffic, not just by reading the file. The
  original finding: 23 of its 25 real failures were
  `HTTP 400: "waitForSelector" is not allowed` — a parameter *we* sent that
  Browserless rejected. Deterministic, ours, and invisible to the harness.

- **The instrument blamed the capability a third time, by a third route**
  (found and fixed 2026-08-19, #341). The fixture-staleness guard records
  `passed: false` with a message ending "Not evidence about the capability" —
  and then three consumers scored it as exactly that. `classifyTransactionFailure`
  returned `internal` ("OUR bug until proven otherwise"), so it counted in the
  correctness denominator, *despite the emitting function's own docstring
  asserting it was classified `config` and excluded* — the docstring was
  untrue and nothing had ever checked. `checkNewFailures` opened regressions on
  it: `eu-regulation-search` was reported "was passing (100% over 10 runs), now
  failing" three times on 2026-08-18 while answering correctly. And
  `SingleTestResult` never declared `failureClassification`, so all four
  consumers read it through `(r as any)` and got `undefined` — which is why
  **14 of 14 production `infrastructure_alert` events grouped as
  `{"unknown": 6}`**. A detector built to name the common cause of a systemic
  failure had never once named one.

  The lesson generalises past this fix: **DQ-12, E3 and this are the same bug
  three times.** An instrument that knows it lacks evidence must be wired so
  "no evidence" cannot be scored as "evidence of a defect" — and a comment
  claiming that wiring exists is not the wiring.

- **A fourth time, and this one had a cause upstream of the instrument**
  (found and fixed 2026-08-21, #346). #341 stopped the fixture-staleness guard
  being *scored* as a capability defect. It did not ask why the guard was
  firing at all. The answer: startup-migration blocks 0066 and 0069 both derive
  `test_suites.scheduled_testing_eligible`, from different sources — 0066 from
  `external_cost_cents`, 0069 from `capabilities.cost_class` — and both run on
  every boot. Wherever the sources disagree the flag flips twice per boot, and
  neither post-condition notices because each checks only its own derivation
  immediately after its own write. **381 suites flipped one way and straight
  back on every deploy**; the 381 rows sharing an `updated_at` of
  2026-08-20 21:03:36 are that churn, recorded in the table.

  Both UPDATEs stamped `updated_at = NOW()`, and `checkBaselineStaleness` reads
  `updated_at` as "this suite's content was edited" — so a scheduling-flag
  write invalidated 12 fixture baselines every deploy. Ten re-ran live for
  free; two could not. `eu-regulation-search`'s `known_bad` and `edge_case`
  cost 1¢ a call, so the guard refused to re-baseline and wrote `passed: false`
  instead, permanently. **That is the whole of its 51% over 24h and of the
  60.4% in the T4.3 exit measurement above** — the entry there was right that
  it was "not a capability fault at all", and now names what it actually was.

  Fixed: neither eligibility UPDATE touches `updated_at`; 0066 and 0069
  partition the table so they cannot contradict each other; block 0094 cleared
  the two poisoned baselines for live recapture. Verified against production
  after the deploy — **0 suites bumped, 0 stale_input writes, both baselines
  cleared.** The generalisation stands with one addition: *a metadata write
  must not be recorded in a field something else reads as a content edit.*

- **The quality floor's "daily" tick is in practice deploy-driven.** Its
  interval is 24h with a 15-minute startup delay, so in a week of frequent
  merges it evaluates once per boot: 8 deploys on 2026-08-18 produced 8 ticks,
  and the 16-hour silence afterwards was simply the absence of a ninth deploy,
  not an outage. Worth knowing before reading tick cadence as a health signal —
  it cost most of an hour on 2026-08-19 before the interval constant explained
  it. The self-throttle ("3 quarantines per run") is therefore per *deploy*,
  not per day; harmless while decisions are 0, but it is not the documented
  bound.

- **The one buyer has demand we are failing, and it is in German company data**
  (measured 2026-09-17, `who-called --slug german-company-data --days 30` and a
  per-payer day breakdown through the x402 payer hash). `german-company-data`
  took **218 paying calls in 30 days and completed 45**. Every one of those
  calls is the largest payer — the same wallet that is 93.5% of revenue — and
  the traffic is not one dead burst: 195 calls on 2026-08-24, then single
  probes on 09-10 and 09-14, then **21 more on 2026-09-17, of which 9
  completed and 12 failed**. Nobody was charged for a failure (verified two
  ways: the gateway settles only after a result, `x402-gateway-v2.ts`; and all
  12 failed rows carry a null settlement id).

  The failures split by cause, and the split is the point. Of the 173 failures
  across the month, **127 are the vendor answering `HTTP 402: Payment
  Required`** — our free allowance exhausted mid-list on 2026-08-24, the
  incident already recorded as F2 incident 11. The rest, and **all 12 of
  today's**, are the capability correctly refusing an ambiguous or unmatched
  German company name: "GAD GmbH" (5 equal matches), "LSP GmbH" (3), "ibea
  GmbH", "admatec GmbH", "EAAT GmbH Chemnitz", "Active Group GmbH". Each of
  the six was tried exactly twice, which reads as a retry rather than six
  separate intentions.

  **What this is evidence of, and what it is not.** It is *not* evidence of a
  second payer — it is the first one. It is evidence that the buyer's actual
  job is resolving small German companies (insurance brokers and GmbHs, by the
  names) from names alone, and that our German coverage answers fewer than
  half of them. The refusals are correct under the standing rule that a
  registry name search must score and refuse rather than return the first
  result; that rule is not in question. What is in question is whether a flat
  refusal is the right *product* answer when we already computed the candidate
  list and put it in the error prose. Returning it as data would let the agent
  disambiguate instead of retrying the same string. Not yet built, and not yet
  a decision — recorded here because concentration is the binding constraint
  and this is the first direct evidence of what the concentrated buyer wants
  more of.

- **The account buyer came back after 17 days and surveyed the catalogue a
  second time** (measured 2026-09-17, production read-only, account-side
  transactions). Recorded here because the 2026-09-12 brief had them at two
  weeks silent against a previous longest gap of two days, and that reading is
  now superseded rather than merely stale. They bought on **14, 15 and 16
  September** — 1 call, then **25 calls across 24 distinct capabilities**
  (trademarks, container tracking, CSV/SQL/markdown utilities, DNS/MX, weather,
  VASP, GitHub, crypto sentiment, company data), then 2. That is the same shape
  as their 2026-08-25 visit (14 calls, 12 capabilities) but weighted to
  general-purpose rather than compliance. Between the two surveys, one product
  — `competitor-compare` at €1.00 — bought on **four separate days**. €14.98
  across 35 days.

  **This is the most second-payer-shaped evidence we have**, and it is
  qualitatively different from the x402 long tail: those are single one-cent
  calls from wallets we never see again, and this is a repeat visitor with one
  recurring purchase at a price that matters. Two surveys is still not a
  pattern, and the concentration numbers do not move — they sit outside the
  x402 payer measure entirely, which is itself worth knowing.

  **The one thing they asked for and could not get:** `price-compare` for the
  US, tried twice three minutes apart on 2026-09-16, refused because coverage
  is Nordic-only (PriceRunner) and no licensed US source exists. Not charged.
  A named coverage gap hit by the buyer currently evaluating us — unlike the
  German name-matching gap, this one needs a licensed source, not a code
  change, so it is a vendor question and therefore founder-gated if pursued.

- **The account buyer made their largest single visit yet, and it was a third
  survey** (measured 2026-09-19, `payerFacts` per week, second-sourced by a
  read-only slug breakdown of the same account that reconciles to it). On the
  evening of **2026-09-18** they bought **61 calls, €5.02, across 48 distinct
  capabilities, every one completed** — one or two calls each, most of them
  alphabetically early in the catalogue (address, bank, barcode, charity, code,
  company, contract, cookie, CVE ...). By week: €2.00 (w/c 08-17), €9.09
  (08-24), nothing for two weeks, **€8.91 over 84 calls (09-14, three paying
  days, week not finished)**. Same shape as both earlier visits — breadth,
  not depth — so it is still evaluation, not usage; the new facts are size
  (their biggest day) and that nothing they touched failed. Correction to the
  entry above: this account **is** inside the payer measure — `payerFacts`
  keys it `user:v1:…` — and it is €8.91 of the €9.84 that everyone other than
  the largest buyer spent this week. No outreach (DQ-21).

- **The largest buyer's German demand is back, and our free vendor allowance
  now covers about thirty more answered lookups before it resets on 7 October**
  (measured 2026-09-19). `who-called --slug german-company-data`: 32 paying
  calls in the last two days, 15 answered, 17 correctly refused; 34 in twelve
  days. The vendor tower reads OpenRegister at **328 of 500** credits (363
  yesterday, 500 at the 09-07 reset). Second source, from the executor's own
  cost model (`german-company-data.ts`: 11 credits per answered name lookup, 1
  per refusal that stops at autocomplete): 15 × 11 + ~19 × 1 ≈ 184 against 172
  measured — consistent. So **328 credits ≈ 29 answered lookups**. At the
  twelve-day average (~14 credits/day) the allowance outlasts the reset; one
  list like 2026-08-24's (195 calls) would exhaust it within the hour, and
  the tower would suspend German and its three bundles until 7 October, as it
  did last time. The 08-27 trigger ("re-open if the reset is exhausted again
  immediately") has **not** fired — 34% used in twelve days is not immediate —
  so nothing is bought. Two consequences recorded rather than acted on:
  (1) DQ-33's German half should *not* be forced now: a corrected health
  check that passes spends 11 of these credits a run instead of 1; (2) the
  quality floor already proposed deactivating German on 2026-09-18 (26%
  completion on 191 calls/30d) and deferred it because the counted failures —
  the 127 vendor 402s of 08-24 — fall on one day; refusals are not counted.
  Those 402s leave the 30-day window on 2026-09-23, after which the proposal
  has nothing to stand on. A second exhaustion spread over two days would
  change that, which is one more reason to watch the runway daily.

- **The week of 2026-09-14 closed at €62.31, up from €51.97 — the two-week
  fall is over, and the rise was broader than the largest buyer** (measured
  2026-09-24, `commercial-brief.ts`). 11 payers; the largest buyer 83.4%
  (€51.99 vs €10.32 from everyone else), down from 93.5% the week before;
  two payers bought on more than one day. Of the €10.32, €8.91 is the
  account buyer. So the week is still one buyer's week, with the second
  buyer's evaluation as the difference.

- **The account buyer came back four days running for the first time**
  (measured 2026-09-24, `payerFacts` for the week of 09-21, second-sourced by
  a read-only breakdown of the same account's rows that reconciles exactly:
  87 completed paid calls = €6.75, plus 5 free-tier and 2 failed rows the
  measure rightly excludes). **2026-09-21**: a fourth survey, 81 calls across
  81 capabilities, 79 completed; the two failures were correct refusals
  (US federal job search not supported; an invalid `purpose` value).
  **09-22**: 6 calls, 5 capabilities (CSV, currency, exchange rate, LEI, a
  social-post generator). **09-23**: 4 calls, SEO audit and SERP analysis,
  €0.75. **09-24**: 3 calls (company enrichment, company tech stack, a market
  sentiment index). The follow-ups are small and differ each day, so this
  reads as an evaluation narrowing rather than a habit; what is new is
  consecutive days. Every paid call they made this week completed. No
  outreach (DQ-21).

- **The German deactivation proposal fell away on 2026-09-23, as predicted**
  (measured 2026-09-24, `health_monitor_events` `quality_floor`): the floor
  proposed German on 09-21 and 09-22 and deferred both as a one-day burst;
  from 09-23 it evaluates with no proposals. German itself was quiet this
  week — 7 paying calls in five days, 2 answered (`who-called`, harness 0).
  OpenRegister 291/500 (328 five days earlier) — ~26 answered lookups of
  runway to the 10-07 reset.

- **`lithuanian-company-data` has not completed a call since 2026-08-21 while
  listed for sale** (measured 2026-09-24: last completed transaction
  2026-08-21T02:55Z; 95 of 95 calls in six days failed, all harness; no
  customer attempt in that window). The cause is the classifier read, which
  only maps legal-form and status ids to labels and answers HTTP 500 from
  production only. Fixed in the 2026-09-24 check-in by answering from a
  bundled copy of the classifiers when the live read fails; whether the
  register read itself works from production is the open question the next
  `dependency_health` run answers (hourly).
  **Answered 2026-09-25: it does not.** The five runs after the fix deployed
  (receipt deploy commit `b136d933`, 09-24T20:31Z → 09-25T04:31Z) all failed
  with "Lithuanian Open Data Portal returned HTTP 500" — the register query
  itself — while the same URL answered 200 in 0.4 s from the operator's
  machine the same morning. The portal refuses production's egress, not the
  request. Taken off sale via `DEACTIVATED` in the 2026-09-25 check-in; the
  snapshot fix stays, so reactivation needs only a reachable register.

- **The account buyer came back a fifth day running, and began repeating
  itself** (measured 2026-09-25, `payerFacts` since the previous run and for
  the week of 09-21 — €27.32 total, reconciling exactly with
  `commercial-brief.ts`; second-sourced by that account's 11 rows since
  09-24T19:53Z = €1.15, all completed). Days active this week: 21–25, all
  five. Since the previous run: `fear-greed-index` ×3 (two sittings),
  `company-tech-stack` ×3, `stock-quote` ×3, `url-to-text` ×2. On 09-24 it
  had already called `company-tech-stack` and `fear-greed-index` once each.
  **First time the same capabilities recur across days** — the evaluation
  reading of 09-24 ("small and different each day") no longer fits; this is
  the first shape that looks like use. Still one account, €7.90 this week;
  no outreach (DQ-21).

- **The account buyer's stock quotes now arrive on a clock** (measured
  2026-09-26, that account's rows since 09-25T07:01Z, reconciling with
  `payerFacts` for the same window: 8 completed paid calls = €0.62).
  `stock-quote` at 15:13, 16:42, 18:11, 19:35 and 21:05Z on 09-25 — an
  interval of about 90 minutes — then 02:54Z; `company-tech-stack` again at
  02:42Z. Active six days of six this week (€8.52 so far, every paid call
  completed). Evenly spaced repeats of one capability are the first shape in
  this account that reads as an agent running a scheduled job rather than a
  person evaluating. Still one account; no outreach (DQ-21).

- **The largest buyer is spending less this week, and nothing on our side
  explains it** (measured 2026-09-26, `payerFacts` per UTC day, second-sourced
  by the commercial pack's week-in-progress figures, which reconcile exactly:
  €30.69, largest 71.2%). Its daily spend 09-21..09-25: €9.74, €2.20, €2.84,
  €4.13, €2.95 — €21.86 in five days against €51.99 across the whole prior
  week — and nothing yet on 09-26 (last call 09-25T23:13Z). Its failures this
  week are few (26 of 334 calls; image-to-text 7, base64 6, German 5) and
  uncharged. The mix changed: last week serp-analyze and image-to-text
  (€17.15 together); this week adverse-media-check (€8.00) and seo-audit
  (€3.30). A smaller workload, not a broken one. The week closes Sunday.

- **Our largest buyer asked for US private companies we cannot answer**
  (measured 2026-09-26, `who-called --slug us-company-data --days 14`: 121
  x402 calls, 113 failed, zero harness; per-day read of the same buyer's rows).
  On 2026-09-18 it sent 114 US company names in one sitting — Fireblocks,
  ActiveCampaign, Muck Rack, BetterCloud and the like. 6 were answered, 103
  were correctly refused because SEC EDGAR only holds companies that file
  with the SEC, and 5 hit a genuine SEC HTTP 500. It tried twice more on
  09-19 and has not called the capability since. The refusals were not
  charged and the quality floor correctly did not count them (156 evaluated,
  no proposal). This is unmet demand from the one buyer who matters most:
  private-company basics for US software firms. Logged in IDEAS.md; a source
  must fit DEC-20261023-A (formerly DEC-20260428-A), and buying one is spend, so it is research first.

- **The largest buyer has nearly stopped buying from us, while it still has
  money and still buys from others** (measured 2026-09-27; `payerFacts` per
  UTC day, second-sourced on-chain from the public Base ledger). Daily spend
  09-21..09-27: €9.74, €2.20, €2.84, €4.13, €2.95, **€0.44, €0.02** (by
  07:00Z); calls 96 → 43 → 63 → 85 → 21 → 10 → 1. Every product it used
  dropped to zero together — image-to-text 171 calls in 09-14..09-24 then
  none, email-validate 93 → 0, serp-analyze 75 → 0, adverse-media-check
  42 → 0 — so this is a buyer-wide change, not one product breaking. Our side
  is clean: few failures and uncharged, no stuck or failed settlements (every
  settlement intent `recorded`), no spike in refusals from its client
  (`Deno/2.7.14`), the 402 challenge and catalogue answer normally, and the
  revenue-heartbeat and settlement-volume alarms fired as designed (09-25,
  09-26). **Its wallet is funded**: USDC 123.96 now, after a ~$270 top-up
  around 09-21 (unlike the 2026-09-04 stop, when it had run dry). In the last
  24 h it paid $14.00 to 9 recipients: Strale **$0.50** (9 transfers);
  kadec0 (search/scraper utilities) $3.34 / 76; the x402atlas Google-Trends
  service $3.40 / 68; blockrun.ai (its LLM routing) $6.70 / 30. Across the
  prior days the two steady utility suppliers held their volume (kadec0
  73/95/126/76 transfers per 24 h, Trends 38/65/91/68) while ours fell
  50/51/16/9 — our share of that steady non-LLM spend went from about a third
  to about 7%. Its LLM spend also collapsed (6,204 transfers the day before,
  30 in the last 24 h), which says its on-demand work shrank; the steady
  suppliers look like scheduled jobs that carried on. `unverified:` whether
  it substituted another supplier for us or its end users simply stopped
  asking for the kind of work we did — public data cannot separate the two.
  No outreach (charter customer-data boundary). The week of 09-21 closes
  tonight well below €62.31.

- **The account buyer runs a daily job on us** (measured 2026-09-27, that
  account's rows): `company-tech-stack` at 02:42Z on 09-25, 09-26 and 09-27
  (02:23Z on 09-24). The ~90-minute `stock-quote` cadence seen on 09-25 did
  not repeat on 09-26. Bought on all seven days of the week, €8.97. Still one
  account; no outreach (DQ-21).

- **The largest buyer came back within two days, and bigger** (measured
  2026-10-02; `payerFacts` per UTC day, equal to the commercial pack's week
  totals). Daily spend 09-27..10-01: €2.46, €3.32, €4.11, €11.02, **€16.28**
  (483 calls on 10-01, its largest day since at least 09-21); €5.64 on 10-02
  by 06:21Z. Week of 09-28 so far €40.37 of €42.87 (94.2%). Its mix changed:
  email-validate 405 calls (€12.15) and google-search 101 (€10.10) since
  09-28, against image-to-text 191 → 58 and us-company-data 119 → 1. So the
  09-27 entry's "substitution vs less work" question resolves toward *less
  work, then different work* — a supplier swap would not reverse in two days.
  Every paid failure it hit this week was a correct refusal or the target
  site's own error (`who-called --errors`, five slugs). Concentration is the
  same risk in the other direction: the week of 09-21 closed **€36.13**
  (falling from €62.31; 68.5% one buyer) and this week will close higher on
  the same single buyer. One small habit is visible elsewhere: wallet
  `x402:v1:59273355…` has bought one jwt-decode (2c) every day 09-27..10-02,
  ~01:00–04:30Z — a scheduled job, worth cents.

- **The 10-01 surge did not hold; the week of 09-28 closed on one buyer**
  (measured 2026-10-10; `payerFacts` per UTC day and per week, equal to the
  commercial pack). Week of 09-28 closed **€53.35** (rising from €36.13),
  94.0% one buyer (€50.13 vs €3.22). The largest buyer's daily spend since:
  €9.48 (10-02), €0.73, €5.19, €2.92, €4.86, €9.69, €6.02, €3.05 — no day
  near 10-01's €16.28. Week of 10-05 is **€31.34 at day 6**, 85.9% one buyer,
  so it will close near the 09-21 level, not the 09-28 one. Below the largest
  buyer, two small habits are firming: the account buyer bought on 5 of 6
  days this week (€3.05, already above last week's €2.62), and wallet
  `x402:v1:2e55b616…` on 4 days (€0.75). The daily jwt-decode wallet
  stopped after 10-02. Still no second buyer worth more than a few euros a
  week; concentration, not growth, remains the read. No outreach.

- **The largest buyer stepped up to about €12 a day and held it for a week**
  (measured 2026-10-17 ~22:00Z; `payerFacts` per UTC day and per week, equal
  to the commercial pack). Correction to the entry above: week of 10-05 did
  not close "near the 09-21 level" — it closed **€44.50** (falling from
  €53.35; 88.7% one buyer, €39.47 vs €5.03), because its last day, 10-11,
  carried €11.24. The largest buyer's daily spend since: €10.64 (10-11),
  €12.91, €12.68, €12.05, €8.46, €14.09, €7.62 (10-17, partial) — €11.80 a
  day over the six full days, against €5.64 a day across week 10-05. Week of
  10-12 is **€71.95 at day 6**, 94.2% one buyer (€67.81 vs €4.14); it needs
  €1.08 on its last day to pass the best completed week on record (08-24,
  €73.03). Below the largest buyer the tier shrank: the account buyer bought
  on 3 of 6 days (€1.56), wallet `x402:v1:2e55b616…` has bought nothing
  since 10-11, and the one new face of note (`x402:v1:6bfcaec6…`, €2.25 over
  10-11/10-12, image-to-text) has not returned. Read: more revenue, same
  single dependency, deeper. No outreach.

- **Week of 10-12 is the best week on record before it has closed**
  (measured 2026-10-18 ~06:20Z; `discreteWeeks(14)` and `payerFacts` for
  10-12 → now, equal: 7431 c, €0 unattributed). **€74.31** with ~18 hours of
  its last UTC day left, past 08-24's €73.03 and every week back to 07-13.
  94.4% one buyer (€70.17 vs €4.14 from six others); the largest buyer was
  active on all 7 days. Nobody below it bought overnight. The read is
  unchanged and sharper: the record is one buyer's step-up, not breadth.
  No outreach.

- **Week of 10-12 closed as the best completed week on record: €77.57**
  (measured 2026-10-19 ~06:15Z; commercial pack and `revenueCents` +
  `payerFacts` for 10-12T00:00Z → 10-18T23:59Z, equal: 7757 c, €0
  unattributed). Up from €44.50 (10-05) and past 08-24's €73.03. **94.7% one
  buyer** (€73.43 vs €4.14 across six others), up from 88.7%; the largest
  bought on all 7 days. Only one other payer bought on more than one day
  (the account buyer, 3 days, €1.56). Revenue and dependency rose together.
  M1's concentration bar (none above 60%) remains further away than its
  revenue bar. No outreach.

- **Week of 10-19 closed at €72.61, the second-best completed week, and the
  first in which concentration fell while revenue held** (measured 2026-10-26
  ~09:00Z; commercial pack and `revenueCents` + `payerFacts` for
  10-19T00:00Z → 10-25T23:59Z, equal: 7261 c, €0 unattributed). Growth
  verdict: falling (€77.57 → €72.61). **79.8% one buyer** (€57.94 vs €14.67
  across six others), down from 94.7%; the largest still bought on all 7 days
  but spent €15 less. The registered account buyer went from €1.56 on 3 days
  to **€12.27 on 6 days** (first purchase in window: uk-company-data). Four
  payers bought on more than one day (was 2). Still above M1's 60% bar, but
  this is the first week a second recurring buyer is measurable. No outreach
  (DQ-21 and the charter's customer-data boundary).

- **Week of 10-26 will close as the largest on record, read before its last
  day ended, and the repeatable part is larger than the 10-31 estimate**
  (measured 2026-11-01 ~07:10Z; commercial pack, and `payerFacts` by UTC day).
  **€165.51 so far**, 12 payers, **68.9% one buyer** (€113.99 vs €51.52). About
  €64 is one-off (the €21.10 `mx-lookup` job, a €43 catalogue sweep by two
  accounts), leaving about €101, not the €76 read on 10-31. The rise is the
  largest buyer's daily spend: €16.60 on 10-31 and €18.65 by 07:10Z on 11-01,
  against about €8 a day the week before, across more tools. Two days of
  evidence. M1's concentration bar is still missed. No outreach.

## Active experiments (M1)

| id | bet | measure | kill criterion |
|---|---|---|---|
| E1 | Advertising x402 at MCP refusal converts arrivals | refusal→x402-call rate, distinct payers | no lift after 14d |
| E2 | Funnel instrumentation reveals the biggest drop | step ratios in weekly rollup | n/a (measurement) |
| E3 | Capabilities are being delisted for refusing bad input, not for failing. Fixing the failure taxonomy re-lists working inventory | count of capabilities the floor would quarantine before vs after; catalogue size | no capability changes verdict — then the floor is right and the capabilities are genuinely broken |
| E4 | The four growth bundles sell once they are payable. They were built 2026-08-16 under DQ-9 and sat listed-but-unpayable (`x402_enabled = false`) until 2026-08-18 — every euro arrives over x402, so they had earned nothing by construction | external sales of `competitor-read` / `page-seo-check` / `prospect-brief` / `keyword-scout` | zero sales across all four in 14 days on the rail — then bundle demand does not generalise beyond `lead-email-verify` and we stop building them |

**E4 at day 3 of 14 (2026-08-21): zero external sales across all four.** All
four are confirmed live and payable — present in `/x402/catalog`'s `solutions`
list, checked directly. The control is healthy and getting healthier:
`lead-email-verify` took **79 external orders for €15.80 in 35 days**, last one
2026-08-20. Three days is far too early to read, and the kill criterion does not
fire until 2026-09-01. One measurement note for whoever checks next: bundles are
`solution_slug` on `transactions` and they live in the catalog's `solutions`
array, **not** `capabilities` — reading only the capability list makes every
bundle look delisted. It did so here for about a minute this morning.

**E4 RESULT (2026-08-29, day 11 of 14): the cohort failed, and the confound the
2026-08-28 run feared is not present.** The kill criterion is met three days
early and on cleaner evidence than the criterion itself asks for.

Since the four became payable on 2026-08-18, counted to the day over the
canonical external population: the cohort took **0 orders**, `lead-email-verify`
took **8**. No other bundle sold at all in that window. All five are present and
payable in `/x402/catalog`'s `solutions` list right now, and `competitor-read`
is priced identically to the control at $0.216 — so this is neither a listing
artefact nor a price artefact. Two of the four cost more than the control
($0.324, $0.594) and that remains an untested alternative explanation, noted
rather than claimed.

**Why the 2026-08-28 confound dissolved.** That run saw the control fall from 26
orders in the week of 08-17 to 3 in the week of 08-24 and concluded that "these
four do not sell" and "bundle demand is down generally" were indistinguishable.
They are distinguishable, and the same run had already written down the number
that separates them — "8 orders / €1.60 since 08-18". Counted by week the
control looks like it took 29 orders inside the trial; counted by day it took 8,
because **21 of those 26 landed on Monday 08-17, the day before the cohort could
be bought at all.** Bundle demand did soften; it did not stop. The cohort has
never taken a single order in its life, which is a different shape from a
decline.

**What this settles and what it does not.** E4's own terms — "then bundle demand
does not generalise beyond `lead-email-verify` and we stop building them" — are
met: **stop building growth bundles of this kind.** It does not say the four
should be delisted; they cost nothing to leave listed and a later sale is
information. It does not condemn bundles as a form — `lead-email-verify` still
sells every week, and the one buyer who paid us by card was assembling a
multi-entity comparison by hand at €1.00 a call. The lesson is narrower and more
useful: bundles sell when they package something a buyer was already doing, and
not when they package something we thought a buyer might want.

*Measured by `lib/metrics/bundles.ts` (`bundleSales` + `cohortVerdict`), which
was written for this question and can return `confounded` as a first-class
answer. The trial window is counted by date, never by week — see that module's
note on why the week-bucketed first draft biased toward killing cohorts.*

**E3 result (2026-08-16, shipped `f19f9f8`): partly confirmed, and the "partly"
is the useful half.** One capability changes verdict — `us-company-data`, which
the floor really did quarantine on 2026-08-12 at "64% completion on 11 calls"
and which now computes **100% (7/7)**: its 11 calls were 7 successes, 1 genuine
SEC 500, and 3 caller-input failures. `tech-stack-detect` 78% → 94%,
`github-repo-analyze` 94% → 100%, `sitemap-parse` 73% → 80%, `company-enrich`
75% → 86%.

The kill criterion did not fire, but it nearly did: `url-to-text` (40% → 60%)
and `price-compare` (44% → 50%) stay below the floor, so their failures are
real and the floor was right about them. Across 30 days of external paid
traffic, 19 distinct error strings and 55 calls change class, **all** from
`internal` to `caller_input`, none the other way.

So the honest reading is: misattribution was real and is now fixed, but it was
not hiding a large pool of healthy inventory. Exactly one capability is owed a
re-listing. **That re-listing has since happened** — verified on production
2026-08-21: `us-company-data` is `is_active = true`, `x402_enabled = true`, and
present in `/x402/catalog`. This paragraph previously read "has not happened,
it is the first action of the next session"; it was, and the note went stale.
Nothing is owed here.

New experiments enter here with a kill criterion or they don't run.

## Standing constraints

Lawful only, no grey zones (data-access rule DEC-20261023-A, which superseded
DEC-20260428-A/DEC-20260813-A on 2026-10-24).
€50/week external spend. Quality floor and refusal semantics are not trading
material — trust is the product.
