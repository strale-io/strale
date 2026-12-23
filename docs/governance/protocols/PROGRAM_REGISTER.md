---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Program register — where multi-batch work resumes"
moved_at: 2026-12-21
---

# Program register — where multi-batch work resumes

> **Authoritative text.** Moved verbatim from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file.

Long-running work is tracked in `docs/programs/` (index: `docs/programs/README.md`).
Each program has a `PROGRAM.md` with a **Resume here** section and a
machine-checked `tracks.yaml` (`npm run programs:check`). A session continuing
a program starts with those two files and follows their pointers: the active
track's `resume_file` names anything else that batch needs. The migration
checkpoint above is the M2-through-M7 detail behind the `cto-readiness`
program. Programs are execution records, not project truth.
