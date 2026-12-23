Intent: close the `workflow-security-audit` detection gaps where a risky workflow reported risk low with no findings.

## Branch and base

`claude/wsa-detection-gaps`, cut from #1259's head (cc18e468), not from
`main`, because #1259 had not merged. Merge #1259 first.

## Now reported

- Secret references with digits, lower case or hyphens, the bracket forms,
  inside functions and operators, and `toJSON(secrets)` / `secrets.*`.
- Job-level `uses:` (reusable workflows); unpinned with `secrets: inherit` is critical.
- `self-hosted` anywhere in a `runs-on` list, in the `group`/`labels` form, any case.
- `docker://` actions not pinned by digest.
- curl or wget to a host that only starts like `github.com`.

The frozen golden `expected-findings.json` gained one finding: it pinned
`docker://alpine:3` as skipped.

## Not covered

See the new manifest limitation. A SHA-pinned third-party reusable workflow
with `secrets: inherit` is still only the publisher note.

## Deploy

Code ships with the API build. Manifest limitations reach the database only
through `onboard.ts --backfill`; not run here (no production access).

## Evidence

- `archive/receipts/2026-12-23-test-run-wsa-detection-gaps-fail-before.json`
- `archive/receipts/2026-12-23-test-run-wsa-detection-gaps-pass-after.json`

## After review of bfb33a33

- One long list shared by alias made the runner check jobs times size. It is
  now memoised per list, and only 11-character labels are lower-cased.
- A secret that is compared, negated or left of `&&` is no longer an echo or a
  sent secret. Left of `||` still is, since a set secret is the result.
- A curl URL with `github.com` as userinfo is reported.

Evidence:

- `archive/receipts/2026-12-23-test-run-wsa-gaps-review-fail-before.json`
- `archive/receipts/2026-12-23-test-run-wsa-gaps-review-pass-after.json`
