Intent: Google round-2 fixes: first-call docs (no-key curl, placeholder keys, npx form, prices), tool-page header CTA and sanctions intro, weekly-drift CI false issue and raw-error leak, CLAUDE.md facts.

- README: free-tier `curl` to POST /v1/do (iban-validate) at the top; hosted MCP config now sends no key. A made-up `sk_live_...` value is treated as a real key (`readBearer` only treats template shapes as absent; `authMiddleware` then answers "Invalid API key"), so keyed examples are optional and use `<your sk_live_ key>`.
- packages/mcp-server/README.md, apps/web docs/mcp.astro: same; local config uses `npx -y strale-mcp`; hardcoded prices replaced by "see catalogue".
- welcome.ts: `straleio` replaces the deprecated scoped package; regression test in agent-surfaces.test.ts.
- Tool pages: sanctions-check intro leads with Strale, Dilisense disclosed; header CTAs on every tool page.
- weekly-drift.yml no longer pins STRALE_FRONTEND_PATH to a missing path; check-output-schema.ts prints one sanitized line on failure.
- CLAUDE.md: eligibility knob (block 0069 vs 0066), `/health` commit field, manifest template required fields.
- Next: nothing blocks; the package READMEs reach npm only at the next mcp-server publish (not done here).
