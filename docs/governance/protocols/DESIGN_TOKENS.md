---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Design tokens — where design values live"
moved_at: 2026-12-21
---

# Design tokens — where design values live

> **Authoritative text.** Moved verbatim from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file.

Design values are data, in `design/tokens/`, not prose or hardcoded literals
in code. `design/tokens/active.json` is what production runs, per surface,
with provenance and the decision that adopted it. A direction under
consideration is a candidate — `design/tokens/candidates/*.json` — and
carries its own status (`exploring` → `proposed` → `adopted` | `rejected`).
Promotion is a decision record plus a file swap, never an edit to
`active.json` values in place. If a value the tokens don't have is needed
anywhere a surface's design is consumed, add the token first — never reach
for a literal. `npm run design:check` refuses off-token colours, fonts, and
off-scale spacing/radii in the surfaces it covers. See `design/README.md`
and `design/PROVENANCE.md`.
