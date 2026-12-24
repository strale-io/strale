#!/usr/bin/env node
// Session-end handoff gate (provider-neutral; Node >= 18; the only dependency
// is the root devDependency `yaml`, used to read the program registers).
//
// The gate fails, with an exact fix per finding, whenever the repository is
// not in a state the next session (Claude Code or Codex) can resume from:
//
//   dirty            uncommitted or untracked paths in this worktree
//   branch           the trunk is off main, or a batch worktree is on main /
//                    detached
//   ahead            commits not pushed to the branch's upstream (or none set)
//   worktree         more than one batch worktree, or a batch worktree that
//                    holds no branch (the trunk is the only checkout that idles)
//   merged-branch    a local or remote branch whose work has landed on main
//                    (ancestor, or every commit patch-equivalent) and which
//                    still exists
//   resume-surface   a program register without a next action, or code changed
//                    without a program register (docs/programs/*/tracks.yaml)
//                    or a handoff file (handoff/_general/from-code/) update
//   release-commit   a commit directly on main (pre-commit)
//   release-push     a push to main without a human's STRALE_ALLOW_MAIN_PUSH=1
//                    (pre-push)
//   inventory        inventory targets staged without a regenerated project
//                    context inventory (pre-commit; the CI `context:test` rule,
//                    caught before the commit exists)
//
// Worktree model (WORKTREES.md): the trunk (`C:/Users/pette/Projects/strale`,
// on main, clean, never carrying work) plus at most one batch worktree on a
// feature branch. Worktrees recorded in scripts/handoff/baseline.json with a
// reason are tolerated and reported as notes, never deleted by anything here.
//
// Modes:
//   session     the full gate (Claude Code Stop hook, Codex notify wrapper,
//               `npm run handoff:check`)
//   pre-commit  fast structural checks (release-commit, inventory)
//   pre-push    release-push; worktree and landed-branch findings are notes
//               here, so the push that fixes them (or a routine backup push
//               of work in progress) is never refused — the resume surface is
//               owed at session end, not per push
//   baseline    print or, with --write, record the worktrees and merged
//               branches that already exist and wait for a founder decision
//
// Usage:
//   node scripts/handoff/handoff-check.mjs [--mode session|pre-commit|pre-push]
//        [--since <sha>] [--range <a...b>] [--json] [--no-fetch] [--root <dir>]
//        [--baseline <file>]
//   node scripts/handoff/handoff-check.mjs baseline [--write] [--reason "<text>"]
//
// Nothing in this file deletes, resets, or checks out anything. It reads and
// reports; the fixes are for the session to apply.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Line separator for `git status --porcelain` output. Review measured this
 * environment and found pure LF with no CR bytes in any case; the `\r?` is
 * defensive for a git configured to emit CRLF, not an observed condition.
 */
const SPLIT_LINES = /\r?\n/;

const here = dirname(fileURLToPath(import.meta.url));

export const DEFAULTS = Object.freeze({
  releaseBranch: "main",
  remote: "origin",
  allowReleaseEnv: "STRALE_ALLOW_MAIN_PUSH",
  registerPattern: /^docs\/programs\/[^/]+\/tracks\.yaml$/,
  programsDir: "docs/programs",
  handoffPrefix: "handoff/_general/from-code/",
  codePrefixes: [
    "apps/",
    "packages/",
    "scripts/",
    "manifests/",
    ".github/",
    ".githooks/",
    ".claude/hooks/",
    "package.json",
    "package-lock.json",
    "Dockerfile",
  ],
  maxBatchWorktrees: 1,
  // After this, a detached worktree with uncommitted work stops being
  // read as a live session's and becomes a finding. Long enough that a
  // slow review or an overnight rebase is never disturbed; short enough
  // that an abandoned one cannot sit unnoticed for a week.
  staleWorktreeHours: 48,
  minNextAction: 10,
});

export function normalizePath(p) {
  let s = String(p).replace(/\\/g, "/").replace(/\/+$/, "");
  if (process.platform === "win32") s = s.toLowerCase();
  return s;
}

function makeGit(root) {
  return (args, { allowFail = false, input, timeout } = {}) => {
    try {
      return execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        input,
        timeout,
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();
    } catch (error) {
      if (allowFail) return null;
      throw new Error(`git ${args.join(" ")} failed: ${error.stderr?.toString().trim() || error.message}`);
    }
  };
}

export function loadBaseline(file) {
  if (!file || !existsSync(file)) return { canonicalWorktree: null, knownWorktrees: [], knownBranches: [] };
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  return {
    canonicalWorktree: parsed.canonicalWorktree ?? null,
    knownWorktrees: parsed.knownWorktrees ?? [],
    knownBranches: parsed.knownBranches ?? [],
  };
}

export function parseWorktrees(porcelain) {
  const entries = [];
  let current = null;
  for (const raw of String(porcelain ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) {
      if (current) entries.push(current);
      current = null;
      continue;
    }
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), head: null, branch: null, detached: false, bare: false };
    } else if (!current) {
      continue;
    } else if (line.startsWith("HEAD ")) current.head = line.slice(5);
    else if (line.startsWith("branch ")) current.branch = line.slice(7).replace(/^refs\/heads\//, "");
    else if (line === "detached") current.detached = true;
    else if (line === "bare") current.bare = true;
  }
  if (current) entries.push(current);
  return entries;
}

