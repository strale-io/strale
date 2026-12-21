Intent: audit batch 0.5, so that critical findings reach a person instead of only being written to a table.

What changed
- alertOnce records whether the email went out (details.sent). A failed send is retried after 30 minutes, at most 3 times per cooldown, instead of being silenced as if delivered. Rows written before this change count as delivered.
- Failed critical meta-monitoring checks page once a day per check. capability_staleness counts only scheduled suites (paid capabilities are never scheduled, DEC-20260503-B), so it no longer reads as permanently critical.
- Invariant checks 5 (correctness floor) and 6 (broken solutions) and the integrity-hash receipt block page once a day at most. The integrity-hash page is sent after the chain transaction commits.
- Intelligent alerts: the cooldown survives restarts (situation_alert_cooldown), and an undelivered outage escalation is retried at most 3 times per outage.
- production-watch: the ingest-ee-directors acknowledgement is renewed to 2027-01-31 (still waiting on RIK).

After deploy: check that new health_monitor_events rows with event_type alert_sent carry details.sent, and whether any are false (which would mean ALERT_RECIPIENTS or the Resend key is not working). Expect a handful of first-day pages for checks that are already failing: bounded to one per check per day.

Tests: alert-once.integration (4), intelligent-alerts.delivery, meta-monitoring.paging (3), meta-monitoring.integration, invariant-checker.broken-solutions-page (2). 18 passed against a real Postgres on 2026-12-21.
