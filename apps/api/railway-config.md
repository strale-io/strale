# Railway Service Configuration Reference

Last updated: 2026-03-26

This file documents the expected Railway configuration for each service.
It is documentation, not automation — but it makes infrastructure config
visible in version control so changes can be reviewed in git history.

---

## strale (api.strale.io)

### Required env vars

See `src/lib/dependency-manifest.ts` for the authoritative provider list.
All provider env vars are validated at startup via `src/lib/schema-validator.ts`.

Key vars:
- `DATABASE_URL` — PostgreSQL connection string (set by Railway postgres plugin)
- `ANTHROPIC_API_KEY` — Claude API for AI-assisted capabilities
- `BROWSERLESS_URL` — Internal URL to Chromium service (`http://chromium.railway.internal:8080`)
- `BROWSERLESS_API_KEY` — Auth token (must match `TOKEN` on chromium service)
- `DILISENSE_API_KEY` — AML screening (sanctions, PEP, adverse media)
- `COMPANIES_HOUSE_API_KEY` — UK company data
- `SERPER_API_KEY` — Google search API
- `ADMIN_SECRET` — Admin endpoint auth
- `AUDIT_HMAC_SECRET` — Transaction integrity hashing

### Optional / Rotation env vars

- `AUDIT_HMAC_SECRET_PREVIOUS` — Set during `AUDIT_HMAC_SECRET` rotation
  to keep pre-rotation audit URLs verifiable. Must be ≥32 chars. Unset
  after the grace window (typically 60 days). Runbook:
  `docs/operations/hmac-rotation.md`.

### Retired env vars (safe to remove from Railway)

- `VOYAGE_API_KEY` — Search uses in-memory keyword retrieval and Anthropic ranking.
- `OPENSANCTIONS_API_KEY` — Replaced by `DILISENSE_API_KEY` on 2026-03-25.
  Zero codebase references remain. Remove from Railway Variables.

### Build configuration

Since 1 January 2027 Railway does not read a `railway.json` from this repository, and the file is gone. The values below are set in the service's own settings on Railway (checked on two deploys that day). A change there leaves no trace in Git, so change this list in the same piece of work.

- Image: the root `Dockerfile` (multi-stage, Node 22, starts as root so the OCR step can drop its children to the `strale-ocr` user). There is no `apps/api/Dockerfile`. The builder is Dockerfile, path `Dockerfile`; the deploy build log must show a Dockerfile build, not Railpack.
- Start command: `node apps/api/dist/index.js` (the Dockerfile `CMD`)
- Health check: `GET /health/ready` (database reachable, writes nothing), 300 s window. 1 replica (see the note below). `/health/deep` (writes a probe row, 6 calls per minute per IP) is for operators and the CI boot probe only.

Before raising the replica count: some tools keep their pace towards a source in memory, for each running server, so two servers ask twice as often.

- Wikimedia (`capabilities/lib/wikimedia.ts`: free-image-search and the other Wikimedia tools): one request at a time, at most 170 a minute. Their rule is 200 a minute and no overlapping requests, so a second server breaks it.
- mastodon.social (`capabilities/public-posts-search.ts`): 20 a minute, where 60 are allowed. Three servers still fit.
- Both stop when the source asks us to wait, but only the server that was asked stops.

`takeUpstreamSlot` in `lib/db-rate-limit.ts` counts for all servers together, which would do for Mastodon's pace. It keeps neither a line of one nor a wait the source asked for, so Wikimedia needs more than that. During a deploy the old and the new server overlap for a short time.

---

## chromium (Browserless v1, pinned)

### Pinned image

