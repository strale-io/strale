Intent: the monthly limit on an account's free calls starts on 1 January 2027 (00:00 UTC) for every account, and the start for existing accounts can be moved by changing one line.

**Now:** `apps/api/src/lib/free-calls-start.ts` holds two dates, both `2027-01-01T00:00:00.000Z`. Before its start an account's calls to free tools are neither counted nor charged; `free_calls` in answers and in `GET /v1/wallet/balance` then has `limit_starts_at` and `note` in place of a count. From the start on, counting begins at zero. An account whose creation date cannot be read counts as an existing one, and that is logged (`free-calls-account-without-creation-date`).

**To give the existing accounts a later start** (for example 1 February), before 1 January 2027 UTC:
1. Set `EARLIER_ACCOUNTS_LIMITED_FROM` to `"2027-02-01T00:00:00.000Z"`. Leave `LIMIT_LIVE_AT`. Accounts created before 1 January then start on 1 February; newer ones have the limit at once. Both situations are tested.
2. All texts built from the dates change with it. The sentence is copied in `README.md`, `docs/api-quickstart.md`, `docs/claude-connector.md` and `packages/mcp-server/src/tools.ts` (`ACCOUNT_LIMIT_START`), and the dates are named in `account-free-calls.pglite.test.ts`; the tests fail until those match. `free-calls-start.docs.test.ts` and `account-free-calls.pglite.test.ts` are the only ones. The date also stands in `packages/mcp-server/README.md` and in the decision text, which no test reads. A `strale-mcp` version already published keeps its text.
3. Merge and deploy. After 1 January the same change would stop the limit for accounts that already have it: their calls are then free until the new date.

**To switch the limit off:** set `STRALE_ACCOUNT_FREE_CALL_LIMIT=off` in Railway (`false` and `0` work too, in any case). Every account has free calls without a count again, and the API's answers and descriptions, the hosted MCP server included, name no account limit. The website and the published packages keep their text until a release changes them. What was charged before is not returned.

**Once the start is past,** the dates can stay: nothing more depends on them. The hosted MCP server gives the start date in its texts until then and drops it by itself.

Receipts: `archive/receipts/2026-12-28-test-run-free-calls-start-1-january.json` and `2026-12-28-test-run-free-calls-start-hosted-texts.json`.
