---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Report Filing Convention"
moved_at: 2026-12-21
---

# Report Filing Convention

> **Authoritative text.** Moved from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file.
> The last sentence was rewritten: it described `AGENTS.md` as a copy of `CLAUDE.md`.

Large investigative/audit/session reports (AUDIT-*, FIX_PHASE_*, SESSION_*, RESOLUTION_REPORT, REVIEW_FINDINGS_*, *_INVENTORY, *_RESEARCH, checklists tied to a specific incident, etc.) route to `archive/sessions/` — flat layout for individual reports (see existing entries for naming convention); directory sweeps imported wholesale (Phase 3, 2026-08-17: `audit/`, `audit-output/`, `audit-reports/`, `a2a-sample/`, `tasks/`, `capability-sources/`, `distribution/`) keep their internal structure as `archive/sessions/<dirname>/`. Never to the repo root.

**Root contains exactly:** `README.md`, `CLAUDE.md`, `AGENTS.md` (+ `.agents/`, `.codex/`), `WORKTREES.md`, `REVIEW.md` (what every reviewer checks: tiers, the tier-2 surfaces and the incident protocols as always-check lines; DEC-20261024-A), `LICENSE`; the monorepo build files (`package.json`, `package-lock.json`, `tsconfig.json`); and four MCP/package-registry discovery manifests each *required* at repo root by the registry that reads it — `context7.json` (Context7), `glama.json` (Glama MCP directory), `server.json` (the official MCP registry, `io.github.strale-io/strale`), `smithery.yaml` (Smithery stdio install config). None of the four can move: each registry's crawler looks for its file at the repository root by convention, not at a configurable path. (T5, 2026-09-02: the two review/pre-flight checklists that previously sat at root — `DISTRIBUTION_PR_PREFLIGHT.md`, `REVIEW_TEMPLATE.md` — moved to `docs/governance/protocols/`; nothing reads them from the root path.) `AGENTS.md` is the shared instruction file for Claude Code and Codex; `CLAUDE.md` imports it (DEC-20261221-D).

**No identifiers in public files.** Everything in this repository is public. `npm run notes:check` (CI and `npm run preflight`) reads `docs/`, `handoff/`, `archive/`, `design/`, `apps/api/docs/` and the files at the root. It fails on an email or IP address, a wallet address, a payment hash, a payer key, or an account or Stripe id there, and names the file and line but not the value. Describe the person or wallet instead. A supplier or authority contact, something of our own or a made-up example goes in `scripts/note-identifiers-allowlist.txt` with its reason.
