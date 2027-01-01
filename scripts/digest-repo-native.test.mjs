// Tests for the repo-native digest priority readers (T6 M3 batch 2,
// scripts/digest-repo-native-lib.mjs, scripts/digest-shadow.mjs,
// .github/workflows/m3-digest-shadow.yml). Every failure mode is planted
// in its own throwaway directory fixture and must fail there; the fixed
// counterpart must pass. Shadow mode: none of this changes what the
// production digest reads or renders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  parseDecisionQueue,
  repoNativePriorities,
  recentHandoffActivity,
  comparePriorities,
  repoRootFrom,
  DECISION_QUEUE_PATH,
  HANDOFF_DIR,
} from "./digest-repo-native-lib.mjs";

import { buildReport } from "./digest-shadow.mjs";
import { describeError, titleKey } from "./public-log.mjs";

const realRoot = repoRootFrom(import.meta.url);

// The real DECISION-QUEUE.md separates date text from a bold title with an
// em dash. Built here from a backslash-u-2014 escape, never typed as a
// literal character, so this test file (which quotes that shape in its
// fixtures) contains no em dash glyph of its own.
const EM = "\u2014";

function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const absolute = join(dir, rel);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content, "utf8");
  }
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeFixture() {
  return mkdtempSync(join(tmpdir(), "digest-repo-native-"));
}

// ── parseDecisionQueue: every entry shape in the real file ─────────────────

test("parseDecisionQueue: title present, raised+answered dates, owner with arrow", () => {
  const text = [
    "**DQ-30** · `answered` · owner Petter · raised 2026-09-02T22:15Z · answered 2026-09-03 " + EM + " **keep all five dormant vendor keys**",
    "*Answered:* body text follows.",
  ].join("\n");
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 1);
  assert.deepEqual(
    { id: entries[0].id, status: entries[0].status, owner: entries[0].owner, date: entries[0].date, title: entries[0].title },
    { id: "DQ-30", status: "answered", owner: "Petter", date: "2026-09-02", title: "keep all five dormant vendor keys" },
  );
});

test("parseDecisionQueue: owner with an arrow (owner changed hands)", () => {
  const text = "**DQ-29** · `resolved` · owner Petter → Claude · raised 2026-09-02T07:10Z · resolved 2026-09-02T21:30Z " + EM + " **two credential files were deleted**";
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].owner, "Petter → Claude");
  assert.equal(entries[0].date, "2026-09-02");
  assert.equal(entries[0].title, "two credential files were deleted");
});

test("parseDecisionQueue: your_call with 'no deadline' instead of a second date, title present", () => {
  const text = "**DQ-27** · `your_call` · owner Petter · raised 2026-08-30T07:00Z · no deadline " + EM + " **two settled production settings**";
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].status, "your_call");
  assert.equal(entries[0].date, "2026-08-30");
  assert.equal(entries[0].title, "two settled production settings");
});

test("parseDecisionQueue: no bold title -- falls back to the next non-empty line", () => {
  const text = [
    "**DQ-14** · `your_call` · owner Petter · raised 2026-08-18T07:00Z · no deadline",
    "",
    "Four small things only you can do. None of them block anything today.",
  ].join("\n");
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].title, "Four small things only you can do. None of them block anything today.");
});

test("parseDecisionQueue: plain date directly after owner (no 'raised'), title present", () => {
  const text = "**DQ-10** · `decided` · owner Claude · 2026-08-16 " + EM + " **a correction, not a reversal**";
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].date, "2026-08-16");
  assert.equal(entries[0].title, "a correction, not a reversal");
});

test("parseDecisionQueue: plain date, no title -- falls back to next non-empty line", () => {
  const text = [
    "**DQ-26** · `decided` · owner Claude · 2026-08-25",
    "Our quality system no longer assumes a failed call is our fault.",
  ].join("\n");
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].title, "Our quality system no longer assumes a failed call is our fault.");
});

test("parseDecisionQueue: unusual date-text prose still yields the first YYYY-MM-DD", () => {
  const text = [
    "**DQ-9** · `answered` · owner Petter · asked 2026-08-16, answered same day",
    "Do we describe Strale as an SEO/growth layer for agents? **Petter: no.**",
  ].join("\n");
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].date, "2026-08-16");
});