`browserless/chrome:1.61.1-chrome-stable` (Docker Hub). Pinned per Phase 3
of the 2026-05-04 chromium bug fix (commit `4b13d32` Phase 2 instrumentation;
this section's update is Phase 3 (Harden)).

### Why v1 (and not v2)

Note 2026-12-21: the earlier "revisit by 2026-08-06" has passed with no outcome recorded. Moving to v2's paid tier is a spend decision, so it is left unchanged and stays with the founder.

Browserless v2 OSS tier filters per-request launch flags through an
undocumented allowlist at the launch handler. Of the 4 flags Strale's
helper passes via `?launch=<base64 JSON>` (`--no-sandbox`,
`--disable-dev-shm-usage`, `--disable-gpu`, `--disable-setuid-sandbox`),
only `--no-sandbox` survived in production — the chromium service's own
debug log under v2 showed Chrome launched with just `--remote-debugging-port`,
`--no-sandbox`, `--disable-features=LocalNetworkAccessChecks`, and
`--user-data-dir`. `--disable-dev-shm-usage` is load-bearing on Railway's
small `/dev/shm`; without it Chrome's shared-memory setup fails and the
process aborts with SIGABRT, taking down every scraping capability.

v1 has no allowlist filter, but it DOES dedupe the per-request `?launch=args`
payload against its internal default-arg list and the `LAUNCH_ARGS` env. In
practice on the running v1 image, of the 4 flags Strale's helper encodes
(`--no-sandbox`, `--disable-dev-shm-usage`, `--disable-gpu`,
`--disable-setuid-sandbox`), only the first two reach Chrome's command line —
verified via the chromium service's own `browserless:chrome-helper Launching
Chrome with args` debug log on 2026-05-06. The other two are functionally
redundant: `--no-sandbox` subsumes `--disable-setuid-sandbox` (sandbox is
fully off), and `--disable-gpu` is a no-op in GPU-less Railway containers.
The helper still encodes all four — the contract is helper-side, not
service-side. If the running v1 minor changes deduping behaviour and the 2
load-bearing flags (`--no-sandbox` and `--disable-dev-shm-usage`) stop
reaching Chrome, the chromium-side debug log is the operational signal.

v1 also honors `LAUNCH_ARGS` as an env-var fallback — belt-and-braces.

Phase 2 journal (root cause, Browserless v2 OSS-tier filtering):
https://www.notion.so/35867c87082c81cc87f4fc82e1f5ebba.

Phase 3 halt journal (v1 deduping behaviour, decision to accept):
https://www.notion.so/35867c87082c81a4a987e99d1ee564e8.

### When to revisit

Revisit this pin by 2026-08-06 (reminder to-do in the Notion To-do DB).
v1 receives no upstream security updates from the vendor — the pin has
finite useful lifetime, plausibly months. The revisit outcome should
pick one of three explicit paths, not implicitly extend the pin:

1. **Migrate scraping caps off Browserless** per DEC-20260421-C
   (the Notion record `--notion-34967c87082c81bd8c6bf8e92e901711`, superseded
   on 2026-10-24 by DEC-20261023-A; the bare id collides with an unrelated
   decision)
   (preferred if scraping volume is shrinking organically by then).
2. **Upgrade to Browserless v2 paid tier** (if scraping is still
   load-bearing and v2's flag allowlist is documented to include the
   load-bearing flags by then).
3. **Accept and explicitly extend the pin** — only valid with a fresh
   security review of v1's last-known-vulnerability surface and a new
   reminder date.

The doc itself does not commit Strale to any vendor path; the choice
belongs to whoever runs the August revisit.

### Required env vars

| Variable | Value | Purpose |
|---|---|---|
| `LAUNCH_ARGS` | `--no-sandbox --disable-dev-shm-usage --disable-gpu --disable-setuid-sandbox` | v1 fallback path; primary path is the per-request `--flag=value` parameters from `apps/api/src/lib/browserless-launch.ts`. Keep this set so Chrome boots cleanly even on a request typed by hand. |
| `TOKEN` | `<same as BROWSERLESS_API_KEY in strale>` | Auth token — must match |
| `CONCURRENT` | `10` | Max concurrent browser sessions |
| `TIMEOUT` | `30000` | Default timeout per session in ms |
| `PORT` | `8080` | Chromium HTTP listen port. Must match the port in `BROWSERLESS_URL=http://chromium.railway.internal:8080` on the strale service. v1 default is 3000; we override so the Railway-internal URL stays stable. |

### Start command

Custom start command (service settings, Deploy):

```
/bin/sh -c "ulimit -c 0 && exec ./start.sh"
```

- **Why.** `page-speed-test` ends its browser with a crash command. Where core
  files are switched on, every crash writes one into the service's working
  folder, `/usr/src/app` (48 MB on disk in a local run), and nothing removes
  them. This switches core files off for the service and every Chrome it starts.
- **Same start as before.** The image has no entrypoint, and its command is
  `./start.sh`, run in `/usr/src/app` as `blessuser`. Railway runs a custom
  command without a shell, so the line brings its own. `exec` puts the script in
  the shell's place, so it is still process 1 and still gets the stop signal.
- **Check.** In the service's shell, `grep core /proc/1/limits` shows 0 twice.
  Then load one page through the service.
- **Way back.** Clear the custom start command and redeploy. The image's own
  command applies again.
- Checked 2027-01-01 with the files of the 1.61.1 image, outside Railway. Read
  the new image's entrypoint and command before changing the image.

### Critical notes

- The launch flags reach Chrome via two independent paths under v1: the
  per-request `--flag=value` query parameters (helper-driven, what Strale's
  code uses) and the `LAUNCH_ARGS` env var (fallback). v1 does not read the
  `?launch=` JSON the helper also sends; that is for v2. Checked 2027-01-01
  against the 1.61.1 image with its own `browserless:chrome-helper` log.
- Every address from the helper also carries `headless=new` and the
  page-loading rules (`PAGE_LOADING_RULES` in `browserless-launch.ts`), which
  need Chrome's full headless mode. Before changing the image, check that the
  new one still reads all of them: run a page through each route and look at
  the flags in the same log.
- The strale service connects via `BROWSERLESS_URL=http://chromium.railway.internal:8080`.
- Health probe: `POST /content` with `data:text/html,<html><body>ok</body></html>`
  (not `/health` — the `/health` endpoint only checks the wrapper, not Chromium itself).
- Docker image: `browserless/chrome` on Docker Hub (NOT `ghcr.io/browserless/chromium`,
  which is v2-only).

### Local development

For local dev, run the same chromium image under Docker Compose so you
do not consume browserless.io free-tier quota. The compose file is
`apps/api/docker-compose.dev.yml`; it pins the same v1 tag as production
(`browserless/chrome:1.61.1-chrome-stable`), maps host port `8080` to
the container's internal port `3000`, and uses `TOKEN=strale-browser-2026`.

```
docker compose -f apps/api/docker-compose.dev.yml up -d    # start
docker compose -f apps/api/docker-compose.dev.yml down     # stop
```

In `.env`:

```
BROWSERLESS_URL=http://localhost:8080
BROWSERLESS_API_KEY=strale-browser-2026
```

The browserless.io public hosted endpoint
(`https://production-sfo.browserless.io/chromium`) remains a documented
fallback only — its free tier is easily exhausted and on 2026-05-05 a
stale `BROWSERLESS_URL` default propagated to Railway production env
vars and degraded 32 scraping capabilities. Do not use the public
endpoint as a default in either dev or prod.

---

## strale-digest-cron (daily digest email)

Runs the daily digest job once per day and exits. Uses the same Docker image
as the `strale` service — only the start command and schedule differ.

### Service setup (one-time, in Railway UI)

1. In the same Railway project as `strale`, click **+ New → GitHub Repo** and
   select the same `strale` repo. This creates a second service from the same
   image build.
2. In the new service → **Settings**:
   - **Service name**: `strale-digest-cron`
   - **Build**: Dockerfile (same root `Dockerfile`, no changes needed — both
     `apps/api/dist/index.js` and `apps/api/dist/jobs/daily-digest.js` are
     produced by `npm run build --workspace=apps/api`).
   - **Custom start command**: `node apps/api/dist/jobs/daily-digest.js`
   - **Cron Schedule**: `30 5 * * *` (UTC, = 07:30 CEST summer / 06:30 CET
     winter — GitHub-style cron, Railway UI field under Settings → Deploy)
   - **Restart policy**: `Never` (it's a one-shot; exiting is success)
3. **Variables** tab → link to the shared project variables so it inherits:
   - `DATABASE_URL`
   - `RESEND_API_KEY`
   - `ANTHROPIC_API_KEY` (used by `analyzeDigest`)
   - `NOTION_TOKEN` (for ship-log / Notion activity)
   - `GITHUB_TOKEN` (for shiplog commit fetching, if configured)
   Any missing variable causes that section to fall back to its default;
   the email still sends.

### Notes

- No `ADMIN_SECRET` is needed — this service runs the digest directly, it
  does not call `POST /v1/admin/digest`.
- DST drift: the email arrives at 07:30 CEST in summer and 06:30 CET in
  winter. Railway cron is UTC-only; a ±1h shift twice a year is acceptable
  for an informational email.
- To trigger manually, either redeploy the service or click **Deploy** in
  the Railway UI — it will run the job once and exit.
- Logs: each run's stdout/stderr appears in the Railway logs tab for this
  service.
- Excludes from "External API calls" metric: `@strale.io`, `@strale.dev`,
  `@strale.internal`, `@example.com`, `petterlindstrom@hotmail.com`, the
  `system@strale.internal` user, and all `transparency_marker = 'algorithmic'`
  transactions (pure-computation capabilities).

---

## strale-mail-check (daily mail check)

Reads the mailbox once a day, saves reply drafts and mails a summary. What it does, the founder's
steps and the error codes: `docs/operations/daily-mail-check.md`. The service exists since 1 January 2027
and is switched off (`MAIL_CHECK_ENABLED=false`).

### Service setup (one-time)

1. Same project, **+ New → GitHub Repo** → the `strale` repo. Name it `strale-mail-check`.
2. Settings:
   - **Build**: Dockerfile (the root `Dockerfile`)
   - **Custom start command**: `node apps/api/dist/jobs/daily-mail-check.js`
   - **Cron Schedule**: `10 5,6,7 * * *` (UTC). The code goes ahead only from 07:00 Stockholm time and
     until it has finished once that day, so it runs at 07:10 in summer and winter, and the other
     starts are second tries.
   - **Restart policy**: `Never`. **Healthcheck path**: empty. **Public networking**: none.
   - **Watch paths**: `/apps/api/src/lib/mail-check/**`, `/apps/api/src/jobs/daily-mail-check.ts`,
     `/apps/api/src/lib/models.ts`. Without them every merge rebuilds it, and a build that lands
     while a run waits for the sign-in can stop that run.
3. Variables, on this service only and never as shared ones:
   - `MAIL_CHECK_ENABLED` = `true` (last, when the rest is in place)
   - `MAIL_CHECK_TENANT_ID`, `MAIL_CHECK_CLIENT_ID` (from the founder, not secret)
   - `MAIL_CHECK_MAILBOX`: the mailbox address
   - `MAIL_CHECK_KEY`: random, at least 32 characters, made for this and not written down elsewhere
   - `DATABASE_URL`, `RESEND_API_KEY`, `ANTHROPIC_API_KEY` as references to the `strale` service's
   - `NODE_ENV` = `production`; `BUS_GITHUB_TOKEN` and `BUS_REPO` as references, or its alerts go by email
4. When the founder is ready to sign in, run it once from the Cron Runs tab (after 07:00 Stockholm time).
   The sign-in mail comes within a minute, and the run waits up to ten hours for it.

### Notes

- Railway skips a start while the previous run is still going, and does not stop a long run itself.
- Expected cost: under $0.10 a month.

---

## postgres (PostgreSQL)

### Notes

- Managed by Railway — no manual configuration needed
- Connection string available as `DATABASE_URL` in strale service
- Internal URL (for Railway services): `postgresql://...@postgres.railway.internal:5432/railway`
- Public URL (for local dev): `postgresql://...@metro.proxy.rlwy.net:51617/railway`
- Migrations: `cd apps/api && npx drizzle-kit migrate` (must be run manually after deploy)
- Schema validation: `src/lib/schema-validator.ts` checks required columns on startup
