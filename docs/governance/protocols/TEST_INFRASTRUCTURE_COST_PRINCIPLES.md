---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Test Infrastructure Cost Principles (always enforce)"
moved_at: 2026-12-21
---

# Test Infrastructure Cost Principles (always enforce)

> **Authoritative text.** Moved verbatim from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file.

**Principle A — Zero-cost health probes:** Health probes in `dependency-manifest.ts` must
never consume billable API calls. Use `skipAuth: true` on the health probe for paid APIs
so the probe sends no auth header — a 401 proves connectivity without consuming quota.
Probes run ~4×/day per provider; authenticated probes waste 120+ API calls/month.

**Principle B — Input validation before paid APIs:** Every capability that calls a paid
external API must validate input and throw an error for empty, null, or sub-2-character
input BEFORE making the API call. This protects both test budget and customer-traffic budget.

**Principle C — Piggyback suites never scheduled:** Piggyback test suites (`test_type = 'piggyback'`)
receive data exclusively from real customer traffic via `recordPiggybackResult()`. The test
scheduler excludes them from all runs (test-runner.ts line 117). They are never executed proactively.