test("parseDecisionQueue: duplicated ids are kept as separate entries, distinguished by line", () => {
  const text = [
    "**DQ-21** · `answered` · owner Petter · raised 2026-08-27 · answered 2026-08-28 " + EM + " **we do not contact the card-paying customer**",
    "**DQ-21** · `decided` · owner Claude · 2026-08-23",
    "Agents that asked for a paid service by describing it were getting an error page instead of a price.",
  ].join("\n");
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].id, "DQ-21");
  assert.equal(entries[1].id, "DQ-21");
  assert.notEqual(entries[0].status, entries[1].status);
  assert.notEqual(entries[0].line, entries[1].line);
});

test("parseDecisionQueue: a line starting **DQ- without the backtick-status shape is left unparsed, not thrown on", () => {
  const text = "**DQ-5** · closed 2026-08-15 " + EM + " filed here by mistake. It was a task, not a decision.";
  const entries = parseDecisionQueue(text);
  assert.equal(entries.length, 0);
});

// ── parseDecisionQueue: error paths ─────────────────────────────────────────

test("parseDecisionQueue: throws naming the line when a backtick-status entry has no owner clause", () => {
  const text = "**DQ-99** · `decided` · someone forgot the owner keyword";
  assert.throws(() => parseDecisionQueue(text), /DQ-99/);
});

test("parseDecisionQueue: throws naming the line when the owner clause has no further date text", () => {
  const text = "**DQ-98** · `decided` · owner Claude";
  assert.throws(() => parseDecisionQueue(text), /DQ-98/);
});

test("parseDecisionQueue: throws on an unknown status", () => {
  const text = "**DQ-97** · `sideways` · owner Claude · 2026-08-01 " + EM + " **title**";
  assert.throws(() => parseDecisionQueue(text), /unknown decision queue status "sideways"/);
});

// ── repoNativePriorities: the 14-day split ──────────────────────────────────

test("repoNativePriorities: splits decided/your_call entries at the 14-day cutoff", () => {
  const dir = makeFixture();
  try {
    const text = [
      "**DQ-1** · `decided` · owner Claude · 2026-09-05 " + EM + " **recent decided**",
      "**DQ-2** · `decided` · owner Claude · 2026-08-20 " + EM + " **old decided**",
      "**DQ-3** · `your_call` · owner Petter · raised 2026-09-01 · no deadline " + EM + " **recent your_call**",
      "**DQ-4** · `your_call` · owner Petter · raised 2026-08-20 · no deadline " + EM + " **old your_call**",
      "**DQ-6** · `answered` · owner Petter · 2026-09-05 " + EM + " **not counted either way**",
    ].join("\n");
    writeFiles(dir, { [DECISION_QUEUE_PATH]: text });
    const now = new Date("2026-09-11T00:00:00Z");
    const priorities = repoNativePriorities(dir, { now });
    assert.equal(priorities.unreviewedDecisions.length, 1);
    assert.equal(priorities.unreviewedDecisions[0].title, "recent decided");
    assert.equal(priorities.olderUnreviewedCount, 1);
    assert.equal(priorities.actionRequired.length, 1);
    assert.equal(priorities.actionRequired[0].title, "recent your_call");
    assert.equal(priorities.olderActionRequiredCount, 1);
  } finally {
    cleanup(dir);
  }
});

// ── recentHandoffActivity: the window ───────────────────────────────────────

test("recentHandoffActivity: only files whose name starts with a date inside the window, with Intent when present", () => {
  const dir = makeFixture();
  try {
    writeFiles(dir, {
      [`${HANDOFF_DIR}/2026-09-10-inside-window.md`]: "Intent: do the thing.\n\nMore text.",
      [`${HANDOFF_DIR}/2026-08-01-outside-window.md`]: "Intent: too old to count.",
      [`${HANDOFF_DIR}/no-date-prefix.md`]: "Intent: never matched at all.",
      [`${HANDOFF_DIR}/2026-09-09-no-intent-line.md`]: "# Just a heading\n\nBody text, no Intent line.",
    });
    const now = new Date("2026-09-11T00:00:00Z");
    const activity = recentHandoffActivity(dir, { now, days: 14 });
    const byFile = Object.fromEntries(activity.map((a) => [a.file, a]));
    assert.equal(activity.length, 2);
    assert.equal(byFile["2026-09-10-inside-window.md"].intent, "do the thing.");
    assert.equal(byFile["2026-09-09-no-intent-line.md"].intent, null);
    assert.equal(byFile["2026-08-01-outside-window.md"], undefined);
    assert.equal(byFile["no-date-prefix.md"], undefined);
  } finally {
    cleanup(dir);
  }
});

