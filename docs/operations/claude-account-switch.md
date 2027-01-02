# Switching Claude accounts: the Strale checklist

Petter, 2026-12-21: "i would like strale to be agnostic to which account im currently logged in to."

Strale's production code has no link to any Claude account. What breaks on a switch is setup that lives on the account, outside the repo, plus work only one session or the PC can do. This page lists each item, what silently breaks without it, and how to check. A session start prints the missing environment variable names (`npm run handoff:orient`, block "Account setup").

## Environment variables (the account's cloud environment "fleet")

Names only, never values. A session started before a variable was added does not see it; start a fresh session.

| Name | Without it | Check |
|---|---|---|
| `BWS_ACCESS_TOKEN` | Sessions cannot read secrets from Bitwarden (`bws run`); work that needs a read- or test-tier key stops. | `[ -n "$BWS_ACCESS_TOKEN" ] && echo set` |
| `BWS_SERVER_URL` | The token has no server to talk to (EU Bitwarden), so the same failure. | `[ -n "$BWS_SERVER_URL" ] && echo set` |
| `WOW_BUS_REPO` | The bus (alerts, asks, the account lease) cannot be reached or attached; the health check cannot do its lease check. | `[ -n "$WOW_BUS_REPO" ] && echo set` |
| `WOW_ACCOUNT_LABEL` | The old-account fence does not know which account this is, so sessions from the account that no longer holds the lease can still push. | `[ -n "$WOW_ACCOUNT_LABEL" ] && echo set` |

## Network secrets on the environment Strale uses

Names only. The proxy adds them to requests, so sessions never hold the value.
- The Strale API key for `api.strale.io`: without it, production reads and checks that need a key fail with 401.
- The Neon token for `console.neon.tech`: without it, database branch and CI database steps fail.

Check: the environment's settings list the two hosts under network secrets, and one small request to each answers instead of 401/403.

## claude.ai connectors

| Connector | Used for | Skipped without it |
|---|---|---|
| Microsoft 365 (mail read and drafts; Petter sends from the drafts, DEC-20261221-A, so no session sends) | Production-alert mail fallback, the inbox sweep, drafts | Both are skipped in one line; no mail is sent either way. Sending rules are in [accounts-and-email.md](accounts-and-email.md) and are unchanged. |
| Railway | Deploy status and logs | Production deploy checks use `/health` only |
| Notion | The Notion-backed workflows that are still authoritative before cutover | Those steps are logged `[BACKFILL]` |
| GitHub link | Pushes, PRs, CI | Nothing works; the account must be linked and the Claude GitHub App installed on `strale-io/strale` |

Check: the connector list in the account's settings shows each as connected.

## Scheduled tasks to recreate

A scheduled task lives on one account. [config/claude-routines.yaml](../../config/claude-routines.yaml) holds each Strale task with its full prompt and cron. On a new account:
1. `list_triggers` and compare names with the file.
2. Recreate any missing one with `create_trigger` from the entry (name, cron, prompt). Only the Strale master session creates them, bound to itself: both start with the lease check, and a task that starts a fresh session gets neither this repository nor the mail connector.
3. The old account's copy cannot be reached from here; each task's own lease check makes a stale copy stand down.

The recurring-work due-list ([RECURRING.yaml](../company/RECURRING.yaml)) is the account-independent backstop: any session that sees a row overdue at session start runs it.

The Codex dispatcher and the master takeover are wow-core's procedure (takeover step 3 and the lease model in [COMMS_CORE.md](../COMMS_CORE.md) section 2, and the newest `handoff/_general/from-code/*-master-takeover-*.md`). Follow that; it is not restated here.

## PC-only, so not about the account

These need Petter's PC or an operator and do not move with a Claude account:
- The PC-only Bitwarden project and `BWS_WRITE_TOKEN` (storing a key that arrived by email).
- The operator database URL: the CEO dashboard, the commercial pack and `npm run vendor:status` read production tables, so a cloud session skips and lists them (see DAILY-RUN.md).
- Sending mail: no session sends; Petter sends from the drafts (DEC-20261221-A).
