# The instruction files before they were shortened (2026-12-21)

`CLAUDE.md`, `AGENTS.md` and `REVIEW_ROUTING.md` here are exact copies from `main` at 8f6ca189,
kept as evidence (DEC-20261221-D). They are no longer instructions.

Where each part of the old `CLAUDE.md` went:

| Old section | Now |
|---|---|
| 17 mirrored rules (session contract, capability onboarding and pipeline, distribution, audit follow-up tests, bulk operations, deploy verification, shared checkout, worktrees, test costs, wire shapes, drift prevention, program register, research, design tokens, registers, receipts and migration ledger, retired scoring) | same text, authoritative, one file each in `docs/governance/protocols/` |
| Manifest template | `docs/governance/protocols/MANIFEST_TEMPLATE.md` |
| Capabilities & Quality; Cross-Repo Updates; Report Filing Convention | same names in `docs/governance/protocols/` |
| Session Start, Notion sections, Project Spec, session checklists, Workflow Invariants, Degraded Mode | `docs/governance/protocols/NOTION_AND_SESSION_CLOSE.md`; the invariants are also rules 8 and 10 in `AGENTS.md` |
| Active Decisions | `docs/decisions/ACTIVE.md` |
| Review routing | the rule in force is in `REVIEW.md` and `AGENTS.md`; the dated history is only here |
| Migration continuation pointer | `docs/programs/cto-readiness/tracks.yaml`, T7 |
| Tech Stack, Project Structure, GitHub Access, times for Petter | summarised in `AGENTS.md` |

Changed wording in moved text: two references in `ACTIVE.md` to the Review routing section now point
here, and the last sentence of `REPORT_FILING.md` no longer calls `AGENTS.md` a copy of `CLAUDE.md`.
The pipeline file points to `MANIFEST_TEMPLATE.md` instead of repeating the template.