test("recentHandoffActivity: returns [] rather than throwing when the directory does not exist", () => {
  const dir = makeFixture();
  try {
    const activity = recentHandoffActivity(dir, { now: new Date("2026-09-11") });
    assert.deepEqual(activity, []);
  } finally {
    cleanup(dir);
  }
});

// ── comparePriorities: data only, case-insensitive/trimmed title match ─────

test("comparePriorities: counts, and titles present on only one side, matched case-insensitively after trimming", () => {
  const repo = {
    unreviewedDecisions: [{ id: "DQ-1", title: "  Fix The Thing  ", date: "2026-09-05" }],
    actionRequired: [{ title: "needs a human", createdAt: "2026-09-05" }],
  };
  const notion = {
    unreviewedDecisions: [
      { id: "page1", title: "fix the thing", date: "2026-09-05" },
      { id: "page2", title: "notion-only decision", date: "2026-09-05" },
    ],
    actionRequired: [],
    olderUnreviewedCount: 0,
    olderActionRequiredCount: 0,
  };
  const comparison = comparePriorities(repo, notion);
  assert.equal(comparison.unreviewedDecisions.repoCount, 1);
  assert.equal(comparison.unreviewedDecisions.notionCount, 2);
  assert.deepEqual(comparison.unreviewedDecisions.repoOnly, []);
  assert.deepEqual(comparison.unreviewedDecisions.notionOnly, ["notion-only decision"]);
  assert.equal(comparison.actionRequired.repoCount, 1);
  assert.equal(comparison.actionRequired.notionCount, 0);
  assert.deepEqual(comparison.actionRequired.repoOnly, ["needs a human"]);
  assert.deepEqual(comparison.actionRequired.notionOnly, []);
});

// ── Reachability test (M3 change item 4) ────────────────────────────────────

// T6 M3 batch 5 replaced the bespoke workflow-parsing assertion that used to
// live here with the generic scheduled-mechanism reachability check
// (config/scheduled-mechanisms.yaml, scripts/scheduled-reachability-lib.mjs,
// npm run scheduled:check). That check already parses every
// .github/workflows/*.yml with the `yaml` package and proves the
// m3-digest-shadow-comparison entry's workflow, schedule, step, script and
// secret all resolve correctly (scripts/scheduled-reachability.test.mjs has
// the planted-failure coverage). This test only needs to confirm the entry
// exists in the register, since the generic check now proves the wiring.
//
// Review round 1 (this PR) found the original MECHANISM_SECRET_MISMATCH
// compared bare secret-name lists, which could not catch a step reading the
// same secret into a renamed environment variable -- exactly the shape this
// entry has (NOTION_TOKEN read into the digest code's own NOTION_API_KEY
// variable name). `secrets` is now a map of environment variable name to
// secret name and the check compares both, so this entry's own wiring is
// what proves the fix restores that coverage.
test("config/scheduled-mechanisms.yaml declares the m3-digest-shadow-comparison entry", () => {
  const registerPath = join(realRoot, "config/scheduled-mechanisms.yaml");
  const register = parseYaml(readFileSync(registerPath, "utf8"));
  const entry = (register.mechanisms ?? []).find((m) => m.id === "m3-digest-shadow-comparison");
  assert.ok(entry, "expected an entry named m3-digest-shadow-comparison in config/scheduled-mechanisms.yaml");
  assert.equal(entry.workflow, ".github/workflows/m3-digest-shadow.yml");
  assert.equal(entry.runs, "scripts/digest-shadow.mjs");
});

