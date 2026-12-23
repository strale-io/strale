@AGENTS.md

# Claude Code only

`AGENTS.md` above is the shared contract. If this file disagrees with it, `AGENTS.md` wins.

- **Agents that edit files** must be launched with `isolation: "worktree"`. Review agents are
  read-only: give them the code and its purpose, not your conclusion, and point them to
  `REVIEW.md`.
- **Stop hook:** if it reports a failed handoff check, fix what it lists. It lets the session
  end after six repeated failures, but that doesn't mean the check passed.
- **Skills and commands:** `go` (verify and open a pull request), `onboard-capability`,
  `vendor-switch`, `/end-session`, `/ceo-brief`, `/activity`. When you change a skill that also
  exists in `.agents/skills/`, change both copies in the same commit.
- **Local settings** go in `.claude/settings.local.json`, which Git ignores.
