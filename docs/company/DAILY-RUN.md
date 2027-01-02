# The daily run — what it does, and what it produces

**Status: ACTIVE from 2026-08-22 (DEC-20260822-A).** This file is the authority
on how a daily operating session runs and what it hands back. Before today the
procedure existed only in the scheduled task's own definition, outside the repo,
where it could not be reviewed, tested, or corrected by a session that had not
been told to look at it. Duplicated authority is one of the failure families in
[LESSONS.md](LESSONS.md), and this file exists partly to stop being an instance
of it.

**Source of truth for the scheduled task: `config/claude-routines.yaml`.** The
"Strale daily run" entry there holds the full prompt and the cron, so a session
on any Claude account recreates the task from the repo
(`docs/operations/claude-account-switch.md`). The old PC copy at
`~/.claude/scheduled-tasks/strale-checkin-morning/SKILL.md` is an optional local
copy only; if it disagrees with this file or the routines file, it is wrong.
The daily run had not run since 2026-12-05 because it existed only as a PC task
(noted 2026-12-21).

A cloud session has no database connection. It takes the business numbers from
production's daily business summary (bus channel `strale-planning`, and the mail
to petter@strale.io) and skips, then lists, the steps that need the PC or the
operator database: step A's dashboard and commercial pack, step B's vendor
status, Part 2's table queries, and B2b. Skipped steps are listed, never faked.

Authority above this file: [CHARTER.md](CHARTER.md). Ranking: [GOALS.md](GOALS.md).

