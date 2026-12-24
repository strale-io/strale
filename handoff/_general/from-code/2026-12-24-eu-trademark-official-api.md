Intent: rebuild eu-trademark-search on EUIPO's official Trademark search API, off sale, and make it possible to try it in EUIPO's sandbox (DQ-42).

# EU trade mark search on EUIPO's official API

Nothing goes live. The tool stays on the DEACTIVATED list and there is no startup block. Merging puts the code in production while the tool stays off; the merge needs Petter's yes (DQ-42).

## Petter: set up the trial, once

Do this before the first run. If the environment does not exist, GitHub makes one without the approval step.

1. On GitHub, open `strale-io/strale` → **Settings** → **Environments** → **New environment**. (On a phone, use the browser, not the app: `github.com/strale-io/strale/settings/environments`.)
2. Name: `euipo-sandbox`. Click **Configure environment**.
3. Tick **Required reviewers**, add yourself, and leave **Prevent self-review** unticked, or you cannot approve your own run. Click **Save protection rules**.
4. Under **Deployment branches and tags**, choose **Selected branches and tags**, click **Add deployment branch or tag rule**, type `main` and add it.
5. In a second tab, sign in at `dev-sandbox.euipo.europa.eu` and open **Apps** → the Strale application → **Subscriptions**. The client ID (EUIPO also calls it API Key) can be copied there. The secret is shown only when the application is created. If you did not save it, reset it on the same page and copy the new one.
6. Back in GitHub, under **Environment secrets**, click **Add environment secret** twice:
   - Name `EUIPO_CLIENT_ID`, value: the client ID.
   - Name `EUIPO_CLIENT_SECRET`, value: the secret.

Paste them only there: not in a chat, not in Railway, not under the repository's own secrets.

## Petter: each run (after the merge)

1. Open **Actions** → **EUIPO sandbox trial** → **Run workflow**. Keep the branch **main** and click the green button.
2. Open the new run, click **Review deployments**, tick **euipo-sandbox**, and click **Approve and deploy**.
3. After a few minutes the result stands on the run's page. Success is a green run whose last line is **DONE: every check passed.** Tell Claude the last line either way.

| The line says | What it means |
|---|---|
| `NOT SENT` | A secret is not set in `euipo-sandbox`, or its name is misspelt. |
| `LOGIN REFUSED` | EUIPO does not accept the client ID or the secret. Copy them again, or reset the secret. |
| `LOGIN SERVER ERROR` | EUIPO's login server failed (HTTP 500 was seen in earlier tries). Try again the next day; then it is a question for EUIPO. |
| `KEYS REFUSED AT THE SEARCH` | The login worked, but the search did not take the client ID or the token. |
| `SUBSCRIPTION REFUSED` | The login worked, but the application is not subscribed to Trademark search 1.1.0, or EUIPO has not approved it yet. |
| `SEARCH REFUSED`, `SEARCH SERVER ERROR` | EUIPO did not run that search. A session reads the error code. |
| `SEARCH ANSWERED, NOT USABLE` | EUIPO's answer differs from its documentation. The code needs a change. |
| `FAIL` | A search was answered, but not as expected. A session looks at it. The sandbox has its own data, so a published example that is not there is possible. |
| `NOT PROVEN` | No record named an owner, so the search by owner could not be tried. |

The log is public. It shows counts, how many records fill a field, error codes and HTTP statuses: no name from a record, no id, key, token or reply text.

## What was built
- `apps/api/src/capabilities/lib/euipo-client.ts`: login and request. The token is kept for at most 1 hour 48 minutes, shared between calls, and renewed once on a 401. One call ends after 25 seconds, login included. Missing keys, a refused login and a refused subscription are Strale's own failure: unbilled, not counted against the tool. No key, token or reply text reaches an error or a log.
- `apps/api/src/capabilities/lib/eu-trademark.ts`: search by name or number, narrowed by owner, class and status. "none" only when EUIPO counts 0; an answer that does not fit the documented shape or the search is a register failure. Characters nobody can see are taken out before the search, and the answer shows the name as it was searched.
- `.github/workflows/euipo-sandbox-trial.yml` and `.github/scripts/euipo-sandbox-trial.mjs`: the trial. It uses the tool's own library, with no Strale server, database, charge or Railway key.
- The tool refuses, unbilled, while EUIPO_ENVIRONMENT is not `production`: the sandbox holds sample records.
- Provider `euipo` in `dependency-manifest.ts` is `held`, so nothing probes EUIPO.
- Terms recorded as `unverified`; vendor row `held`.

## Not proven until a first real login
No request was sent to EUIPO's login or API. The trial answers: the login itself; whether a wildcard works inside quotes (every name with a space is sent so); whether upper and lower case count the same, and accents and apostrophes; whether `size` in the answer repeats the asked size and an empty answer gives `totalPages` (the code requires both); the order; whether owner names are given. It does not answer how long a token lives, when EUIPO hides parts of a record, or anything about the production addresses.

If wildcards do not work inside quotes, `rsql()` must send a name of several words another way before the tool is sold; the trial's line "White wine as two words, without quotes" shows whether that way works.

## Before relisting
The list is in DQ-42. In code: remove the DEACTIVATED entry and `held` on the provider, set the vendor row and `data_access` to what EUIPO answers, and add a startup block that brings the manifest's changed fields (schemas, cost class, transparency tag, limitations) and the flags into the database. A manifest change alone does not reach it. Then delete the workflow, its script and `eu-trademark-sandbox-trial.test.ts`.

After Petter has set the two secrets, change `set_in` for `EUIPO_CLIENT_ID` and `EUIPO_CLIENT_SECRET` in `config/env-manifest.yaml` from `none` to `workflow`.
