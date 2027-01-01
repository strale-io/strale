Intent: take over as Strale master on account gmail for the wow-core takeover (session_01Ms71Zk5h1kzfAQGAoKhKpQ), run the wow-core comms sync the 2026-11-27 takeover could not, and resume from the newest handoff.

# 2026-11-29 Strale master takeover, account gmail

Session session_01Ms71Znt4MWkJWidnR8yxUh, evening of 2026-11-29 Swedish time.

- **Lease:** newest LEASE (2026-11-29 16:51 Swedish time, account `gmail`) names only `wow-core`. `lease --check --session session_01Ms71Znt4MWkJWidnR8yxUh --parent session_01Ms71Zk5h1kzfAQGAoKhKpQ` answers active (account label match, `WOW_ACCOUNT_LABEL=gmail`), so no `--add`. Once the lease has a `strale` entry, check without `--parent`.
- **Bus and wow-core:** both attached with `add_repo` (the bus was not reachable at session start). wow-core cloned read-only at 83f3bc3.
- **Scheduled tasks:** none created. Strale keeps no Claude routines by design (`docs/company/RECURRING.yaml`).
- **Account usage:** no `rate_limit_event` on this session yet.
- **Resumed from:** `2026-11-27-master-takeover-hotmail-ra.md` ("Next authorised action": the comms sync) and `2026-11-29-checkin-morning.md` ("Next session").

## Done

1. **wow-core comms sync 88a8b84 → 83f3bc3** (`pwsh scripts/sync-to-project.ps1 -Profile comms`, dry run first). Changed: `.claude/scripts/wow-hook.mjs` (the `wow-pushed` self-tag check, founder 2026-11-29; the cloud Codex tripwire that points at the model desk), `docs/COMMS_CORE.md` (the close note), the comms stamp and manifest. Project-owned SessionStart, PostToolUse and Stop hooks kept. Checked: `node --check` passes; the hook passes a plain Bash call, refuses `npx @openai/codex` and refuses `wow-pushed` on another session.
2. **Shared name-extraction guard** (the 2026-11-29 daily run's follow-up 2). `cz-`, `danish-`, `estonian-`, `finnish-` and `norwegian-company-data` dropped their own copies of the model name-extraction step and use the shared `extractCompanyName` in `apps/api/src/capabilities/lib/browserless-extract.ts`. Its check, `looksLikeExtractedName`, now also serves `us-company-data`. A prose reply, a placeholder (`NONE`, `N/A`, `Unknown`) or an empty reply is a `CapabilityRefusalError` starting "Could not identify a specific <country> company name": unbilled, ignored by the breaker and the quality floor, and refused before any registry request. `business-license-check-se` was left alone: it is deactivated and searched Allabolag, which DEC-20261023-A bans. Tests: `registry-name-extraction.test.ts` (new) and `lib/extract-company-name.test.ts`. Receipt: `archive/receipts/2026-11-29-test-run-registry-name-extraction-guard.json`. The tests fail on origin/main (28 failures) and pass with the fix. Typecheck and the cost-class lint are clean. The whole suite was not run here, because the fleet hook keeps suites off a master's container; CI runs it.
   - Independent same-provider review in a separate read-only context. Round 1 was NO-GO on one MEDIUM: real names were refused, such as "This Is Global Limited", "I Squared Capital Advisors (UK) LLP" and French or Czech legal names over 10 words. Fixed: there is no word cap now, and an "I/It/This/There" opening counts only with a closing full stop that is not a legal-form abbreviation. The round-1 LOWs (prose that slipped through, curly apostrophes, the cost-class lint losing sight of ANTHROPIC_API_KEY) were fixed too.
   - Round 2 was GO. Its LOW 1 ("I Love Rewards Inc.") is fixed.
   - Accepted residuals: "Cannot Stop Productions Ltd" is refused; "INDV is a ticker symbol." is still searched, which is no worse than before.
3. **Bus:** nothing newer than 2026-11-06 on `strale-planning`. Open asks for strale: 20, unchanged by this session.

## Next session

Carried from `2026-11-29-checkin-morning.md` "Next session" (item 2 done above): post-deploy check of `us-company-data` refusing prose, second-buyer watch, R3 x402 exit receipt on or after 2026-12-01, the three overdue weekly rows, and Petter's go on the DataCircle reply and the probe402 follow-up.

Next authorised action: merge strale-io/strale#1110 once CI is green, then verify /health carries it | Owner: Strale master | Blocker: CI
