# Keeping the Claude models current

Model choice is a technical decision (DEC-20260815-A): no founder gate, but
every change goes through a reviewed pull request.

## Where model ids live

Only in `apps/api/src/lib/models.ts`. Each role (`capability_default`,
`capability_reasoning`, `digest`, `search_rank`) has an entry with its id,
`pinned_at`, `decision` and, where the model needs it, `settings`. Prices live
beside it in `MODEL_PRICES`. A model that is being tried but not yet in use goes
in `MODEL_CANDIDATES`, with its own settings and price. `npm run models:check`
refuses a literal id anywhere else and a candidate without settings or a price.

## How the loop works

1. **Detection (daily, in the API).** The job `model-updates` lists Anthropic's
   models (a free call) and looks, per role, for a newer model of the same
   family (haiku, sonnet, opus) and for a pinned id that is no longer listed.
   It posts to the agent bus once per model id, only when something is new.
2. **A person or master adds the candidate.** Put the new model in
   `MODEL_CANDIDATES` with its `settings` and `price`, read from Anthropic's
   migration guide and pricing page (cite both in the entry). Do not edit
   `MODELS` yet.
3. **Comparison (daily, in the API).** For a candidate not yet compared, the job
   runs the role's tools on both models and posts the aggregate to the bus:
   pass/fail per tool on both models, known-answer checks, latency, cost,
   regressions and a one-line verdict. It runs raw tool code with no customer,
   writes no transactions row, no wallet entry and no test result, so it counts
   as neither revenue nor usage. Cost is capped at 50 euro cents a run and time
   at 10 minutes; one role per day. It skips tools that fetch a page and tools
   that use a paid vendor. It only runs when the bus is configured, so a result
   is never produced unseen.
4. **Promotion (a master, by PR).** Move the candidate into `MODELS`, set
   `pinned_at`, record the `decision`, update `MODEL_PRICES`, and get a fresh
   reviewer.

Limits: `digest` is only used by the daily digest, not by any tool, so its
comparison has nothing to run; the bus post says "no tool exercised both models" and the candidate is recorded as compared once. Judge it by one real
digest on the candidate. The same goes for any role the tools do not reach.

## The promotion rule

- Promote within 7 days of a clean comparison.
- A regression is investigated, not waved through: find out whether the model,
  the settings or the tool's fixture is at fault.
- Never promote with zero comparisons, and treat "Inconclusive" as zero.
- If a pinned model disappears from the list, replace it at once.

## Replay evidence

Every AI-generated output records the model that actually produced it in
`provenance.model_resolved`. When replaying or auditing a result, read that, not
the current registry.

## Running it by hand

`cd apps/api && npx tsx scripts/compare-models.ts --role capability_default --list`
shows the plan without spending. A real run needs an Anthropic key and spends
money, so it is for Petter's machine only; the daily job normally does it.

## Checking after a deploy

Ledger rows are `job_schedule` rows named `model-update:*`:
`SELECT job_name, last_finished_at, consecutive_failures FROM job_schedule WHERE job_name LIKE 'model-update:%'`.
The job's own heartbeat is `model-updates` in `/health/jobs`.

The recurring weekly check is `model-updates` in `docs/company/RECURRING.yaml`.
