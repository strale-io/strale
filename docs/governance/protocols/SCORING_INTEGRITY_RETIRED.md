---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Scoring Integrity (retired with the SQS engine — DEC-20260503-B)"
moved_at: 2026-12-21
---

# Scoring Integrity (retired with the SQS engine — DEC-20260503-B)

> **Authoritative text.** Moved verbatim from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file.

The Scoring Integrity Protocol has been retired. The SQS engine, `sqs.ts`,
`EXTERNAL_SERVICE_PATTERNS`, `isExternalServiceFailure`, and `computeFromRows`
no longer exist (PR1 deletion 2026-05-05). When a capability scores poorly under
a future routing-engine signal, the same root-cause discipline still applies:
diagnose the underlying issue (missing credential, bad fixture, real bug) and
fix it; never bend the substrate to mask a specific capability's behaviour.

See also: Capability Onboarding Protocol (DEC-20260320-B).
