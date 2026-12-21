# AI tools hardening (DEC-20261221-A)

Date: 2026-12-21. Technical decision, taken by the building session under DEC-20260815-A (no technical question goes to Petter). Audit item 1.2.

## Decided

1. **Daily AI spend cap: EUR 5 a day** (`AI_DAILY_CAP_CENTS` in `apps/api/src/lib/ai-spend-breaker.ts`, about EUR 35 a week, 70% of the EUR 50/week envelope). Every Anthropic call goes through one wrapper; above the cap a call is refused before it is made, as an unbilled refusal that does not count against any tool's health. Alerts at 50% and 80%, and when it trips. The cap can be changed without a deploy with `AI_DAILY_SPEND_CAP_CENTS`. Petter may move the number; it is a spending choice.
2. **Digest model**: the `digest` role moves from a retired model id to the Sonnet already used by `capability_reasoning`. Same price row. The digest runs once a day, so cost is negligible.
3. **Every model call carries a system prompt** that says fenced customer text is data. Tools migrated in this batch also fence their input and check the answer with a schema; a wrong shape is an unbilled error that never repeats model text.
4. **Input limits** before the model call: a 300,000-character backstop in the shared extractor for all callers, plus tighter limits on translate, web-extract, risk-narrative-generate and invoice-extract.

## Not decided here

- Promoting Haiku 5.5 (it rejects non-default sampling; needs a golden-set comparison).
- Repricing `risk-narrative-generate` (recommendation only: its model cost can exceed its 5-cent price).
