# Paid recurring monitors, v1 design (2026-12-22)

Status: **design for DEC-20261220-B layer 2; v1 built dark.** Nothing here
changes a price, a public claim, or the Privacy or Terms pages. Updated
2026-12-23: the engineering before launch is built except the internal week.
Code: `apps/api/src/lib/monitors/`, `apps/api/src/routes/monitors.ts`,
`apps/api/src/jobs/paid-monitors.ts`, startup-migration block 0175.

## What a monitor is

A monitor is **one existing tool, a fixed input and an interval.** Every run
is an ordinary paid call to that tool at its normal catalogue price, and the
monitor reports when the tool's answer changes. There is no monitor price, no
bundle and no new tool. The value we add is the schedule, the spending cap
and change detection: on demand, a customer gets the same answer, but has to
run the scheduler and diff the results themselves.

The pricing research (`docs/research/2026-12-21-website-monitoring-pricing.md`,
PR #1186, claims unverified) agrees on the shape: do not compete with
1-minute pingers (at €0.02 a minute an uptime check costs about €864 a
month), and aim at hourly, daily and weekly checks where the diff is the
product. It also recommends price changes; v1 makes none.

## Which tools first

Only tools that are active, listed, priced (not free tier), and have an
output with a few fields whose change means something. The v1 list is code
(`lib/monitors/config.ts`), each entry naming its watched fields:

| Tool | Price | Watched fields | Shortest interval |
|---|---|---|---|
| uptime-check | 2¢ | status, status_code, final_url | 1 hour |
| url-health-check | 3¢ | is_up, status_code, ssl_valid | 1 hour |
| ssl-check | 3¢ | valid, is_expired, issuer, valid_to | 1 hour |
| header-security-check | 5¢ | grade, missing headers | 1 hour |
| tech-stack-detect | 3¢ | technology names | 1 hour |
| keyword-rank-check | 15¢ | found, position, url | 1 hour |
| keyword-rank-batch | 20¢ | found, position, url, each per keyword | 1 hour |
| whois-lookup | 5¢ | registrar, expires, name servers | 1 day |

None is on the `DEACTIVATED` list in `capabilities/auto-register.ts`.
Whether a listed tool can run right now (active, listed, not paused by its
circuit breaker) is decided by `POST /v1/do` on every run, not by this list.

`keyword-rank-batch` (added 2026-12-23) answers with one result per keyword.
Each watched field is compared keyword by keyword, so a different order in the
answer is not a change, and two keywords trading places is. The alert still
names only the field (`position`), not the keyword; the run's transaction
holds the full answer. The tool is not in the production catalogue yet, and
until it is, creating a monitor on it is refused (404 while the tool has no
row, 400 while it is not listed).

Left out of v1, and why:

- **page-speed-test**: left out because its numbers came from Google's
  PageSpeed Insights. Since 2026-12-23 Strale runs Lighthouse itself, so that
  reason is gone. What is left to settle first: each run holds one of the
  shared browser sessions for up to 50 seconds, and scores move from run to
  run, so a monitor would need a tolerance.
- **google-search, serp-analyze**: the output is a ranked list with no stable
  "changed" signal; keyword-rank-check is the monitorable form.
- **accessibility-audit** (30¢): reasonable later; its output needs a
  watched-field design of its own.
- **dns-lookup** and the other free tools: a free run bills nothing, so a
  paid monitor has nothing to charge for. Free monitors are a separate
  question.

## Billing

Each run is `POST /v1/do` made in-process (`lib/monitors/dispatch.ts`): the
real `doRoute` mounted in a private Hono app, with the monitor's owner set as
the authenticated caller exactly as `authMiddleware` would set them. So a run
gets every rule a customer's own call gets, with no second billing path:

- reserve, execute, capture on success (DEC-14): **a failed run is not
  charged**, because a failed call is not charged;
- the hourly account spend cap (DEC-21) and the per-key hourly and total caps;
- `max_price_cents` = the price when the monitor was created, so a later
  price rise pauses the monitor (`price_changed`) instead of charging more;
- the Idempotency-Key replay, input validation, the circuit breaker, the
  receipt and the audit trail.

The call is marked as a loopback peer, the documented in-process self-call
shape, so the per-IP anonymous limiter does not apply; the per-key limiter
(10 a second) does, and an account's runs are spread at most five per tick so
they do not trip it.

**Idempotent per slot.** A run row is unique per (monitor, scheduled slot),
and its Idempotency-Key is `monitor:<id>:<slot in microseconds>`. Two ticks,
two replicas, or a restart that re-reads an old `next_run_at` reach the same
row and dispatch nothing. A crash after the claim leaves the run
`dispatching`; recovery settles it from the transactions table by its key
(completed, failed, or never started) and **never re-sends the call**, so a
crash can cost one check but never a second charge.

## Spending cap and pause reasons

Each monitor has a `monthly_cap_cents` (calendar month, UTC; 1¢ to €100,
at least one run's price). Before a run, billed runs this month plus runs
still in flight plus this run's price are compared with the cap. A run that
would pass it is written as `skipped` with no call and no debit, and the
monitor pauses with `monthly_cap_reached`.

A monitor also pauses, without being charged, when a run is refused for a
reason further runs will not fix: `insufficient_balance`, `api_key_revoked`,
`account_closed`, `key_total_cap_reached`, `price_changed`,
`capability_unavailable`, `invalid_input`. Transient refusals (hourly spend
cap, rate limit, tool briefly unavailable) skip that slot and keep the
monitor running. Resuming does not lift the agreed price.

## Interval

At least hourly (`MIN_INTERVAL_SECONDS` = 3,600), at most 31 days, per-tool
floors above that (whois daily). Missed slots are not backfilled: after
downtime the monitor runs once and moves to its next future slot. At most 50
monitors per account.

## Alerts

**Webhook only in v1**, on the existing job-callback plumbing
(`lib/jobs/callbacks.ts`): the account's signing secret from
`GET /v1/jobs/webhook-secret`, `Strale-Signature: t=…,v1=…`, `Strale-Event-Id`
= run id, the SSRF-checked fetch with no redirects, the same bounded retry
schedule. Events: `monitor.changed` (a watched field differs from the last
successful run; the first run is the baseline) and `monitor.paused`. Like job
callbacks, the body carries ids, the event, the names of the changed fields
and a URL to read the runs, never the tool output or the watched values.

An alert not sent within 24 hours of its run is dropped (`alert_state`
`expired`). The retries end after about seven hours, so this only happens when
the sender was not running for that account. The alert of a pause that still
lasts is kept, because otherwise the owner never hears that monitoring stopped;
it gets the normal number of attempts, and is dropped once the monitor has been
resumed, paused again or deleted.

Email alerts are not built: see the open questions.

## API (dark until launch)

All behind an API key, scoped to the account; a scoped key sees only the
monitors it created, and their runs bill under that key's caps.

- `POST /v1/monitors` — `capability_slug`, `inputs`, `interval_seconds`,
  `monthly_cap_cents`, optional `webhook_url`, `name`. Checks the tool is
  monitorable, the interval and cap, the required inputs, and makes a dry run
  through `/v1/do` (no charge) before creating. First run is due at once.
- `GET /v1/monitors`, `GET /v1/monitors/:id` (adds billed this month),
  `GET /v1/monitors/:id/runs`.
- `PATCH /v1/monitors/:id` — `monthly_cap_cents`, `interval_seconds`,
  `webhook_url`, `name`, checked as at creation. See below.
- `POST /v1/monitors/:id/pause`, `POST /v1/monitors/:id/resume`.
- `DELETE /v1/monitors/:id` — soft delete; the input, the name, the watched
  values and the webhook URL are cleared at once.

### What a change does

- **The agreed price per run cannot be changed**, up or down. A cap is checked
  against that price, not today's, and a monitor whose tool got dearer still
  pauses with `price_changed`.
- **A cap below what is already billed this month** is accepted. Nothing is
  refunded; the next due run is skipped and the monitor pauses with
  `monthly_cap_reached`. A run already started when the change lands still
  finishes, and is charged if it succeeds. Raising the cap later does not
  resume the monitor; `resume` does.
- **A new interval** counts from the last run and never makes a run due in the
  past. A run in flight is not repeated or charged twice: the next slot is one
  new interval after it. A monitor that has not run yet keeps its first slot.
- **Clearing the webhook** cancels alerts not yet sent; a new URL receives them.
- **A deleted monitor** answers 404 and nothing is written back to it, also
  when the delete lands while the change is being made.

### The switch: `STRALE_MONITORS_ENABLED`

| Value | Scheduler | Routes | OpenAPI and MCP tools |
|---|---|---|---|
| `true` | runs every account's monitors | open to every account | published |
| `internal:<account id>[,<account id>…]` | runs only the listed accounts' monitors | open to the listed accounts; the same 404 as off for everyone else | not published |
| unset, or anything else | not registered | 404 | not published |

The list holds account ids (`users.id`), and one entry that is not an id makes
the whole value invalid. `internal` without a list, or with an invalid one, is
off, and the boot log warns that the value was not understood. The accounts
are not recognised by email address (`lib/internal-accounts.ts`), because
signup does not verify that the caller owns the address. No real id belongs in
this repository; the list lives in Railway only.

The runner and the alerts fail closed: whenever the value is not `true`, the
monitor of an account that is not listed is neither run, charged nor alerted
on, also one left from an earlier launch. The scheduler and the OpenAPI document read the switch at boot, so a
change takes a restart, which setting the variable in Railway causes.

`/health/jobs` lists `paid-monitors`, expected every 5 minutes (the job ticks
every minute; 5 is its lease), stale after 15. While the switch is off the job
reports fresh, as other workers that are deliberately off do.

### Rolling back from `true`

1. Unset the variable in Railway, or set an `internal:` list. After the
   restart no customer's monitor runs, is charged or sends an alert. A run
   already sent is settled from the ledger only while the scheduler runs, so
   prefer the `internal:` list if runs were in flight.
2. Customers now get 404 on every monitor route: they cannot list, pause or
   delete a monitor. Closing the account still deletes its monitors. Tell
   affected customers if the stop is more than a short one, and handle a
   request to delete one monitor by hand.
3. Before setting `true` again, know what starts by itself: every monitor
   still active whose time has passed runs once, and is charged, within the
   first ticks. Missed slots are not made up. Alerts whose run is more than 24
   hours old are dropped, except for pauses that still last; the rest are sent.
   If the stop was long, ask whether to pause the monitors first.

## Data kept

`monitors.inputs` (what to check, usually a URL or domain) and
`monitors.last_snapshot` (the watched values of the last run) live while the
monitor exists and are cleared on delete. Run rows hold no output, only
state, cost, the transaction id and the names of changed fields. The output
of each run is on its transaction row and is redacted with it at 90 days,
like every call.

## x402

**Wallet only in v1.** An x402 payment is a signed authorisation for one
request, settled as that request runs; there is no x402 credential the
scheduler could use for a future run. A prepaid x402 monitor would mean
taking USDC up front and holding it as a balance to spend later, which is
custody of customer funds and a legal question, not an engineering one.
x402 buyers can still schedule the tool themselves and pay per call.

## MCP

Three tools on the hosted broad `/mcp` server, registered only when the switch
is `true` (`lib/monitors/mcp-tools.ts`): `strale_monitor_create`,
`strale_monitor_list` and `strale_monitor_delete`. Each description states the
price per run of every tool the live catalogue lists and the monthly cap, as
the connector already states prices (DEC-20261219-A). They forward to
`/v1/monitors` under the caller's API key. The Claude connector, the narrow
servers and the npm package do not have them; the package gets them, if at
all, in a release after launch.

## Before launch (engineering, no founder decision needed)

- Run a week with the switch on for internal test accounts only: set
  `STRALE_MONITORS_ENABLED=internal:<account ids>` in Railway.

Built on 2026-12-23: the internal-only mode, the heartbeat, `PATCH`, the
OpenAPI descriptions and the MCP tools, all described above.

### The one-week trial

Approved by Petter on 2026-12-23: one week, Strale's own account only,
watching strale.io, at most EUR 5 of that account's balance, nothing
published. Code: `lib/monitors/trial.ts`, `routes/internal-monitors-trial.ts`
and the workflow `monitors-trial.yml`. Steps for the run, the setting and the
clean-up: `handoff/_general/from-code/2026-12-23-monitors-trial.md`.

- **Start, status, stop** are the only three things the workflow can ask for,
  behind the onboarding run's secret and GitHub approval. What they do is
  fixed on the server. The answer and the public Actions log hold counts, tool
  names and the trial's own cents; the account id goes to the server log only.
- **The hard limit** is the lifetime cap of 500 cents on the one API key all
  trial monitors run on. It is checked under the wallet lock on every call and
  does not reset, unlike the monitors' own monthly caps when the week crosses
  1 January. There is one key ever: after its end the trial cannot be started
  again.
- **Seven days** count from the first run, not from the setup, so waiting for
  the Railway setting costs nothing. A trial that never ran ends 14 days after
  setup. API keys have no expiry, so the scheduler ends it: before each tick
  claims anything it revokes the key and deletes the monitors. If that fails,
  the tick fails and runs nothing.
- **Monitors** (the most a week can bill, 169 hourly and 8 daily slots):

  | Tool | Interval | Price | Week |
  |---|---|---|---|
  | uptime-check | hourly | 2c | 338c |
  | ssl-check | daily | 3c | 24c |
  | header-security-check | daily | 5c | 40c |
  | tech-stack-detect | daily | 3c | 24c |
  | whois-lookup | daily | 5c | 40c |
  | url-health-check, on an address that turns on and off | hourly | 3c | 12c (its cap) |
  | Total | | | 478c |

  The on/off address answers 200 or 503 by how many of its monitor's runs have
  finished, so each run sees the other state whatever minute it lands on. Four
  runs reach the 12-cent cap and the fifth pauses it: change detection, both
  alerts and the cap are proven within about five hours. If those hours cross
  1 January (UTC) the cap resets once and it bills up to 12c more, still under
  the 500.
- **Reading it**: a `monitor-run` line per run, a `monitors-trial-webhook` line
  per alert received with a valid signature, and a `monitors-trial-summary`
  line at start, each UTC day, after a restart and at the end. The summary
  compares slots due with runs recorded and what the runs say they cost with
  what the wallet ledger says the key was charged; `reconciles` is true only
  when all of it agrees.
- **Customer figures** leave the trial out through the internal-account rule.
  The public `last_customer_call_at` of a tool left out only the test runner;
  it now leaves out all of Strale's accounts.

## Open questions for Petter

Only spend, legal, pricing and public claims:

1. **Launch and public claims.** Turning the switch on for customers, and any
   website, docs or listing copy about monitors, is a public claim.
2. **Privacy and Terms wording.** The Privacy page should say that a monitor
   keeps its input (a URL or domain) and the last watched values for as long
   as the monitor exists, deleted with it, and that runs follow the normal
   90-day redaction. The Terms should say that each run is charged at the
   tool's price, that the monthly cap is the most one monitor can spend in a
   calendar month (UTC), and that failed or skipped runs are not charged.
3. **Email alerts.** Emailing customers when a monitor changes is outward
   communication from Strale; webhook-only until you decide.
4. **Monitor pricing.** v1 charges each run at the tool's price. Any monitor
   discount, plan or bundle (the research suggests some) is a pricing
   decision.
5. **page-speed-test** needs a tolerance for scores that move from run to
   run, and a limit on how many runs a monitor may take at once.
6. **Prepaid x402 monitors** would hold customer USDC: custody and legal.