test("lines under ## NOTICES change neither the digest nor the dashboard's list", () => {
  const dq = "**DQ-7** · `your_call` · owner Petter · raised 2027-01-01 " + EM + " **a question**\nBody.\n\n";
  const before = `# Queue\n\n## OPEN\n\n${dq}## DECIDED\n\nNone.\n`;
  const after = `${before}\n## NOTICES\n\nHow it works.\n\n**N-1** · \`no objection\` · source: a.example.org · public, not about people · ends 2027-01-05 21:00 Stockholm time · terms: https://a.example.org/about says nothing about reuse\n`;
  assert.equal(parseDecisionQueue(before).length, 1);
  assert.deepEqual(parseDecisionQueue(after), parseDecisionQueue(before));
  // apps/api/scripts/ceo-dashboard.ts opens the database when loaded, so its one line is read and run here.
  const line = readFileSync(join(realRoot, "apps/api/scripts/ceo-dashboard.ts"), "utf8").match(/const open = (dq\.split\(.*);\n/);
  assert.ok(line, "ceo-dashboard.ts no longer cuts out ## OPEN the way this test knows");
  const open = new Function("dq", `return ${line[1]};`);
  assert.ok(open(before).includes("DQ-7"));
  assert.equal(open(after), open(before));
});

// ── Real-repo test ───────────────────────────────────────────────────────────

test("parseDecisionQueue parses the live DECISION-QUEUE.md without error", () => {
  const text = readFileSync(join(realRoot, DECISION_QUEUE_PATH), "utf8");
  const entries = parseDecisionQueue(text);
  assert.ok(entries.length > 0, "expected at least one parsed entry from the live file");
  for (const e of entries) {
    assert.match(e.id, /^DQ-\d+$/);
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("repoNativePriorities runs against the live repository without error", () => {
  const priorities = repoNativePriorities(realRoot, { now: new Date() });
  assert.ok(Array.isArray(priorities.unreviewedDecisions));
  assert.ok(Array.isArray(priorities.actionRequired));
  assert.equal(typeof priorities.olderUnreviewedCount, "number");
  assert.equal(typeof priorities.olderActionRequiredCount, "number");
});

test("recentHandoffActivity runs against the live repository without error", () => {
  const activity = recentHandoffActivity(realRoot, { now: new Date(), days: 14 });
  assert.ok(Array.isArray(activity));
  for (const a of activity) {
    assert.match(a.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(typeof a.file, "string");
  }
});

// ── The printed report: its workflow log is public ─────────────────────────

const plantedTitles = ["Reply to Jane Roe <jane.roe@example.com>", "Quokka Zephyr"];
const plantedNotion = async () => ({
  getPriorities: async () => ({
    unreviewedDecisions: [{ title: plantedTitles[0] }],
    actionRequired: [{ title: plantedTitles[0], createdAt: "2026-01-01" }],
  }),
  getDistributionSurfaces: async () => [{ name: plantedTitles[1], status: "live" }],
});

test("digest shadow report: shows counts and keys, never a title from either side", async () => {
  const now = new Date();
  const report = (await buildReport({ root: realRoot, now, loadNotion: plantedNotion })).join("\n");
  assert.match(report, /notion only: 1 \(/);
  for (const title of plantedTitles) {
    assert.ok(report.includes(titleKey(title)), "the entry is still identifiable by its key");
  }
  for (const word of ["Jane", "jane.roe", "Quokka", "Zephyr"]) assert.ok(!report.includes(word));
  const repo = repoNativePriorities(realRoot, { now });
  for (const { title } of [...repo.unreviewedDecisions, ...repo.actionRequired]) {
    if (title) assert.ok(!report.includes(title), "a repo title was printed");
  }
});

test("digest shadow report: a failed Notion read shows the error type and status, not its text", async () => {
  const loadNotion = async () => ({
    getPriorities: async () => {
      throw new TypeError(`Notion API 404 for "${plantedTitles[0]}"`);
    },
  });
  const report = (await buildReport({ root: realRoot, now: new Date(), loadNotion })).join("\n");
  assert.match(report, /Notion comparison unavailable: TypeError \(HTTP 404\)/);
  assert.ok(!report.includes("jane.roe"));
  assert.equal(describeError("jane.roe@example.com"), "string");
});

test("digest shadow report: without a Notion key it prints the repo half and says so", async () => {
  const report = (await buildReport({ root: realRoot, now: new Date(), loadNotion: null })).join("\n");
  assert.match(report, /skipping the Notion comparison half/);
});
