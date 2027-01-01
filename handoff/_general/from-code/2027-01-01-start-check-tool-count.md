Intent: a new version that has lost many tools does not take over, and one missing tool is reported without stopping the service.

# Start check on the number of tools (1 January 2027)

`apps/api/src/lib/startup-tool-check.ts` runs after the startup migrations and before the server listens. It compares the tools this process loaded with the tools switched on in the database, and with the last good start (`startup_tool_counts`, one row per commit, block 0219).

| At start | What happens |
|---|---|
| Everything switched on is loaded | Starts |
| A few on sale are missing (up to 2%, at least one) | Starts, error log line and one alert a day per list of missing tools |
| A new commit is missing more than 2%, and more than at the last good start | Refuses to start; the healthcheck fails and the previous deployment keeps serving |
| The same loss on a commit that started well before (restart, Railway rollback) | Starts, critical alert |
| The same loss with no stored start, or no worse than the last good start | Starts, critical alert |
| More than 2% fewer tools are switched on than at the last start (`DEACTIVATED`, a migration, deleted rows) | Starts, one alert with the two numbers |
| No tools switched on in the database, or the check cannot read it | Starts, alert |

- **The first deploy with this check** has nothing to compare with, so a large loss only alerts that once. The old floor of 200 still applies.
- **Removing many tools on purpose:** switch them off too (`DEACTIVATED` in `auto-register.ts`). Deleting only the code of more than 2% of the tools on sale is refused.
- **Undoing a release that added many tools:** redeploy the previous version in Railway first. A revert commit is a new commit, and the added tools are still on sale.
- **Tools without code switched on in the database after the live version started:** redeploy the live version, so its start is stored with them missing. The refusal email gives all of these ways out.
- **If the check cannot read the database** before listening, it is done as soon as the database answers, and names what is missing.
- **Calls to a tool without code** were already refused with `capability_unavailable` and not charged. Nothing changed there.
- **After the deploy:** `startup_tool_counts` should hold a row for the commit that `/health` reports, and the log a `startup-tool-check` line. Any tools it names were already missing before.
