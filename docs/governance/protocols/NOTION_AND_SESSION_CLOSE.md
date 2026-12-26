---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Session Start; Notion Access, Workspace Structure and Governance Rules; Project Spec; session checklists; Workflow Invariants; Degraded Mode"
moved_at: 2026-12-21
---

# Notion and closing a session

> **Authoritative text.** Moved verbatim from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file. The Contradiction Protocol was added on
> 2026-12-26, condensed from `.claude/PROTOCOL.md`.
>
> Notion stays in use until the separate move off it (cto-readiness T7) is taken up again.
> Where the text says to update `CLAUDE.md` with a decision, update `docs/decisions/ACTIVE.md`.
> Where it calls the Notion To-do the only task list: planned work is in `docs/plan/PLAN.md`,
> which calls itself the one plan.

### Session Start
1. Declare session intent (one sentence: what is this session for?)
2. Determine mode:
   - **Quick:** Bug fix, config change, single small component (<2 hours, no design decisions)
   - **Full:** New feature, design exploration, multi-component work, anything requiring decisions
3. Escalation triggers: second feature touched, design decision emerges, >2hr estimate, contradiction detected.

Who may record, confirm or supersede a decision, and what a standing delegation can cover, is in
`.claude/PROTOCOL.md`, "Authority Thresholds" and "Standing Delegations". Its "Pre-Build Connectivity
Checklist" is the one the Full checklist below names. Read those sections, not the whole file;
where they differ from `AGENTS.md`, `AGENTS.md` wins.

### Notion Access (REQUIRED)
- Project Home: https://www.notion.so/31167c87-082c-81fb-96da-d3188d34aa72
- To-do & Build Plan: https://www.notion.so/33c67c87-082c-81c3-a72b-cc59b10ff4ac
- Decisions DB: ea57671f-7167-44e4-a254-c0a1de79e7f9
- Governance: How we work > How this workspace works (33c67c87-082c-81ea-8417-c4a701d68611)

### Notion Workspace Structure (8 sections under Project Home)
1. 🏠 Start Here — overview + navigation
2. 🎯 Strategy — what Strale is, the problem, opportunity, competitive landscape, business model
3. 🛠️ Products — SQS, Audit Trail, Discovery, Capabilities & solutions, Feature Registry DB
4. ✅ To-do & Build Plan — THE ONLY task list (To-do DB + Deferred DB)
5. 📣 Go-to-market — distribution surfaces, activation funnel, brand & voice, social media, Social Media Posts DB
6. 🔧 Internals — testing system, testing rules, onboarding pipeline, bug fix framework, tech stack
7. 📓 Journal — session logs, brainstorms, analyses (Journal DB)
8. ⚙️ How we work — working rules, governance, Decisions DB, Glossary DB

### Notion Governance Rules (enforced)
- **Check before creating** — look at the page directory before creating any new page
- ONE page per topic — never create v2, update existing subpage
- Brainstorms go to Journal DB, not as standalone pages
- To-do DB is THE ONLY task list — action items never live in prose
- Superseded pages archived same session (prefix + move to archive)
- Search existing pages before creating new ones

### Project Spec
The original MVP spec files have been removed from this repo (archived to Notion).
For current build plan, priorities, and architecture, see Notion Project Home:
https://www.notion.so/31167c87-082c-81fb-96da-d3188d34aa72

### Quick Session Checklist
1. Declare session intent
2. Connectivity check (Git + handoff; Notion if needed). Log failures.
3. Read handoff/from-chat/ for pending items (if empty, proceed)
4. Do the work
5. **Code-review gate (before /end-session):** if any code was modified this session and `/go` was not run on it, halt and run `/go` (or escalate to Petter if a hard refusal blocks /go). Never run `/end-session` over unreviewed code. Docs / CLAUDE.md / Notion-only sessions are exempt.
6. Move completed To-do items to Archive > Completed To-dos (page ID: 34067c87-082c-814e-a45c-fa8d851c8f12)
7. Write handoff file to `handoff/_general/from-code/`. Even one-liner, starts with Intent:
8. Create Journal entry in Notion (even one line)

### Full Session Checklist
1. Declare session intent
2. Run full Pre-Build Connectivity Checklist. Log failures.
3. Read Project Home → current focus
4. Read last 5 relevant Journal entries filtered by feature
5. Read active Decisions — global always, feature-scope when relevant
6. Read handoff/from-chat/ for pending specs or feedback
7. Do the work
8. **Code-review gate (before /end-session):** if any code was modified this session and `/go` was not run on it, halt and run `/go` (or escalate to Petter if a hard refusal blocks /go). Never run `/end-session` over unreviewed code. Docs / CLAUDE.md / Notion-only sessions are exempt.
9. Move completed To-do items to Archive > Completed To-dos (page ID: 34067c87-082c-814e-a45c-fa8d851c8f12)
10. Create Journal entry (full format)
11. Log decisions made (respect authority thresholds)
12. Save session summary to `handoff/_general/from-code/`
13. Contradiction check if decisions were made

### Workflow Invariants (Non-Negotiable)
- NEVER edit Journal entries, Decision content, or Deferred content
- NEVER delete anything in Notion
- Corrections → new Journal entry, type = course-correction
- Global decisions → ALWAYS get confirmation
- Supersessions → ALWAYS use Contradiction Protocol (including CLAUDE.md update)

**Conflict duty:** If the human's request would contradict an active Decision, state the conflict before proceeding. Quote the specific Decision being violated and ask the human to confirm, supersede, or revise.

### Contradiction Protocol
When a new decision contradicts an existing one:
1. Quote both, side by side, and say what conflicts.
2. Get Petter's approval of the supersession. An agent never supersedes a decision silently.
3. Leave a trail: a new Decision entry with the reason, the old one marked `superseded` with a
   link to it, and a Journal entry.
4. Update `docs/decisions/ACTIVE.md` at once if the old decision is listed there, and refresh it at the
   end of any session that creates decisions.

If Notion is unavailable, read `handoff/*/from-code/` and `handoff/*/from-chat/` for decisions of
the last 24 hours before saying that nothing conflicts.

### Degraded Mode
If Notion unavailable: work continues, log to handoff files with [BACKFILL] prefix.
If Git unavailable: STOP. Fix before proceeding.
