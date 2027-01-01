Intent: show the founder each week where paying buyers come from, so a distribution bet can be scaled or stopped (P-016).

## What lands

- The first business summary email of the week that is delivered carries a table for the last full week and the
  week before: cash revenue with and without the largest payer, new and repeat buyers, sign-ups and first calls
  within a day, failures on our side, and buyers and revenue per source. Same private recipient. Not on the bus.
  No migration: the delivered row carries `weekly_sources: true` in its payload, and that is what makes it weekly.
- `cashedCalls` can now be split by one text expression (`cashedCallsBy`). Its own queries and results are unchanged.
- Recorded from now on: calls through the Claude connector carry `src=claude-connector`; A2A calls carry
  `X-Strale-Client: strale-a2a/1`; a website sign-up sends one word for how the visitor arrived.
- The website word comes from our own fixed list (`apps/web/src/lib/signup-label.ts`). It follows the visitor as
  `?src=` on links to our public pages. No cookie, no storage, no identifier, no referrer address.

## Open

- The Privacy page's "Account & billing" list does not name the sign-up source, and did not before this change,
  when `users.signup_src` was already saved for some links. Whether to add it is the founder's call.
- P-016 also asks for first calls per new tool. That is not in this change.

## After deploy

1. The next summary email holds "Where paying buyers come from, by week", and the one after it does not:
   `SELECT report_day, payload->>'weekly_sources', sent_at FROM business_summary_deliveries ORDER BY 1 DESC LIMIT 8`.
   No `business-summary-payer-sources-failed` in the logs.
2. Its cash total for the last week equals "paid in cash" for the same week further up in the same email.
3. Later: `SELECT signup_src, count(*) FROM users WHERE created_at > '<deploy>' GROUP BY 1` shows labels on new
   website sign-ups.
