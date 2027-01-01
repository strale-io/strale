Intent: show the founder each week where paying buyers come from, so a distribution bet can be scaled or stopped (P-016).

## What lands

- The first business summary email of the week that is delivered carries a table for the last full week and the
  week before: cash revenue with and without the largest payer, new and repeat buyers, sign-ups and first calls
  within a day, failures on our side, and buyers and revenue per source. Same private recipient. Not on the bus.
  No migration: the delivered row carries `weekly_sources: true` in its payload, and that is what makes it weekly.
- `cashedCalls` can now be split by one text expression (`cashedCallsBy`). Its own queries and results are unchanged.
- Recorded from now on: calls through the Claude connector carry `src=claude-connector`; A2A calls carry
  `X-Strale-Client: strale-a2a/1`.
- A referring site counts as a known venue only when it is that venue's domain or a subdomain of it.
  `notgithub.com` used to count as GitHub, in this table and in the discovery log.
- Closing an account clears `users.signup_src`, and the deletion answer lists it.

## Open

- Website sign-ups record a source only for our X and LinkedIn campaign links, as before, so most show as "not
  recorded". The change that records one word for the rest is on `claude/signup-source-word` and waits for the
  founder's yes to a Privacy page sentence. The words it sends are already printable in the table.
- P-016 also asks for first calls per new tool. That is not in this change.

## After deploy

1. The next summary email holds "Where paying buyers come from, by week", and the one after it does not:
   `SELECT report_day, payload->>'weekly_sources', sent_at FROM business_summary_deliveries ORDER BY 1 DESC LIMIT 8`.
   No `business-summary-payer-sources-failed` in the logs.
2. Its cash total for the last week equals "paid in cash" for the same week further up in the same email.
