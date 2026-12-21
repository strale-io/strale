Intent: Audit item 1.1, safer deploys. A deploy either comes up properly or is refused, and the image is current and safer.

## What changed
- `railway.json` (new): healthcheck path `/health/ready`, 300 s window. Code comments now match.
- `/health/ready` (new): checks the database with `SELECT 1`, writes nothing, allows 120 calls a minute per address. `/health/deep` is unchanged and is for operators and the CI boot probe.
- Startup migrations now refuse to boot if the lock is not taken in time (was: silently skipped all). The database-outage retry on restarts is kept.
- Dockerfile: Node 22 pinned by digest, multi-stage, production dependencies only, runs as non-root `strale`. DuckDB extension now under `/home/strale`. `strale-ocr` user kept.
- Node 22 in all workflows, `.nvmrc`, root `engines`. CI boot probe now fails at 20 s (was 30 s probe, warning at 12 s).
- `apps/api/railway-config.md` stale lines fixed.

## Evidence
- archive/receipts/2026-12-21-test-run-deploy-safety.json (after)
- archive/receipts/2026-12-21-test-run-deploy-safety-before-fix.json (before: new tests fail on old code)

## Not verified
- Docker image build and the OCR/sharp/duckdb/c2pa load: only CI `image-boot-smoke` proves it (no daemon here).
- Whether Railway builds from the Dockerfile (build logs not retained).
- OCR children now share the API's user (non-root cannot switch users). Founder decision.

## Next
Petter/master confirm Railway settings listed in the PR; after deploy, check `/health/ready` and the deploy log's healthcheck path.
