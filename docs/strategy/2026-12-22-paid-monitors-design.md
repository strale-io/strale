# Paid recurring monitors, v1 design (2026-12-22)

Status: **design for DEC-20261220-B layer 2; v1 built dark.** Nothing here
changes a price, a public claim, or the Privacy or Terms pages. Code:
`apps/api/src/lib/monitors/`, `apps/api/src/routes/monitors.ts`,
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
| whois-lookup | 5¢ | registrar, expires, name servers | 1 day |

None is on the `DEACTIVATED` list in `capabilities/auto-register.ts`.
Whether a listed tool can run right now (active, listed, not paused by its
circuit breaker) is decided by `POST /v1/do` on every run, not by this list.

Left out of v1, and why:

- **page-speed-test**: its data-access check is pending (Google PageSpeed
  Insights resale terms). A scheduled product resells that data at volume,
  so it waits for the check.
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
- `POST /v1/monitors/:id/pause`, `POST /v1/monitors/:id/resume`.
- `DELETE /v1/monitors/:id` — soft delete; the input, the watched values
  and the webhook URL are cleared at once.

Every route answers 404 unless `STRALE_MONITORS_ENABLED=true`, and the
scheduler does not register. The routes are excluded from the public OpenAPI
document until launch.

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

Not in v1. At launch, three tools on the broad `/mcp` server (and the npm
package from its next release): `strale_monitor_create`,
`strale_monitor_list` and `strale_monitor_delete`, each stating the per-run
price and the monthly cap in its description, as the connector already
states prices (DEC-20261219-A).

## Before launch (engineering, no founder decision needed)

- Add `paid-monitors` to `lib/job-watch-contract.json` so a stalled scheduler
  shows on `/health/jobs` (left out so the dark launch does not raise a stale
  alert while the switch is off).
- Document the routes in `openapi.ts` and move them out of the internal list.
- A `PATCH` for cap, interval and webhook; today a change is delete and
  recreate.
- The MCP tools above, with the distribution checks for the package.
- Run a week with the switch on for internal test accounts only.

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
5. **page-speed-test** needs its Google terms check before it can be
   monitored at volume.
6. **Prepaid x402 monitors** would hold customer USDC: custody and legal.
