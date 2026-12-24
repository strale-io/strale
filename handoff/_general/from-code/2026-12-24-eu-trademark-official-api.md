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
| `NOT SENT` | Nothing went to EUIPO: a secret is not set in `euipo-sandbox`, its name is misspelt, or the client ID holds a space or a line break. The line names which secret. Paste it again and run again. |
| `LOGIN REFUSED` | EUIPO does not accept the client ID or the secret. Copy them again, or reset the secret. |
| `LOGIN SERVER ERROR` | EUIPO's login server failed (HTTP 500 was seen in earlier tries). Try again the next day; then it is a question for EUIPO. |
| `LOGIN NOT COMPLETED` | EUIPO sent neither a login nor a refusal. With HTTP 302, its FAQ says that the cause is usually the reputation of the caller's internet address, here GitHub's machine; it says nothing about your keys. Change nothing. Run it once more (GitHub usually gives another machine), then tell Claude the line. |
| `LOGIN GOT NO ANSWER` | The login server was not reached or was too slow. Change nothing. Run it once more, then tell Claude the line. |
| `LOGIN ANSWERED WITHOUT A USABLE TOKEN` | The login server answered with something else than its documentation says. Change nothing; tell Claude. The code may need a change. |
| `KEYS REFUSED AT THE SEARCH` | The login worked, but the search did not take the client ID or the token. Change nothing; tell Claude. |
| `SUBSCRIPTION REFUSED` | The login worked, but the application is not subscribed to Trademark search 1.1.0, or EUIPO has not approved it yet. Look at the subscription's status under **Apps**, then tell Claude. |
| `SEARCH REFUSED`, `SEARCH SERVER ERROR` | EUIPO did not run that search. Change nothing; tell Claude, who reads the error code. |
| `SEARCH GOT NO ANSWER` | The login worked, and that search was not reached or was too slow. Change nothing. Run it once more, then tell Claude the line. |
| `SEARCH ANSWERED, NOT USABLE` | EUIPO's answer differs from its documentation. Change nothing; tell Claude. The code needs a change. |
| `FAIL` | A search was answered, but not as expected. Change nothing; tell Claude. The sandbox has its own data, so a published example that is not there is possible. |
| `NOT PROVEN` | No answer named two different owners, so it does not show whether the search by owner works. The run is green all the same. Tell Claude. |

For Claude, the two `INFO` lines have no right answer. They decide this:

| The line ends with | with and without an accent | straight and curly apostrophe |
|---|---|---|
| `the same count` | EUIPO treats é and e alike: take the sentence "The search may treat accented and plain letters…" out of `blindSpots()`, and its line out of the manifest's limitation. | Nothing to change. |
| `different counts` | EUIPO tells them apart: make the sentence and the limitation say so as a fact. | If the second search counts any, some records hold a curly apostrophe, which the tool does not search for: add that to the limitation. |
| `0 for both, so nothing learned`, `not compared` | Leave the sentence as it is. | Leave it as it is. |

The log is public. It shows counts, how many records fill a field, error codes and HTTP statuses: no name from a record, no id, key, token or reply text.

## What was built
- `apps/api/src/capabilities/lib/euipo-client.ts`: login and request. The token is kept for at most 1 hour 48 minutes, shared between calls, and renewed once on a 401. One call ends after 25 seconds, login included. Missing keys, a refused login and a refused subscription are Strale's own failure: unbilled, not counted against the tool. No key, token or reply text reaches an error or a log.
- `apps/api/src/capabilities/lib/eu-trademark.ts`: search by name or number, narrowed by owner, class and status. "none" only when EUIPO counts 0; an answer that does not fit the documented shape or the search is a register failure. Before the search, characters nobody can see are taken out, and curly quotes, long dashes and characters such as Ⅻ and ² are written as a keyboard types them; the answer shows the name as it was searched. A word that mixes Latin with Cyrillic or Greek letters is refused, unbilled. Every "none" for a name says that accents may count.
- `.github/workflows/euipo-sandbox-trial.yml` and `.github/scripts/euipo-sandbox-trial.mjs`: the trial. It uses the tool's own library, with no Strale server, database, charge or Railway key.
- The tool refuses, unbilled, while EUIPO_ENVIRONMENT is not `production`: the sandbox holds sample records.
- Provider `euipo` in `dependency-manifest.ts` is `held`, so nothing probes EUIPO.
- Terms recorded as `unverified`; vendor row `held`.

## Not proven until a first real login
No request was sent to EUIPO's login or API. The trial answers: the login itself; whether a wildcard works inside quotes (every name with a space is sent so); whether upper and lower case count the same, and accents and apostrophes; whether `size` in the answer repeats the asked size and an empty answer gives `totalPages` (the code requires both); the order; whether owner names are given. It does not answer how long a token lives, when EUIPO hides parts of a record, or anything about the production addresses.

If wildcards do not work inside quotes, `rsql()` must send a name of several words another way before the tool is sold; the trial's line "White wine as two words, without quotes" shows whether that way works.

## Before relisting
The list is in DQ-42. In code: remove the DEACTIVATED entry and `held` on the provider, set the vendor row and `data_access` to what EUIPO answers, and add a startup block for the sale flags and for the manifest's other changed fields (cost class, quota, rate limit, transparency tag). The texts need no block: at the next start of the server, `manifest-text-sync.ts` writes the name, description, category, data source, schemas, field reliability and limitations to the database (at most 400 tools per start; this category is not report-only). It does not touch the sale flags, so the tool stays off. Then delete the workflow, its script and `eu-trademark-sandbox-trial.test.ts`.

After Petter has set the two secrets, change `set_in` for `EUIPO_CLIENT_ID` and `EUIPO_CLIENT_SECRET` in `config/env-manifest.yaml` from `none` to `workflow`.