function listWorktrees(git) {
  return parseWorktrees(git(["worktree", "list", "--porcelain"], { allowFail: true }) ?? "");
}

function refExists(git, ref) {
  return git(["show-ref", "--verify", "--quiet", ref], { allowFail: true }) !== null;
}

function mergedBranches(git, target, { remote = false } = {}) {
  if (!refExists(git, target)) return [];
  const args = ["branch", "--format=%(refname:short)", "--merged", target];
  if (remote) args.splice(1, 0, "-r");
  const out = git(args, { allowFail: true }) ?? "";
  return out.split("\n").map((s) => s.trim()).filter(Boolean);
}

/**
 * Settle most branches in four git calls instead of two per branch. With about
 * 170 branches, the per-branch version took over 25 seconds on every push.
 *
 * merged: branches that main already contains.
 * notEquivalent: branches holding a commit whose set of changed paths matches
 * no commit on main. Equal patches always change the same paths, so `git
 * cherry` could not call such a branch landed. A path match proves nothing:
 * those branches, and any this survey can't read, still go to `git cherry`.
 */
export function surveyBranches(git, releaseRef) {
  const survey = { merged: new Set(), notEquivalent: new Set() };
  const refs = (filter) => (git(["for-each-ref", "--format=%(refname:short) %(objectname)", filter, releaseRef, "refs/heads", "refs/remotes"], { allowFail: true }) ?? "")
    .split("\n").filter(Boolean).map((line) => line.trim().split(" "));
  for (const [name] of refs("--merged")) survey.merged.add(name);
  const open = refs("--no-merged");
  if (!open.length) return survey;

  const readCommits = (revisions) => {
    const out = git(["-c", "log.showRoot=true", "log", "--no-show-signature", "--stdin", "-z", "--format=%x01%H %P%x00", "--name-only", "--no-renames", "--no-relative"], { allowFail: true, input: `${revisions.join("\n")}\n` });
    if (out === null) return null;
    const commits = new Map();
    for (const record of out.split("\x01").slice(1)) {
      const [header, ...rest] = record.split("\0");
      const [sha, ...parents] = header.trim().split(" ");
      // Patch ids ignore whitespace, in paths too.
      const paths = rest.map((p) => p.replace(/\s/g, "")).filter(Boolean).sort().join("\0");
      commits.set(sha, { parents, paths });
    }
    return commits;
  };
  const onRelease = readCommits([releaseRef]);
  const onBranches = readCommits([...new Set(open.map(([, sha]) => sha)), `^${releaseRef}`]);
  if (!onRelease?.size || !onBranches) return survey;
  const releasePaths = new Set([...onRelease.values()].filter((c) => c.parents.length < 2).map((c) => c.paths));

  for (const [name, tip] of open) {
    // `git cherry` skips merges, so judge the newest ordinary commit.
    let commit = onBranches.get(tip);
    while (commit && commit.parents.length > 1) commit = onBranches.get(commit.parents[0]);
    if (commit && !releasePaths.has(commit.paths)) survey.notEquivalent.add(name);
  }
  return survey;
}

function diffNames(git, args) {
  const out = git(["diff", "--name-only", ...args], { allowFail: true });
  return out ? out.split("\n").map((s) => s.trim()).filter(Boolean) : [];
}

function statusPaths(git) {
  const out = git(["status", "--porcelain", "--untracked-files=all"], { allowFail: true }) ?? "";
  return out.split(SPLIT_LINES).filter(Boolean).map((l) => {
    // Porcelain v1 emits "XY path", two status characters then a space. This
    // used to slice a fixed 3 characters, which was one too many for the FIRST
    // line of every unstaged change: makeGit trims the whole output, and an
    // unstaged modification's status field begins with a space, so the trim
    // ate it. Every `dirty` finding has therefore been naming its first path
    // with the first character missing — "cripts/handoff/handoff-check.mjs".
    // Match the status field instead of counting characters.
    const p = l.replace(/^[ MADRCUT?!]{1,2}\s+/, "").trim();
    const arrow = p.indexOf(" -> ");
    return arrow >= 0 ? p.slice(arrow + 4) : p;
  });
}

function isCode(path, prefixes) {
  return prefixes.some((p) => path === p || path.startsWith(p));
}

function isResumeSurface(path, cfg) {
  return cfg.registerPattern.test(path) || path.startsWith(cfg.handoffPrefix);
}

function listRegisters(root, cfg) {
  const dir = resolve(root, cfg.programsDir);
  if (!existsSync(dir)) return [];
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const rel = `${cfg.programsDir}/${entry.name}/tracks.yaml`;
    if (existsSync(resolve(root, rel))) found.push(rel);
  }
  return found.sort();
}

