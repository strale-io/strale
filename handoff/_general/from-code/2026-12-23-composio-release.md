Intent: get composio-strale 0.2.0 ready to release to PyPI, working with the current Composio. The founder approved the release on 23 December 2026: "Release the Composio package - yes". The same day the coordinating session decided not to release the first version of this change (0.1.7, composio 0.11 to 0.13 only) and to support the current Composio instead. Nothing is published by this change.

## Read this before releasing

- **The version on PyPI (0.1.6) does not work with Composio.** On the current Composio (0.37.0) and on 0.13.1 the tools cannot be registered; on 0.8.0 they register but every call fails. The double charge was therefore real in the code, but could only be reached by calling the package's functions without Composio.
- **0.2.0 works with composio 0.20 to 0.37**, every stable release in between included. A plain install gets the newest Composio and does not downgrade it.
- The public functions changed, hence 0.2.0: `register_strale_tools(composio)` is replaced by `strale_tools(composio)`, whose result is passed to `composio.create(..., experimental={"local_tools": ...})`.
- **Not proven: Composio's own server.** That needs a Composio account and key, which this work did not use. See the last section.

## Why this way

- Composio 0.14 (18 June 2026) removed `composio.tools.custom_tool`. Its documented replacement is local tools: `composio.experimental.tool` builds them and a session carries them (https://docs.composio.dev/docs/extending-sessions/local-tools-and-toolkits, and the SDK source). Only that public API is used. Composio labels it experimental.
- 0.20 is the lowest version because before it a model's tool call could not be handed to the session, so the agent example in the README would not work.
- Before 0.32 the option is called `custom_tools`, and Composio ignores `local_tools` without saying so. The README says this, and `strale_tools` now warns.
- There is no upper limit below 1.0. Composio releases about every week, and a limit at 0.37 would soon make pip downgrade it. If Composio removes the feature, `strale_tools` stops with a message that points to the MCP server. CI installs the newest Composio on every change to `packages/`, so a break shows there.

## What changed

- A timeout, a lost connection, an unreadable answer, a gateway error or an unexplained server error returns the idempotency key and says the call may have run and been charged. Calling again with that key does not charge twice.
- A slow tool (average over 10 seconds, for example document-ocr) is charged up front and answers "executing". The agent now gets the idempotency key and is told to call again with it; the answer to a call that is still running keeps the key too. Before, asking again was a second paid call.
- A retry that meets another error (rate limit, empty wallet) keeps its key and the reminder that the earlier call may have been charged. A key sent with other inputs asks for the original inputs instead of a new key.
- A new call that Strale says is already running returns its key too. Something between the package and Strale can send a call twice.
- After the request was sent, any failure returns the key, a redirect to a bad address included. A `base_url` that cannot be used is found before anything is sent.
- Inputs that JSON cannot carry (NaN, broken text) are refused before sending. An answer nested too deep to read counts as unreadable and returns the key.
- A call that never left the machine says nothing was charged.
- A key with a trailing line break is now handled. A key with other characters that cannot be sent is refused when the toolkit is created, and no result quotes the key.
- The licence file ships in the wheel and the source archive.
- Reusing the key of a call that already failed says it was not charged and to leave the key out.
- Every test runs through a real Composio client and session; only the two servers are stood in for.
- The release workflow runs the tests and the smoke test on the newest Composio, then again on the oldest version `pyproject.toml` claims.
- `check-framework-packages` now requires a real `from composio import`; before, a matching line of text was enough.
- The test for the WHOIS time limit in domain-age-check (it had none).

## Release, in the browser

After the pull request is merged to `main`:

1. Open https://github.com/strale-io/strale/settings/environments and click `pypi-release`. Check that **Required reviewers** is ticked and names you. If it is not, tick it, add yourself, leave **Prevent self-review** unticked and save. Without a reviewer, step 5 publishes with no approval.
2. Open https://github.com/strale-io/strale/actions/workflows/release-pypi.yml and click **Run workflow**.
3. Dry run: branch `main`, package `packages/composio-strale`, **dry_run** ticked. Click the green **Run workflow**.
4. Open the new run. Wait until `build` is green; `publish` and `post-publish-smoke` are skipped. The summary says `composio-strale==0.2.0` and "Not published (dry run)". If anything is red, stop.
5. Real release: **Run workflow** again, same branch and package, **dry_run** unticked.
6. Open that run. When it shows it is waiting, click **Review deployments**, tick `pypi-release`, click **Approve and deploy**. This cannot be undone: a version number on PyPI is used up for good.
7. Wait until `publish` and `post-publish-smoke` are green, and check https://pypi.org/project/composio-strale/ shows 0.2.0. If one of them goes red, do not run anything again yet. First look at https://pypi.org/project/composio-strale/#history:
   - **0.2.0 is listed:** it is published, whatever the run says. Do not start the release again; it cannot replace a published version. Give a session the link to the run and ask it to do "Check after publishing" below. If the package turns out to be broken, yank 0.2.0 (as in step 8) and a session prepares 0.2.1.
   - **0.2.0 is not listed:** wait five minutes and reload. Still not there: nothing was published. Give a session the link to the run and ask what failed before you start it again.
8. Recommended afterwards: on https://pypi.org/manage/project/composio-strale/releases/ yank 0.1.4, 0.1.5 and 0.1.6 (Options, then Yank; it can be undone). Otherwise pip can still fall back to one of them for someone who asks for an older Composio in the same install.
9. Merge the docs page pull request https://github.com/strale-io/strale/pull/1296 (a draft: mark it ready first). Not before: the page shows `strale_tools`, which 0.1.6 does not have. Until then the page shows the old code, which 0.2.0 does not have, so do this the same day.

## Check after publishing (a session does this)

No key and no paid call:

```bash
D=$(mktemp -d) && cd "$D" && python3.12 -m venv v
v/bin/pip install --no-cache-dir "composio-strale==0.2.0"
v/bin/python <repo>/apps/api/scripts/pypi-release.py smoke --dir packages/composio-strale --version 0.2.0
v/bin/python - <<'PY'
from composio import Composio
from composio_strale import strale_tools
from composio_strale.toolkit import StraleSearchInput
search = strale_tools(Composio(api_key="fixture", allow_tracking=False), api_key="")[0]
found = search.execute(StraleSearchInput(query="sanctions screening"), None)
print(search.slug, [c["slug"] for c in found["capabilities"]])
PY
```

Expected: `on composio 0.37.0` or newer; `smoke ok: … composio-strale/0.2.0`; `STRALE_SEARCH` and a list containing `sanctions-check`. This was already seen with the unpublished wheel on 0.37.0 and 0.20.0. Record the observed values with `npm run receipt -- --kind check --topic composio-strale-0-2-0-production-smoke --from <file>`, then update `pkg-composio-strale` in `docs/operations/distribution-registry.yaml`.

## Release setup: what is proven

- Proven: 0.1.6 was published by this workflow, run 43189918739, started by hand from `main` at commit b00364f6. PyPI's own attestation names the repository, `release-pypi.yml` and the environment `pypi-release`, so the trusted publisher for composio-strale is set up and works.
- Not proven: that `pypi-release` has a required reviewer. The 0.1.5 release waited about 29 minutes between build and publish, which fits an approval; the 0.1.6 release started publishing 3 seconds after the build. The environment settings were not read. Hence step 1.

## Evidence

- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-odd-answers-versions.json`: the tests against the final 0.2.0 wheel (sha256 b51332a3…) on every stable Composio from 0.20.0 to 0.37.0.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-odd-answers-fail-before.json`: the payment tests against the code of d1385e8e; 9 of 63 fail. It also lists each check with how many tests fail when it is taken out.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-slow-calls-versions.json`: the round before, sha256 32011f03…. **That wheel is not the one to release**: after some odd answers it raises or says that nothing was charged, instead of returning the key.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-slow-calls-fail-before.json`: `test_execute.py` against the code before the slow-tool fix; 12 of its 49 tests fail. It also lists each new check with the tests that fail when it is taken out.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-review-fixes-versions.json`: the round before, sha256 92481f99…. **That wheel is not the one to release**: it does not return the key of a slow call.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-review-fixes-fail-before.json`: the same tests against the code as it was before the review fixes; they fail.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-versions.json`: the first 0.2.0 round, before the review fixes. Its wheel is not the one to release.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-2-0-old-charging.json`: the same tests with 0.1.6's way of sending the paid call put back; they fail, including "the retry was charged a second time".
- `archive/receipts/2026-12-23-test-run-composio-strale-0-1-7-fail-before.json` and `…-0-1-7-pass-after.json`: the earlier 0.1.7 round. 0.1.7 was never released.
- `archive/receipts/2026-12-23-test-run-domain-age-whois-time-budget.json`

## What is not proven without a Composio key

- That Composio's server accepts a session with these tools and names them as the stand-in does. The stand-in follows the SDK source.
- That a model picks and calls the tools in a live session.
- A real paid call through Composio.

Someone with a Composio key can check the first with the README's quick start and a search; that is free on the Strale side.

## Left undone from the review of PR 1270

- N4 (comment in domain-age-check.ts) and N6 (screenshot refusal text): the review's wording is not in the repository or on the pull request, so there was no clear one-line change to make.
