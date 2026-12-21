# Audit follow-up: founder approvals, 2026-12-20

On 2026-12-20 Petter asked "What do you need from me? Give me your recommendations"
about the platform audit (three external reports, consolidated in the session's audit
plan). The session gave eleven recommendations, each "yes". Petter replied in session:
**"Yes to all"** (session_01CR5YPsyHpCgqVKcS7bGmQt, 2026-12-20, evening Stockholm time).

This file records what was approved, and where each item stands. It is an execution
record, not a new policy: items that change customer-facing terms or data retention
still go back to Petter with the exact wording or period before anything changes, as
promised when they were proposed.

| # | Approved | Condition attached when proposed | Status |
|---|---|---|---|
| 1 | Test a database restore, and keep a weekly backup for 30 days (a few dollars a month) | none | Weekly backup on: the Postgres service's schedules read DAILY and WEEKLY since 2026-12-20. Restore test done 2026-12-21 (Stockholm morning): Petter restored the 2026-12-20 19:31 (Stockholm) volume backup into a separate service, Postgres-restored-20261220-1833, never over production. Its deploy reached SUCCESS, the log showed crash recovery from the backup then "database system is ready to accept connections", and Petter's Database tab showed the public tables (api_keys, batch_orders, business_summary_deliveries and the rest), 14.1 GB. Petter then deleted the copy; list-services afterwards shows only chromium, strale and Postgres, and the API /health stayed ok. Limit found: recovery is to the last daily backup, so up to a day of data could be lost. Point-in-time recovery is off; turning it on is a spend decision for Petter. |
| 2 | A refunded or disputed top-up takes back the credit it added | Show Petter the Terms wording first | Wording approved by Petter on 2026-12-21 ("yes on the refund Terms wording (#2)"). Terms §4 gains "Refunds and disputed payments"; the Terms version moves to 2026-12-21. Refunds (`charge.refunded`) and disputes take back the top-up's credit, bonus first, up to the balance left. Petter adds `charge.refunded` to the Stripe webhook endpoint. |
| 3 | KYB bundles run the PEP check on the named directors, not on the company name | none | Planned, after the sanctions/PEP routing batch (0.2). |
| 4 | Make the `web` check required on `main` | none | Pending; done through the GitHub API if the session is allowed. |
| 5 | Shorten CLAUDE.md into a map | none | Planned (cto-readiness T7 batch 2 already names this rewrite). |
| 6 | An internal note on the public events-page exposure; no outside notice | none | Pending; the leak itself was closed by strale-io/strale#1139 and verified in production 2026-12-20. |
| 7 | Delete test-harness rows in the production database | Scope first; bulk-delete rules apply (DEC-20260504-B) | Pending scoping. |
| 8 | Publish the corrected sanctions/PEP limitation text | Through a publication block and `db/seed-limitations.ts` | Ships with batch 0.2. |
| 9 | token-project-dd: keep the live security-risk definition at its live price (62 cents) and remove the duplicate | none | Planned. |
| 10 | Send the RIK email (OUTBOX `rik-open-data-403`) | Sent by the inbox routine, not by this session | Row marked approved to send. |
| 11 | Limit how long transaction rows keep the account link | Propose the exact period first | Period approved by Petter on 2026-12-21 ("yes ... on the 3-year period (#11)"): the 3-year transactions sweep clears `user_id`, `client_ip_hash` and `client_meta`, except on legal hold. The Privacy page already states this period, so its text is unchanged. No rows qualify yet. |

Also asked of Petter in the same exchange: delete the `api.strale.io` network secret in
the fleet cloud environment (a settings step only he can take).