**Account-independent scheduling (Petter, 2026-11-06).** Scheduled tasks are bound
to one account and miss while another account is in use, so the daily run is a
`due-list` row in [RECURRING.yaml](RECURRING.yaml). Session start prints it when
it is overdue; whichever session sees that runs it, then sets `last_run` and
`evidence` on the row in the same PR as the run's output. The scheduled task
described above, where it still exists, is one more runner, not the authority:
it also sets `last_run`, and a session that finds a run already in flight (an
open PR or today's operating record) does not start a second one.

The weekly failed-calls check (digest on the bus, fix our-side causes, re-check the access rules) is a separate row, `weekly-failed-calls`; its procedure is the last section of [fetch-access-rules-review.md](../operations/fetch-access-rules-review.md).

---

## The one structural rule

**Two artifacts per run, in this order, and the second is never a summary of the
first's activity.**

| | internal operating record | CEO morning brief |
|---|---|---|
| written to | `handoff/_general/from-code/YYYY-MM-DD-<topic>.md` | `docs/company/briefs/YYYY-MM-DD.md` |
| audience | the next session, and an independent reviewer | Petter, and nobody else |
| contains | everything — evidence, measurements, query shapes, commit ids, file paths, failed attempts, unresolved technical work | business meaning only |
| written | during the work | **only after the operating work is finished** |
| length | as long as the evidence needs | ~300–600 words unless there is genuinely more |

The operating record is not a draft of the brief. They answer different
questions. The record answers *"what is true, and how do I know"*; the brief
answers *"what does this mean for the business, and what, if anything, is mine
to decide"*. A brief produced by shortening the record will fail the editorial
gate below, because shortening preserves the engineering frame.

Petter reads the brief. He does not read the record, and it is not written for
him to have to.

---

## Part 1 — the operating work

Steps A–E are the operating session. Everything here belongs to the internal
record; none of it belongs in the brief except through its business consequence.

**A. Measure the business.** Regenerate the CEO dashboard
(`cd apps/api && npx tsx scripts/ceo-dashboard.ts`, production read-only), and
run the commercial pack (`npx tsx scripts/commercial-brief.ts`). The commercial
pack is not optional and is not a nice-to-have — the commercial-intelligence
list below is the minimum the run must be able to answer.

**A2. Inbox (DEC-20261027-A).** Search petter@strale.io, including Junk Email, for replies to every `awaiting_reply` row in `docs/company/OUTBOX.yaml`, and sweep both folders for new mail about Strale's tools, sources, vendors, registries, accounts or listings. Ignore marketing and resellers.
- Record each reply on its row.
- Act on it if the action is within delegated authority; otherwise raise it.
- Draft one follow-up when a row's `follow_up_by` has passed, then set the next date. After two unanswered follow-ups, put it to Petter.
- Close finished rows.

Procedure: `docs/operations/accounts-and-email.md`. Under DEC-20261221-A this step runs in any session whose account has the Microsoft 365 connector: it reads, and it writes drafts into Petter's Outlook (replies and follow-ups) with an OUTBOX row; it never sends, and Petter sends from the drafts. It confirms rows Petter has sent from Sent Items. A run without the connector skips A2 in one line and carries on.

**A3. Model updates.** The API job `model-updates` posts to the agent bus when a
newer Claude model exists or a candidate has been compared. Promotion rules:
`docs/operations/model-updates.md` (the `model-updates` row in RECURRING.yaml).

**B. Overnight health.** First run the Vendor Control Tower report
(`cd apps/api && npm run vendor:status`, production read-only). Treat every
`CRITICAL`, `WARNING`, stale balance reading, prepaid-credit expiry, inventory
gap, and automatic vendor suspension as an overnight-health finding. Read open GitHub issues labelled `deploy-not-live`, `production-watch` and
`package-contract` for deploy, background-job and published-package failures;
these automated checks replace the manual production/main SHA comparison.
Pending first failures carry `production-watch-pending` and are not confirmed
alarms. Keep the CEO brief format below. Then check
open breakers, newly quarantined capabilities, failing CI on main, and invariant
alerts (alerts reach sessions on the bus first; see
`docs/operations/alert-routing.md`). For each: is it a defect, a correct refusal, or an instrument fault —
**and who it actually happened to**? Answering those questions is the run's job,
not the brief's. The report is the account-balance authority; never rely on
remembering which vendor dashboard needs a manual check.

> **Never read a raw call count as customer impact.** The harness is roughly 98%
> of all traffic, so an unfiltered count is a harness count by default.
> `cd apps/api && npx tsx scripts/who-called.ts --slug <slug> --days N --errors`
> (production read-only) prints harness / registered account / anonymous x402
> side by side, at zero as well as above it. Run it before any finding about a
> capability's failures reaches either artifact. On 2026-09-04 a merged change
> reported three capabilities crashing "in production, last 24h" at 13/12/12
> calls; every one of the 2,425 such calls in those capabilities' lifetimes was
> the harness feeding its own negative tests, and no customer had ever seen the
> error. LESSONS.md F2 incident 10.
>
> **And never read a raw failure count as one cause.** `who-called.ts` prints
> the distinct error strings under each caller class; read them. On 2026-09-05 a
> run took "195 calls, 36 completed, 159 failed" off the correct population and
> wrote all 159 down as refusals. Grouped by error string the next morning,
> **127 were the vendor answering `HTTP 402: Payment Required`** — our free
> allowance exhausted mid-list — and 32 were refusals. The day's headline
> product conclusion was aimed at a fifth of the problem, and a vendor
> subscription was priced against the calls we answered rather than the calls
> the customer asked for. A failure count is a denominator made of causes.
> LESSONS.md F2 incident 11.
>
> **Group the alarms; never sample them.** Aggregate invariant violations and
> alerts by capability over the whole window since the previous run, with no
> row cap. While every direct Browserless call was being refused (from
> 2026-08-26, sixteen days), the harness raised "correctness 0%" on each of two
> Browserless capabilities about six times a day — measured over the last five
> of those days — and the run's health sweep read the latest 25 events, where a
> steady low-rate alarm never ranked. An alarm that recurs on the
> same capability on more than one day is a finding until it is explained. And a
> `healthy` in the vendor report is only as good as the account it read — print
> each account's reason and check it names what production actually calls.
> LESSONS.md F7 incident 10.

> **A capability can be judged on a test that can never pass.** Run
> `cd apps/api && npm run fixtures:drift` (production read-only). It reports
> only the conjunction that matters: a `dependency_health` fixture whose
> production input differs from the manifest's `health_check_input` **and**
> which has passed none of its runs in the window. Divergence on its own is
> not the signal — on 2026-09-12, 81 of 326 active suites differed: 36
> passing, 39 with no run in the window, **6** actionable. Reporting all 81
> would be a wrong-denominator finding nobody would read twice. The six were
> all company registries, and `canadian-company-data` had passed **none** of
> its runs since 2026-08-12 (173 in the fourteen-day window when measured that
> morning; the window rolls) on a corporation number the Canadian registry
> says does not exist. The manifest was corrected that day and production never
> was, because `onboard.ts --backfill` inserts missing test types and updates
> only `known_answer` — so it never rewrites an existing suite's input
> **from the manifest**. That qualifier matters: `lib/self-heal.ts` does
> rewrite a suite's input at runtime, so "nothing writes it" would be false.
> Three of the six had been quarantined by fixture-recapture exhaustion, which
> means those capabilities have no working health signal at all. Do not read
> the 36 passing divergences as "production holds the better fixture" — for
> at least two it is the manifest that is better or fresher; they are excluded
> because a passing suite is not the actionable signal, not because production
> is known to be right. Applying a correction is a production write: report it,
> do not reach for a path that happens to be open. LESSONS.md F1.

> **A scheduled check can be wired correctly and still be dead.** Run
> `npm run scheduled:outcomes`. `npm run scheduled:check` proves the wiring
> — the workflow exists, has a cron trigger, has a step that invokes the
> script, and that step reads the secrets the register names. Every one of
> those facts is static, and every one of them was true on 2026-09-17 while
> `weekly-drift.yml` had failed **five consecutive scheduled runs** (its last
> green cron run was 2026-08-10). The four from 2026-08-24 fail with
> `password authentication failed for user "postgres"`; the one before them
> failed earlier and differently, and reading one cause across a whole streak
> because its recent members share one is a mistake this file has made before.
> The register's `DATABASE_URL: DATABASE_URL` line was still accurate — the
> step does read that secret; the secret's *value* had stopped authenticating,
> and a declaration cannot carry a value. Seven drift mechanisms hang off that
> one workflow, three of them reading production; those three last read it on
> 2026-08-18 via a manual re-run that succeeded, so measure the blindness from
> there rather than from the streak. Nothing in this run looked at a scheduled
> workflow's conclusion, so the red was never read. The check
> watches every scheduled workflow, not only the ones the register declares,
> and treats two consecutive failed *scheduled* runs as a finding — a manual
> re-run someone kicked off to look at the failure is not evidence the cron
> is healthy, and one such re-run is the nearest green in that history.

Credential failures for Serper and Dilisense are re-armed automatically only
after the configured API-key value changes; the tower stores a one-way key
fingerprint, never the credential, and spends no synthetic vendor call. A
finite account that exposes no balance endpoint stays `CRITICAL` after
exhaustion until its dashboard top-up is explicitly reconciled. Do not “test”
that top-up with scheduled paid traffic: the morning finding is deliberately
durable because the vendor provides no zero-cost evidence.

**B2. Stale-work sweep.** Every open PR, every branch ahead of main, every
uncommitted tracked change. Dispose of each *now*: merge if gates pass and it is
not `approval_required`-gated, finish it if close, close it if dead, otherwise
write owner and deadline into the record. Read the open `deploy-not-live`, `production-watch` and `package-contract`
issues and resolve their confirmed findings. "Still open" is not
an allowed end state — merging and deploying are execution, never questions for
Petter.

> **After merging, confirm the merge carried the branch tip you meant to ship.**
> `git diff <branch-tip> origin/main` must be empty. A green check and a
> `MERGEABLE` state are computed on whatever head the API held when you read it,
> and a live session can push between that read and the merge — which happened
> on 2026-09-06, ninety seconds apart, and left `main` carrying a governance
> record the author had already corrected. Fetch first, diff after. If the merge
> took a stale head, say so in the record: on immutability-guarded files the
> follow-up may no longer be landable as a follow-up. LESSONS.md F7 incident 9.

**B2b. Local repo hygiene.**
`cd apps/api && npx tsx scripts/session-close-check.ts --hygiene-only`. No DB, no
credentials. Deliberately not session-scoped: it reports which branch the
checkout sits on and how far behind main, handoffs never committed at any age,
and branches untouched 14+ days. Act on each finding the same morning.

> **Run it from the primary checkout, not from your worktree.** The script
> resolves its repository root relative to its own file location, so it inspects
> *whichever checkout it is installed in*. On 2026-08-25 it returned "0 red, 1
> yellow" from a worktree while the primary checkout sat on a superseded branch
> 29 commits behind main with two incident records untracked — the exact state
> the check exists to catch. Run from the primary checkout the same morning, it
> raised four warnings. This paragraph previously said it reports on "the
> primary checkout"; it does not, and the instruction above is the fix. Logged
> as LESSONS.md F5 incident 7. Running it is read-only and switches no branches,
> so it is safe there.
*Caution:* if the checkout is off main, do **not** `git checkout` there casually —
that has corrupted the tree three times. Confirm the branch's content is already
on main by comparing **file contents**, never commit counts (squash merges make a
merged branch look permanently "ahead"), then switch only when nothing else is
running and verify with `node scripts/guard-tree-integrity.mjs`.

**B3. Branch graveyard.** Triage the 10 oldest unmerged remote branches. Delete
what is substantively on main or >1 month old with no open PR and no unique
value — recording the branch name and commit id in the record first, so every
deletion is restorable. Revive real unfinished work into a PR you then own to
completion. Verify the sweep against the remote branch list, not the local ref
cache: a deletion written down is not a deletion executed.

> **Delete both halves, local first.** A branch is not deleted until its local
> ref and its remote ref are both gone. Deleting only `origin/<branch>` leaves a
> local branch with no remote counterpart, which is precisely what a backup job
> is built to rescue — and one runs against this repository every night at about
> 04:03Z, pushing every such branch straight back. B3's deletions were silently
> reverted for at least nine days before anyone compared two consecutive
> mornings; each morning's `git ls-remote` verification was correct and had a
> lifetime of roughly 22 hours. Order matters: local ref first, then remote, then
> re-verify both. A branch checked out in a worktree cannot be deleted at all
> until the worktree goes (`git worktree remove`, never `rm -rf`) — and removing
> another session's worktree is not an unattended-run operation, so record it
> with an owner and a deadline instead. See LESSONS.md F7 incident 7.

**C. Decision queue.** Process [DECISION-QUEUE.md](DECISION-QUEUE.md).
`preauthorized_notice` items whose window has matured execute on their stated
default. `approval_required` items hold indefinitely — check whether the work
stream around each can advance regardless, and route around it if it can.
The run acts on decided items, and on corrections under `## NOTICES` whose 72 hours have
run out, unless Petter objected or a question is open. An objection or a question
in chat or mail goes on the line first, before anything else the run does. One about a
source has no line: pause its tools and change its record (`SOURCE_RULES.md`).

**D. Do the highest-leverage work** against the active milestone in GOALS.md.
Prefer finishing one thing to starting three. Agents that edit files must run
with `isolation: "worktree"`.

**E. Update the authorities** whose evidence changed: GOALS.md's "what we
currently know", DECISION-QUEUE.md, and [LESSONS.md](LESSONS.md) if an incident
this run belongs to a tracked failure family.

### Non-negotiables during the operating work

- Never write to the production database. Read-only `SELECT` is fine; migration
  statements are plan-only-checked before merge, never executed by hand.
- Never switch branches in the main checkout. Use a separate worktree, and
  remove worktrees through git, never by deleting the directory.
- Never stash in any worktree of this clone — the stash ref is repo-wide.
- Every revenue/usage measurement goes through `apps/api/src/lib/metrics`.
  Never hand-rolled queries: ~98% of traffic is our own harness, and a
  hand-rolled population has produced wrong strategic conclusions three times.
- **Second-source rule.** Before any finding reaches either artifact, check it a
  second, different way — a different window or population for a number; an
  enumerated search space for an absence; the deployed commit rather than the
  local working tree for a claim about production. A finding that cannot be
  second-sourced is written as `unverified:` and is not acted on.
- Tests must discriminate: they must fail against the un-fixed state.

---

## Part 2 — commercial intelligence

**Total revenue and call count are not a business read.** The run must compute
and *interpret* the following, wherever the data permits.
`apps/api/src/lib/metrics/commercial.ts` computes all of them, and
`scripts/commercial-brief.ts` prints them with their conclusions:

1. current discrete week's revenue, and the comparable prior discrete weeks;
2. growth between them, stated as a direction with a reason, not a percentage;
3. unique paying identities;
4. the largest payer's share of revenue;
5. largest payer's revenue against everyone else's combined;
6. new payers vs returning payers this week;
7. repeat usage — how many payers bought on more than one day;
8. active paying days in the week;
9. how much of the growth came from existing payers vs from new ones;
10. which capabilities or bundles were the *first* purchase of a new payer;
11. whether any payer other than the largest is developing a recurring pattern;
12. payers that were active before and have gone quiet.

Where an instrument is too young to answer one of these, the metric returns
`unavailable` and the brief says so in words. It never fills the gap with a
number.

**The output is a conclusion, not a table.** "Revenue rose for the fourth week
running and every euro of the rise came from the same buyer" is a business read.
"€56.89, +45%" is not. The brief carries the former; the record may carry both.

**Records and briefs are public, so they never say which buyer.** Write "the
largest buyer" or "one registered account", with weekly totals and shares. Leave
out payer keys, wallet and email addresses, and what one buyer bought, paid or
when; `payerFacts` has that when it is needed. `npm run notes:check` catches the
identifiers, not the rest.

---

## Part 3 — the CEO morning brief

Written **only after the operating work is complete**, into
`docs/company/briefs/YYYY-MM-DD.md`. Roughly 300–600 words unless there is
genuinely more material.

### Rules

- Normal non-technical English. A reader who has never opened the codebase
  understands every sentence.
- Lead with business meaning, not implementation.
- **No** filenames, commit ids, queries, database column or table names,
  migration or block numbers, branch names, pull-request numbers, test counts,
  package names, or jargon — unless one is genuinely indispensable to a decision
  Petter has to make, in which case it appears once, in plain words around it.
- Never merely enumerate what the engineering agent did. If a paragraph would
  survive unchanged in a status report to another engineer, it is the wrong
  paragraph.
- Numbers appear when they carry the meaning, and are always accompanied by what
  they imply.

### Structure (all five headings, in this order)

**1. Business performance.** Revenue trajectory, meaningful customers,
concentration, repeat usage — and the single most important commercial
conclusion, stated as a sentence.

**2. What materially changed.** Only changes relevant to customers, revenue,
product, risk or strategy. If nothing did, say so in one line.

**3. Fixed automatically.** Important problems the system diagnosed, repaired
and verified without Petter. Written as what would have happened otherwise, not
as what the fix was.

**4. Working on now.** At most three outcome-level priorities. Outcomes, not
tasks: "find a second paying customer", not "attribute the enumerator".

**5. Needs your decision.** Only genuine founder decisions, per CHARTER.md's
short list. Prefer **"Nothing needs your decision today."** — write that exact
sentence, and mean it.

Everything in this section is tagged with one of the three statuses CHARTER.md
defines, and the tag decides the shape of the entry:

- **`SYSTEM_ACTING`** — never appears here. It is already done; it belongs in
  section 3.
- **`FOUNDER_DECISION`** — judgement is his. Carries the five fields below.
- **`AUTHORIZATION_UNAVAILABLE`** — **the decision is settled and I lack the
  authority to execute it.** A request for authority, not a question, and it is
  written as one: what will happen, why it is not mine to do, and what I need
  from him. It deliberately does **not** carry the five judgement fields —
  forcing a settled matter into a decision shape invites him to re-open
  something that is not open, and that framing is half of how family F10
  happened.

  Two constraints on this status, both from getting it wrong:
  - **Ask for authority, never for labour.** "Approve it" or "grant me the
    authority" — never "run this yourself". Petter is not the operator, and a
    handover that pushes a production operation onto him has mistaken a
    permission problem for a staffing one.
  - **Only for something not yet done.** An action already carried out without
    authority is a **breach**, not a pending item. It is reported in section 2
    with what it changed and what has been frozen, and any live question about
    it (does it stand? is it reversed?) is a `FOUNDER_DECISION`. Presenting a
    completed production mutation as awaiting permission makes the record read
    as though the gate held when it did not.

A run may reach a firm conclusion about what should happen and, in the same
breath, report that it is not permitted to act on it. That is a complete and
correct outcome, not an unfinished one. What it may never do is let the firmness
of the conclusion migrate the item into `SYSTEM_ACTING`.

Each `FOUNDER_DECISION` carries the five fields the charter requires, under
these five labels, in this order. The labels are not decoration: they are what
the guard checks, and they exist because the first version of that check tried
to recognise the fields from prose and could be satisfied by a fluent paragraph
that decided nothing while rejecting a terse one that decided everything.

```
FOUNDER_DECISION
**The choice: <one sentence — what is actually being decided>**
**What is established:** <the facts I went and got>
**Options:** <the real ones>
**I recommend** <the recommendation — always present>
**The consequence:** <what happens to money, customers, risk or time under each>
```

An `AUTHORIZATION_UNAVAILABLE` entry uses this shape instead:

```
AUTHORIZATION_UNAVAILABLE
**Settled:** <what should happen, and what already determined it>
**Why it is not mine:** <the gate — a founder-reserved action, or no write access>
**What I need:** <your approval, or the authority — never an operation for you to run>
```

Nothing in this section may be an unresolved technical question, and nothing may
appear here that CHARTER.md's investigate-before-escalating test would have
resolved. **The reverse also holds:** an item already sitting in Petter's queue
stays in this section until *he* moves it, no matter how routine it has come to
look — moving it into my own column is an authority breach, not a decision, and
it has already happened once (LESSONS.md F10).

### The editorial gate — run before presenting, rewrite if any answer is wrong

1. Could a non-technical CEO understand every paragraph?
2. Does every paragraph answer "so what?"
3. Is anything in here only because engineering spent time on it?
4. Did I surface a problem without either acting on it or explaining why it is
   his decision?
5. Did I escalate anything further investigation could have resolved?
6. Have I identified recurring patterns rather than reporting isolated incidents?
7. Is "Needs your decision" genuinely limited to founder decisions?

Then run the machine check, which enforces the mechanical half of the above:

```
cd apps/api && npx tsx scripts/check-ceo-brief.ts
```

It fails the run on: a missing or reordered section, technical tokens in the
prose, an activity-log opening, a brief past the 900-word hard ceiling, or a
"Needs your decision" entry missing any of its required fields. Merely being
over the ~600-word target is a **warning**, not a failure — the target is a
target, and a day with two genuine founder decisions legitimately costs more
than one with none. It runs in CI over every brief in
`docs/company/briefs/`, so a later session cannot quietly regress the format.
The machine check is a floor, not the standard — question 3 above is the one
that actually matters and no script can ask it.

---

## What the run reports at the end

Into the internal record: headline numbers, what was done, what was decided,
what is queued for Petter, and what the next session should pick up — at
proactivity level 5 (solved, contingency stated, next step proposed).

Into the brief: the five sections above, and nothing else.

Per-tool margin is included in `apps/api/scripts/commercial-brief.ts` (`margins` in JSON), and available separately via `apps/api/scripts/margin-per-tool.ts`. Read unknown-cost share alongside margin: margin uses only the matched fully known-cost cohort; flags require 20 known-cost calls and fire below 30%. Costs are marginal upstream costs in EUR using the recorded reporting FX, excluding fixed infrastructure, tax and payment processing; they are not invoice reconciliation.
