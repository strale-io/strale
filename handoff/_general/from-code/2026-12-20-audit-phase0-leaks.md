Intent: Phase 0 batch 0.1 of the 2026-12-20 engineering audit plan: close the leaks.

What changed (PR on branch claude/trusting-goldberg-cjgehu):
- `/v1/public/ops/events` is off the anonymous allowlist and the public OpenAPI paths. Its alert_sent rows carried internal account ids (revenue-heartbeat dedupe keys); operators keep `/v1/internal/events`. Railway http logs: 77 anonymous 200 reads in the 30 days to 2026-12-20, from directory crawlers, browsers and curl; query strings are not logged, so whether any read included the account-id rows is unknown. Breach-note decision is Petter's (recommendation: internal record, low risk, no notification).
- Disputes (`routes/dispute.ts`): a key acts only on its own account's transactions; foreign ids fall back to the signed audit-token path or 404. Non-UUID ids answer 400 on dispute, verify and audit (`lib/transaction-id.ts`).
- `/v1/verify`: `?depth=abc` no longer becomes NaN (which skipped the walk while saying verified:true).
- `POST /v1/web3-assurance` answers 503 unless `WEB3_ASSURANCE_ENABLED=true` (unbilled paid upstream checks, no audit record). Hidden from the A2A and MCP server cards while off. The published strale-mcp tool `strale_web3_assurance` still exists and now gets a 503: remove or rebuild it in the next package release.

Tests: `routes/dispute-ownership.test.ts`, `lib/public-ops-allowlist.test.ts`, `web3-assurance/off-by-default.test.ts`; 5 fail against the previous code. Independent review (fresh read-only agent): PASS, one medium finding (cards still advertised web3) fixed in the second commit.

Next: verify in production after deploy (events 404 anonymously; dispute non-UUID 400; web3 POST 503), then batch 0.2 (sanctions/PEP routing; KYB sanctions steps get entity_type company via a startup migration).