async function loadYaml() {
  try {
    const mod = await import("yaml");
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

async function loadInventoryTargets() {
  try {
    const mod = await import("../project-context-lib.mjs");
    return (mod.INVENTORY_TARGETS ?? []).map((t) => t.path);
  } catch {
    return null;
  }
}

function summarize(list, n = 4) {
  return `${list.slice(0, n).join(", ")}${list.length > n ? `, … (${list.length} total)` : ""}`;
}

export async function runChecks(options = {}) {
  const root = resolve(options.root ?? process.cwd());
  const git = makeGit(root);
  const mode = options.mode ?? "session";
  const cfg = { ...DEFAULTS, ...(options.config ?? {}) };
  const baselineFile = options.baseline === undefined ? resolve(here, "baseline.json") : options.baseline;
  const baseline = loadBaseline(baselineFile);
  const env = options.env ?? process.env;
  const failures = [];
  const warnings = [];
  const fail = (code, message, fix) => failures.push({ code, message, fix });
  const note = (message) => warnings.push(message);

  const toplevel = git(["rev-parse", "--show-toplevel"], { allowFail: true });
  if (!toplevel) {
    return { ok: false, mode, failures: [{ code: "not-a-repo", message: `${root} is not a git repository`, fix: "run the gate from a checkout of the repository" }], warnings };
  }

  const worktrees = listWorktrees(git);
  const listed = new Set(worktrees.map((w) => normalizePath(w.path)));
  const recorded = baseline.canonicalWorktree ? normalizePath(baseline.canonicalWorktree) : null;
  // The baseline's canonical path only counts when it is one of this clone's
  // worktrees; any other clone (another machine, CI, a cloud sandbox) uses
  // git's own answer: the main worktree is always listed first.
  const canonical = recorded && listed.has(recorded) ? recorded : normalizePath(worktrees[0]?.path ?? toplevel);
  // pre-push: hygiene findings (worktrees, landed branches) are notes, so the
  // push that fixes them — or a routine backup push — is never refused; only
  // release-push and resume-surface can fail a push.
  const hygiene = mode === "pre-push" ? (code, message, fix) => note(`[${code}] ${message} — ${fix}`) : fail;
  const deleting = new Set((options.pushedRefs ?? []).filter((r) => /^0+$/.test(r.localSha ?? "")).map((r) => String(r.remoteRef ?? "").replace(/^refs\/heads\//, "")));
  const known = new Map(baseline.knownWorktrees.map((w) => [normalizePath(w.path), w.reason ?? "recorded"]));
  const me = normalizePath(toplevel);
  const kind = me === canonical ? "trunk" : known.has(me) ? "known" : "batch";

  if (mode === "session" && options.fetch !== false) {
    const fetched = git(["fetch", "--prune", "--quiet", cfg.remote], { allowFail: true, timeout: 30_000 });
    if (fetched === null) note(`could not fetch ${cfg.remote}; remote-branch findings may be stale`);
  }

  const releaseRef = refExists(git, `refs/remotes/${cfg.remote}/${cfg.releaseBranch}`)
    ? `refs/remotes/${cfg.remote}/${cfg.releaseBranch}`
    : `refs/heads/${cfg.releaseBranch}`;
  const releaseSha = git(["rev-parse", releaseRef], { allowFail: true });
  const branch = git(["branch", "--show-current"], { allowFail: true }) || "";
  const head = git(["rev-parse", "HEAD"], { allowFail: true }) || "";

  // ── dirty ──────────────────────────────────────────────────────────────
  if (mode === "session") {
    const dirty = statusPaths(git);
    if (dirty.length) {
      fail("dirty", `${dirty.length} uncommitted or untracked path(s) in ${toplevel}: ${summarize(dirty, 5)}`,
        "commit your own changes (Conventional Commit message); if a path is not yours, stop and report it — never delete another session's work; nothing may stay uncommitted when a session ends");
    }
  }

  // ── branch ─────────────────────────────────────────────────────────────
  if (mode === "session") {
    if (kind === "batch") {
      if (!branch) {
        fail("branch", `HEAD is detached in batch worktree ${toplevel}`,
          "check out the batch branch (git switch <branch>), or remove this worktree from the trunk if its work is merged (git worktree remove <path>; never rm -rf)");
      } else if (branch === cfg.releaseBranch) {
        fail("branch", `batch worktree ${toplevel} is on ${cfg.releaseBranch}`,
          "batch work happens on a feature branch: git switch -c <type>/<kebab-description>");
      }
    } else if (!branch) {
      if (head && releaseSha && head === releaseSha) {
        note(`${kind === "trunk" ? "trunk" : "recorded worktree"} ${toplevel} is detached at ${cfg.remote}/${cfg.releaseBranch} (idle)`);
      } else {
        fail("branch", `${kind === "trunk" ? "trunk" : "recorded worktree"} ${toplevel} is detached at ${head.slice(0, 8)}, which is not ${cfg.remote}/${cfg.releaseBranch}`,
          `git switch ${cfg.releaseBranch} && git pull --ff-only (move any work to a batch worktree first)`);
      }
    } else if (branch !== cfg.releaseBranch) {
      fail("branch", `${kind === "trunk" ? "trunk" : "recorded worktree"} ${toplevel} is on ${branch}; it stays on ${cfg.releaseBranch}`,
        `finish that branch in a batch worktree (git worktree add ../strale-wt-<track> ${branch}) and git switch ${cfg.releaseBranch} here`);
    }
  }

  // A branch has landed when main already contains its work: an ancestor of
  // main, or every commit patch-equivalent to one on main (`git cherry`).
  const aheadOf = (ref) => Number(git(["rev-list", "--count", `${releaseRef}..${ref}`], { allowFail: true }) ?? "0");
  const patchEquivalent = (ref) => {
    const out = git(["cherry", releaseRef, ref], { allowFail: true });
    if (!out) return false;
    const lines = out.split("\n").filter(Boolean);
    return lines.length > 0 && lines.every((l) => l.startsWith("-"));
  };
  let survey = null;
  const landedHow = (ref) => {
    if (!releaseSha) return null;
    if (ref !== "HEAD") {
      survey ??= surveyBranches(git, releaseRef);
      if (survey.merged.has(ref)) return "ancestor";
      if (survey.notEquivalent.has(ref)) return null;
    }
    return aheadOf(ref) === 0 ? "ancestor" : patchEquivalent(ref) ? "patch-equivalent" : null;
  };

  // ── ahead ──────────────────────────────────────────────────────────────
  if (mode === "session" && branch) {
    const upstream = git(["rev-parse", "--abbrev-ref", "@{upstream}"], { allowFail: true });
    // `git worktree add -b x <path> origin/main` makes the new branch track
    // origin/main; that is not a backup of the branch, so it counts as no
    // upstream (the push -u below re-points the tracking to origin/<branch>).
    const borrowed = upstream && branch !== cfg.releaseBranch && upstream === `${cfg.remote}/${cfg.releaseBranch}`;
    // An upstream that was configured but no longer exists means the remote
    // branch was deleted — after a merged PR, usually. Re-pushing it would
    // resurrect a landed branch, so that case is a note for the next session.
    const configured = !upstream && git(["config", `branch.${branch}.merge`], { allowFail: true });
    const gone = Boolean(configured) && !refExists(git, `refs/remotes/${cfg.remote}/${branch}`);
    if (gone && landedHow("HEAD")) {
      note(`this branch (${branch}) has landed on ${cfg.releaseBranch} and its remote branch is deleted (PR merged); the next session removes this worktree from the trunk and deletes the branch — do not push it again`);
    } else if (!upstream || borrowed) {
      fail("ahead", `branch ${branch} has no upstream of its own${borrowed ? ` (it tracks ${upstream})` : gone ? ` (its remote branch is gone and its work has not landed on ${cfg.releaseBranch})` : ""}`, `git push -u ${cfg.remote} ${branch}`);
    } else {
      const ahead = Number(git(["rev-list", "--count", `${upstream}..HEAD`], { allowFail: true }) ?? "0");
      const behind = Number(git(["rev-list", "--count", `HEAD..${upstream}`], { allowFail: true }) ?? "0");
      if (ahead > 0 && branch === cfg.releaseBranch) {
        fail("ahead", `${ahead} local commit(s) on ${cfg.releaseBranch} that are not on ${upstream}`,
          `${cfg.releaseBranch} changes only through reviewed PRs: git branch <type>/<name> && git reset --hard ${upstream}, then open a PR from that branch`);
      } else if (ahead > 0) {
        fail("ahead", `${ahead} commit(s) on ${branch} not pushed to ${upstream}`,
          `git push ${cfg.remote} ${branch} (pushing the working branch is routine backup; only ${cfg.releaseBranch} needs approval)`);
      }
      if (behind > 0 && branch === cfg.releaseBranch) note(`${branch} is ${behind} commit(s) behind ${upstream}: git pull --ff-only`);
    }
  }

  /**
   * How recently the dirty tree was touched, as a parenthetical.
   *
   * A tree dirty for four seconds and one dirty for four days are different
   * situations and the finding could not previously tell them apart. This does
   * not gate anything — a stale dirty worktree is still not this session's to
   * delete — it just gives the reader the fact they need to judge.
   */
  function dirtyAgeHours(worktreePath, dirtyPaths) {
    let newest = 0;
    for (const line of dirtyPaths.slice(0, 50)) {
      // porcelain lines are "XY path"; a rename carries " -> ", take the target
      const rel = line.slice(2).trim().split(" -> ").pop();
      if (!rel) continue;
      try {
        const t = statSync(resolve(worktreePath, rel.replace(/^"|"$/g, ""))).mtimeMs;
        if (t > newest) newest = t;
      } catch { /* deleted path, or unreadable — not a reason to fail */ }
    }
    return newest ? (Date.now() - newest) / 3_600_000 : null;
  }

  function describeAge(worktreePath, dirtyPaths) {
    const hours = dirtyAgeHours(worktreePath, dirtyPaths);
    if (hours === null) return "";
    const mins = Math.round(hours * 60);
    if (mins < 1) return ", touched seconds ago";
    if (mins < 90) return `, touched ${mins} minute(s) ago`;
    // Derived from the rounded minutes, not from the raw hours. 90 minutes is
    // exactly 1.5 hours, so rounding once instead of twice flips the label
    // across a ~30-second window just under the boundary. Cosmetic — the
    // escalation below reads the unrounded float — but the split into
    // dirtyAgeHours + formatter changed it by accident, and an accidental
    // change is worth undoing even when it is invisible.
    const whole = Math.round(mins / 60);
    return whole < 48
      ? `, last touched ${whole} hour(s) ago`
      : `, last touched ${Math.round(whole / 24)} day(s) ago`;
  }

  // ── worktrees ──────────────────────────────────────────────────────────
  const batch = [];
  const reported = new Set();
  let knownCount = 0;
  let agentCount = 0;
  let liveCount = 0;
  if (mode !== "pre-commit") {
    for (const wt of worktrees) {
      const n = normalizePath(wt.path);
      if (n === canonical) continue;
      if (known.has(n)) { knownCount += 1; continue; }
      // Claude Code agent worktrees (isolation: "worktree", required by the
      // Shared-Checkout Rule for any editing agent) live under
      // <worktree>/.claude/worktrees/ and belong to a running session.
      if (n.includes("/.claude/worktrees/")) { agentCount += 1; continue; }

      // A dirty worktree is somebody's live work, whatever its head state —
      // and cleanliness proves nothing in the other direction.
      //
      // This finding used to be head-state-only, and twice on 2026-09-03 it
      // told a session to `git worktree remove` a directory that was in active
      // use — once a rebase in progress carrying an unpushed commit, once a
      // review agent midway through a fail-before check with the source file
      // mutated and its backup beside it. Both times the instruction would
      // have destroyed work, and both times it was disobeyed by a session that
      // checked first. A detached HEAD is what an abandoned checkout looks
      // like AND what live work looks like; the discriminator is whether the
      // tree is clean.
      //
      // The specific evidence is deliberately not keyed on: the mutated file
      // and backup suffix changed between two observations minutes apart, so a
      // rule naming paths or suffixes would be brittle. Any uncommitted path
      // counts.
      //
      // This is sound in ONE direction only. Dirty proves live; clean proves
      // nothing. The same review worktree went clean at 10:41 while still in
      // use, between finishing its mutations and writing its verdict — a
      // window of minutes, and exactly when a stop hook is most likely to
      // fire. So the fix text below never asserts a clean worktree is idle,
      // and liveness is not a thing this gate can decide from the filesystem:
      // head state, cleanliness and mtime are each proxies that fail in one
      // direction. What it can always say truthfully is that a worktree is not
      // this session's to remove.
      const dirtyPaths = (git(["-C", wt.path, "status", "--porcelain", "--untracked-files=all"], { allowFail: true }) ?? "")
        .split(SPLIT_LINES).map((l) => l.trim()).filter(Boolean);

      if (dirtyPaths.length && wt.detached) {
        // Detached AND dirty is the shape a tool makes for itself — an agent's
        // scratch checkout, a rebase mid-flight. It is not a batch, so it does
        // not count toward the one-batch limit, and it is never removed here.
        //
        // Staleness is the one thing that separates a scratch checkout in use
        // from one abandoned, and it is used rather than merely reported: past
        // STALE_WORKTREE_HOURS this becomes a finding, because "not this
        // session's to delete" stops being true once no session is plausibly
        // alive to own it. The finding still does not say remove — it says
        // find out whose it is — but it fails, so it cannot accumulate
        // silently. Without this the category was unbounded AND invisible to
        // `baseline --write`, which harvests failures only.
        liveCount += 1;
        reported.add(n);
        const ageHours = dirtyAgeHours(wt.path, dirtyPaths);
        const age = describeAge(wt.path, dirtyPaths);
        if (ageHours !== null && ageHours > cfg.staleWorktreeHours) {
          hygiene("worktree", `worktree ${wt.path} is detached with ${dirtyPaths.length} uncommitted path(s)${age} — too old to be a live session's`,
            `find out whose it is before touching it: its uncommitted work is not in git anywhere. If it is genuinely abandoned, save the diff (git -C ${wt.path} diff > <somewhere>.patch) and then remove it; if it is still wanted, record it in scripts/handoff/baseline.json with a reason.`);
        } else {
          note(`worktree ${wt.path} is detached with ${dirtyPaths.length} uncommitted path(s)${age}: live work, not an abandoned checkout — do NOT remove it. The session that owns it clears it when it finishes.`);
        }
        continue;
      }

      batch.push(wt);
      if (wt.detached || wt.branch === cfg.releaseBranch) {
        if (dirtyPaths.length) {
          note(`worktree ${wt.path} holds no batch branch (${wt.detached ? "detached HEAD" : `on ${cfg.releaseBranch}`}) but carries ${dirtyPaths.length} uncommitted path(s)${describeAge(wt.path, dirtyPaths)}: live work — commit or move it, do NOT remove the worktree.`);
        } else {
          hygiene("worktree", `worktree ${wt.path} holds no batch branch (${wt.detached ? "detached HEAD" : `on ${cfg.releaseBranch}`})`,
            `if no session is using it, remove it from the trunk: git -C ${worktrees[0]?.path ?? toplevel} worktree remove ${wt.path} (never rm -rf; delete any node_modules junction inside first). A clean tree is NOT proof it is idle — an agent between two steps looks exactly like an abandoned checkout — so if it is not yours, ask its owner rather than removing it.`);
        }
      }
    }
    if (batch.length > cfg.maxBatchWorktrees) {
      hygiene("worktree", `${batch.length} batch worktrees exist (${batch.map((w) => `${w.path} [${w.branch ?? "detached"}]`).join(", ")}); the model allows ${cfg.maxBatchWorktrees}`,
        "one batch at a time: finish and remove the others (git worktree remove <path>; never rm -rf), or record one in scripts/handoff/baseline.json with a reason");
    }
    if (knownCount) note(`${knownCount} worktree(s) recorded in scripts/handoff/baseline.json wait for a founder decision; nothing is deleted without it`);
    if (agentCount) note(`${agentCount} Claude Code agent worktree(s) under .claude/worktrees/ belong to a running session (prune with apps/api/scripts/prune-claude-worktrees.ts once it is over)`);
    if (liveCount) note(`${liveCount} detached worktree(s) carry uncommitted work and are excluded from the batch count; none may be removed by this session`);
    if (mode === "session") {
      for (const wt of worktrees) {
        if (normalizePath(wt.path) === me || wt.bare) continue;
        const dirty = git(["-C", wt.path, "status", "--porcelain", "--untracked-files=all"], { allowFail: true });
        const count = dirty ? dirty.split(SPLIT_LINES).filter(Boolean).length : 0;
        // Skip the ones the worktree loop above already reported, or the same
        // worktree gets two notes saying almost the same thing.
        if (count && !reported.has(normalizePath(wt.path))) {
          note(`worktree ${wt.path} carries ${count} uncommitted path(s); the session that owns it must clear them before it ends`);
        }
      }
    }
  }

  // ── landed branches ────────────────────────────────────────────────────
  // A branch has landed when main already contains its work: either it is
  // an ancestor of main (fast-forward or merge-commit merge, or it never
  // received a commit) or every commit on it is patch-equivalent to one on
  // main (`git cherry`; rebase merges and single-commit squash merges). A
  // multi-commit squash merge leaves no git-visible trace, so the batch loop
  // deletes the branch explicitly after merging (PROGRAM.md); git alone cannot
  // tell a freshly cut branch from a fast-forwarded one when both sit at
  // main's tip, so a checked-out branch with no commits beyond main is a note,
  // never a failure.
  if (mode !== "pre-commit") {
    const knownBranches = new Map(baseline.knownBranches.map((b) => [b.name, b.reason ?? "recorded"]));
    const byBranch = new Map(worktrees.filter((w) => w.branch).map((w) => [w.branch, w.path]));
    const exclude = new Set([cfg.releaseBranch, branch].filter(Boolean));
    let waiting = 0;
    const localBranches = (git(["branch", "--format=%(refname:short)"], { allowFail: true }) ?? "").split("\n").map((s) => s.trim()).filter((b) => b && !b.startsWith("("));
    for (const b of localBranches) {
      if (exclude.has(b)) continue;
      if (knownBranches.has(b)) { waiting += 1; continue; }
      if (!releaseSha) break;
      const how = landedHow(b);
      if (!how) continue;
      const wt = byBranch.get(b);
      if (wt && how === "ancestor") {
        note(`worktree ${wt} is on ${b}, which has no commits beyond ${cfg.releaseBranch}: freshly cut, or its work already landed; if no session is using it, git worktree remove ${wt} then git branch -d ${b}`);
        continue;
      }
      const del = how === "ancestor" ? `git branch -d ${b} (nothing is lost: every commit is reachable from ${cfg.releaseBranch})` : `git branch -D ${b} (safe: every commit on it is patch-equivalent to one on ${cfg.releaseBranch})`;
      hygiene("merged-branch", `local branch ${b} has landed on ${cfg.releaseBranch} (${how}) and still exists${wt ? ` (checked out in ${wt})` : ""}`,
        wt ? `git worktree remove ${wt} from the trunk, then ${del}` : del);
    }
    const remoteSkip = new Set([`${cfg.remote}/${cfg.releaseBranch}`, `${cfg.remote}/HEAD`, ...(branch ? [`${cfg.remote}/${branch}`] : [])]);
    const remoteBranches = (git(["branch", "-r", "--format=%(refname:short)"], { allowFail: true }) ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
    for (const rb of remoteBranches) {
      if (remoteSkip.has(rb) || !rb.startsWith(`${cfg.remote}/`)) continue;
      const short = rb.slice(cfg.remote.length + 1);
      if (knownBranches.has(short)) { waiting += 1; continue; }
      if (deleting.has(short)) continue; // this push deletes it
      if (!releaseSha) break;
      const how = landedHow(rb);
      if (!how) continue;
      if (byBranch.has(short) && how === "ancestor") continue; // the note above covers the checked-out branch
      hygiene("merged-branch", `remote branch ${rb} has landed on ${cfg.releaseBranch} (${how}) and still exists`,
        `git push ${cfg.remote} --delete ${short} (its PR is merged, or it never diverged from ${cfg.releaseBranch})`);
    }
    if (waiting) note(`${waiting} landed branch(es) recorded in scripts/handoff/baseline.json wait for a founder decision`);
    if (branch && branch !== cfg.releaseBranch && releaseSha && head) {
      const how = landedHow("HEAD");
      if (how) note(`this branch (${branch}) has landed on ${cfg.releaseBranch} (${how}) or has no commits yet; once its PR is merged, the next session removes this worktree and deletes the branch from the trunk`);
    }
  }

  // ── resume surface ─────────────────────────────────────────────────────
  // Session mode only: a push is routine backup of work in progress, and the
  // record of that work (register or handoff) is owed when the session ends,
  // not on every push. The first pre-push version refused an incremental
  // code push for exactly that reason.
  if (mode === "session") {
    const registers = listRegisters(root, cfg);
    if (!registers.length) {
      fail("resume-surface", `no program register found under ${cfg.programsDir}/*/tracks.yaml`,
        "the register is the resume surface; restore docs/programs/ from main");
    } else {
      const YAML = await loadYaml();
      if (!YAML) {
        fail("gate-error", "the `yaml` package is not installed, so the program registers cannot be read", "npm ci at the repository root");
      } else {
        for (const rel of registers) {
          let doc;
          try { doc = YAML.parse(readFileSync(resolve(root, rel), "utf8")); } catch (error) {
            fail("resume-surface", `${rel} does not parse: ${error.message.split("\n")[0]}`, `fix the YAML, then npm run programs:check`);
            continue;
          }
          const tracks = Array.isArray(doc?.tracks) ? doc.tracks : [];
          for (const t of tracks.filter((x) => x && x.status === "active")) {
            const text = typeof t.next_action === "string" ? t.next_action.trim() : "";
            if (text.length < cfg.minNextAction) {
              fail("resume-surface", `${rel}: active track ${t.id ?? "?"} has no next_action`,
                `write the exact next action for ${t.id ?? "the active track"} in ${rel}, then npm run programs:check`);
            }
          }
        }
      }
    }

    const ranges = [];
    if (options.range) ranges.push(options.range);
    else if (options.since) ranges.push(`${options.since}..HEAD`);
    else if (options.pushRanges?.length) ranges.push(...options.pushRanges);
    else if (mode === "pre-push" && options.pushedRefs?.length) { /* a delete-only push carries no commits: nothing to judge */ }
    else if (branch && branch !== cfg.releaseBranch && releaseSha) ranges.push(`${releaseRef}...HEAD`);
    else {
      const upstream = git(["rev-parse", "--abbrev-ref", "@{upstream}"], { allowFail: true });
      if (upstream) ranges.push(`${upstream}..HEAD`);
    }
    const changed = new Set();
    for (const r of ranges) for (const f of diffNames(git, [r])) changed.add(f);
    if (mode === "session") for (const p of statusPaths(git)) changed.add(p);
    const code = [...changed].filter((f) => isCode(f, cfg.codePrefixes));
    const resume = [...changed].filter((f) => isResumeSurface(f, cfg));
    if (code.length && !resume.length) {
      fail("resume-surface", `code changed (${summarize(code)})${ranges.length ? ` in ${ranges.join(" ")}` : ""} but no program register or handoff file was updated`,
        `update the active track's next_action in ${cfg.programsDir}/<program>/tracks.yaml (then npm run programs:check), or write ${cfg.handoffPrefix}YYYY-MM-DD-<topic>.md starting with "Intent:" (then npm run context:generate in the same commit); commit that as the last commit of the session`);
    }
  }

  // ── release commit / inventory (pre-commit) ────────────────────────────
  if (mode === "pre-commit") {
    if (branch === cfg.releaseBranch && env[cfg.allowReleaseEnv] !== "1") {
      fail("release-commit", `committing directly on ${cfg.releaseBranch}, which deploys production`,
        `commit on a feature branch in a batch worktree and open a PR; a human sets ${cfg.allowReleaseEnv}=1 for a deliberate release action`);
    }
    const staged = options.stagedFiles ?? diffNames(git, ["--cached", "--diff-filter=ACMRD"]);
    const targets = options.inventoryTargets ?? (await loadInventoryTargets());
    if (targets) {
      const hits = staged.filter((f) => targets.some((t) => f === t || f.startsWith(`${t}/`)));
      if (hits.length) {
        // The checker is warning-only by contract until M4 (exit 0 with
        // findings); CI's context:test is what fails on them. Read its JSON
        // and treat any finding as a failure here, so the commit never exists.
        const check = options.inventoryCheck ?? (() => spawnSync(process.execPath, [resolve(root, "scripts/check-project-context.mjs"), "--json"], { cwd: root, encoding: "utf8" }));
        const run = check();
        let findings = null;
        try { findings = JSON.parse(run.stdout).findings ?? []; } catch { findings = null; }
        if (run.status !== 0 || findings === null || findings.length) {
          const detail = findings?.length
            ? findings.map((f) => `${f.code} ${f.path ?? ""}`.trim()).join("; ")
            : `${run.stdout ?? ""}${run.stderr ?? ""}`.trim().split("\n").slice(-3).join(" ");
          fail("inventory", `inventory targets staged (${summarize(hits)}) but the project context check reports: ${detail}`,
            "npm run context:generate, then stage its output in the same commit (the CI context:test rule)");
        }
      }
    }
  }

  // ── release push (pre-push) ────────────────────────────────────────────
  if (mode === "pre-push") {
    for (const ref of options.pushedRefs ?? []) {
      if (ref.remoteRef === `refs/heads/${cfg.releaseBranch}` && env[cfg.allowReleaseEnv] !== "1") {
        fail("release-push", `pushing ${ref.localRef} to ${cfg.releaseBranch}, which deploys production`,
          `${cfg.releaseBranch} changes only through reviewed PRs merged on GitHub; a human runs the push with ${cfg.allowReleaseEnv}=1 after explicit approval`);
      }
    }
  }

  return { ok: failures.length === 0, mode, worktree: toplevel, kind, branch, failures, warnings };
}

export function formatResult(result) {
  const lines = [];
  if (result.ok) {
    lines.push(`Handoff gate passed (${result.mode})${result.branch ? `: ${result.branch}` : ""}${result.kind ? ` in the ${result.kind} worktree` : ""}.`);
  } else {
    lines.push(`HANDOFF GATE FAILED (${result.mode}) — ${result.failures.length} thing(s) to fix before this session may end:`);
    for (const f of result.failures) lines.push(`- [${f.code}] ${f.message}`, `    fix: ${f.fix}`);
  }
  for (const w of result.warnings ?? []) lines.push(`  note: ${w}`);
  return lines.join("\n");
}

export function parseArgs(argv) {
  const opts = { mode: "session", json: false, write: false, positional: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--mode") opts.mode = next();
    else if (a === "--since") opts.since = next();
    else if (a === "--range") opts.range = next();
    else if (a === "--root") opts.root = next();
    else if (a === "--baseline") opts.baseline = next();
    else if (a === "--reason") opts.reason = next();
    else if (a === "--json") opts.json = true;
    else if (a === "--write") opts.write = true;
    else if (a === "--no-fetch") opts.fetch = false;
    else opts.positional.push(a);
  }
  return opts;
}

export function readPushRefs(stdinText) {
  return String(stdinText ?? "").split("\n").filter(Boolean).map((line) => {
    const [localRef, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
    return { localRef, localSha, remoteRef, remoteSha };
  });
}

export function pushRangesFor(refs, releaseBranch = DEFAULTS.releaseBranch, remote = DEFAULTS.remote) {
  const ranges = [];
  for (const r of refs) {
    if (!r.localSha || /^0+$/.test(r.localSha)) continue; // a branch deletion pushes nothing
    ranges.push(/^0+$/.test(r.remoteSha ?? "") ? `${remote}/${releaseBranch}...${r.localSha}` : `${r.remoteSha}..${r.localSha}`);
  }
  return ranges;
}

export async function baselineReport(options = {}) {
  const root = resolve(options.root ?? process.cwd());
  const git = makeGit(root);
  const file = options.baseline ?? resolve(here, "baseline.json");
  const current = loadBaseline(file);
  const result = await runChecks({ ...options, mode: "session" });
  const reason = options.reason ?? "inventoried; waits for a founder decision";
  const worktrees = result.failures
    .filter((f) => f.code === "worktree" && f.message.startsWith("worktree "))
    .map((f) => ({ path: f.message.replace(/^worktree /, "").replace(/ holds no batch branch.*$/, ""), reason }));
  const branches = result.failures
    .filter((f) => f.code === "merged-branch")
    .map((f) => ({ name: f.message.split(" ")[2].replace(new RegExp(`^${DEFAULTS.remote}/`), ""), reason }));
  const next = {
    canonicalWorktree: current.canonicalWorktree ?? git(["rev-parse", "--show-toplevel"]),
    recordedAt: new Date().toISOString().slice(0, 10),
    knownWorktrees: [...current.knownWorktrees, ...worktrees],
    knownBranches: [...current.knownBranches, ...branches],
  };
  if (options.write) writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  return { added: { worktrees, branches }, baseline: next, file };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.positional[0] === "baseline") {
    const report = await baselineReport(opts);
    console.log(`${opts.write ? "Recorded" : "Would record"} ${report.added.worktrees.length} worktree(s) and ${report.added.branches.length} merged branch(es) in ${report.file}`);
    for (const w of report.added.worktrees) console.log(`  worktree ${w.path}`);
    for (const b of report.added.branches) console.log(`  branch ${b.name}`);
    process.exit(0);
  }
  if (opts.mode === "pre-push") {
    let stdin = "";
    try { stdin = readFileSync(0, "utf8"); } catch { stdin = ""; }
    opts.pushedRefs = readPushRefs(stdin);
    opts.pushRanges = pushRangesFor(opts.pushedRefs);
  }
  const result = await runChecks(opts);
  console.log(opts.json ? JSON.stringify(result, null, 2) : formatResult(result));
  process.exit(result.ok ? 0 : 1);
}
