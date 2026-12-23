Intent: Shorten CLAUDE.md and AGENTS.md so sessions load a few rules and a reading map instead of 100 KB, without losing a rule (DEC-20261221-D).

- `AGENTS.md` is the shared file for Claude Code and Codex; `CLAUDE.md` imports it.
- Rule texts are authoritative in `docs/governance/protocols/`; the decision list is `docs/decisions/ACTIVE.md`. Add a new decision there, not in `CLAUDE.md`.
- `npm run instructions:check` replaces `protocols:check` and `protocols:coverage`. It runs on docs-only pull requests too.
- The old files and a map of where each section went: `archive/sessions/2026-12-21-entrypoints-before-contract-cut/`.
- Not part of this: moving off Notion (cto-readiness T7) stays parked, and PR #730 is untouched. Its Notion, digest and starter-kit commits are still the only place that work exists.
- Open pull requests that edit `CLAUDE.md` will conflict. Move their decision entry to `docs/decisions/ACTIVE.md`.
- Seen, not changed: DEC-20261221-C (the Cobalt US company lookup) is cited in code but was missing from the CLAUDE.md decision list, so it is missing from `ACTIVE.md` too.
