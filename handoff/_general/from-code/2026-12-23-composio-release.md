Intent: get composio-strale 0.1.7 ready to release to PyPI. The founder approved the release on 23 December 2026: "Release the Composio package - yes". Nothing is published by this change.

## Read this before releasing

- **The version on PyPI (0.1.6) does not work with Composio.** On the current Composio (0.37.0) and on 0.13.1 the tools cannot be registered; on 0.8.0 they register but every call fails. The double charge was therefore real in the code, but could only be reached by calling the package's functions without Composio.
- **0.1.7 works, but only with Composio 0.11 to 0.13.** Composio removed the feature the package uses in 0.14 (18 June 2026). Installing 0.1.7 next to a newer Composio makes pip replace that with 0.13.1. The README and the docs page say which versions work.
- Supporting the current Composio means rewriting how the tools are registered (its newer session-based custom tools). That is not done here: the package is frozen to fixes since 29 October 2026.
- The founder's yes was given before this was known. The choice is: release 0.1.7 as it is (recommended, it replaces a version that does not work), port it first, or retire the package.

## What changed

- A timeout, a lost connection, an unreadable answer or an unexplained server error now returns the idempotency key and says the call may have run and been charged. Calling again with that key does not charge twice.
- Reusing the key of a call that already failed says it was not charged and to leave the key out.
- The release smoke test now registers and runs on the real Composio client. The old one used a stand-in, which is why 0.1.6 passed.
- The test for the WHOIS time limit in domain-age-check (it had none).

## Release, in the browser

After the pull request is merged to `main`:

1. Open https://github.com/strale-io/strale/settings/environments and click `pypi-release`. Check that **Required reviewers** is ticked and names you. If it is not, tick it, add yourself, leave **Prevent self-review** unticked and save. Without a reviewer, step 5 publishes with no approval.
2. Open https://github.com/strale-io/strale/actions/workflows/release-pypi.yml and click **Run workflow**.
3. Dry run: branch `main`, package `packages/composio-strale`, **dry_run** ticked. Click the green **Run workflow**.
4. Open the new run. Wait until `build` is green; `publish` and `post-publish-smoke` are skipped. The summary says `composio-strale==0.1.7` and "Not published (dry run)". If anything is red, stop.
5. Real release: **Run workflow** again, same branch and package, **dry_run** unticked.
6. Open that run. When it shows it is waiting, click **Review deployments**, tick `pypi-release`, click **Approve and deploy**. This cannot be undone: a version number on PyPI is used up for good.
7. Wait until `publish` and `post-publish-smoke` are green, and check https://pypi.org/project/composio-strale/ shows 0.1.7.
8. Recommended afterwards: on https://pypi.org/manage/project/composio-strale/releases/ yank 0.1.4, 0.1.5 and 0.1.6 (Options, then Yank; it can be undone). Otherwise pip can still fall back to one of them for someone who asks for a newer Composio in the same install.

## Check after publishing (a session does this)

No key and no paid call:

```bash
D=$(mktemp -d) && cd "$D" && python3.12 -m venv v
v/bin/pip install --no-cache-dir "composio-strale==0.1.7"
v/bin/pip list | grep -i composio
v/bin/python <repo>/apps/api/scripts/pypi-release.py smoke --dir packages/composio-strale --version 0.1.7
v/bin/python - <<'PY'
from composio import Composio
from composio_strale import register_strale_tools
c = Composio(api_key="fixture", allow_tracking=False)
register_strale_tools(c, api_key="")
r = c.tools.execute(user_id="default", slug="STRALE_SEARCH", arguments={"query": "sanctions screening"})
print(r["successful"], [x["slug"] for x in r["data"]["capabilities"]])
PY
```

Expected: composio 0.13.1; `smoke ok: … composio-strale/0.1.7`; `True` and a list containing `sanctions-check`. Record the observed values with `npm run receipt -- --kind check --topic composio-strale-0-1-7-production-smoke --from <file>`, then update `pkg-composio-strale` in `docs/operations/distribution-registry.yaml` and the changelog heading.

## Release setup: what is proven

- Proven: 0.1.6 was published by this workflow, run 43189918739, started by hand from `main` at commit b00364f6. PyPI's own attestation names the repository, `release-pypi.yml` and the environment `pypi-release`, so the trusted publisher for composio-strale is set up and works.
- Not proven: that `pypi-release` has a required reviewer. The 0.1.5 release waited about 29 minutes between build and publish, which fits an approval; the 0.1.6 release started publishing 3 seconds after the build. The environment settings were not read. Hence step 1.

## Evidence

- `archive/receipts/2026-12-23-test-run-composio-strale-0-1-7-fail-before.json`: the new tests against the published 0.1.6.
- `archive/receipts/2026-12-23-test-run-composio-strale-0-1-7-pass-after.json`: the same tests against the built 0.1.7 wheel, Composio 0.13.1.
- `archive/receipts/2026-12-23-test-run-domain-age-whois-time-budget.json`

## Left undone from the review of PR 1270

- N4 (comment in domain-age-check.ts) and N6 (screenshot refusal text): the review's wording is not in the repository or on the pull request, so there was no clear one-line change to make.
