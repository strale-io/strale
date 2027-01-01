#!/usr/bin/env node
/**
 * Shadow comparison, report only; Notion remains the authority until the
 * M4 cutover.
 *
 * Prints the repo-native digest priorities (docs/company/DECISION-QUEUE.md),
 * the repo-native handoff activity (handoff/_general/from-code/*.md), and
 * the repo-native distribution surfaces
 * (docs/operations/distribution-registry.yaml), and, only when
 * NOTION_API_KEY is set, also loads the live Notion getPriorities() and
 * getDistributionSurfaces() results (apps/api/src/lib/daily-digest/fetch-notion.ts)
 * and prints a comparison for both.
 *
 * The workflow log is public, so this prints counts, ids, file names and
 * short hashes only, never a title: an entry that exists on one side is shown
 * as its titleKey(). To find it, run titleKey() over the titles you can see.
 *
 * This changes nothing: no Notion write, no production write, no exit code
 * other than 0. It is meant to be run daily by
 * .github/workflows/m3-digest-shadow.yml and locally by
 * `npm run digest:shadow`. See scripts/digest-repo-native-lib.mjs's header
 * for the full mapping and design notes.
 *
 * The Notion half needs TypeScript loaded (fetch-notion.ts imports
 * ./types.js under Node's ESM resolution, which needs a TS-aware loader).
 * Run this script with `npx tsx scripts/digest-shadow.mjs`, the same way
 * apps/api/scripts/*.ts entrypoints are run elsewhere in this repository,
 * so the dynamic import below resolves under tsx's loader. Loading it is
 * lazy and wrapped in a try, the way
 * apps/api/scripts/check-vendor-roster-drift.ts's printShadowComparison
 * lazily loads scripts/vendors-lib.mjs: any failure in the Notion half
 * prints one line and the rest of the report still prints.
 */
import { repoRootFrom, repoNativePriorities, recentHandoffActivity, comparePriorities } from "./digest-repo-native-lib.mjs";
import { repoNativeDistributionSurfaces, compareDistributionSurfaces } from "./distribution-lib.mjs";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";

const REPO_ROOT = repoRootFrom(import.meta.url);
const FETCH_NOTION_PATH = resolve(REPO_ROOT, "apps/api/src/lib/daily-digest/fetch-notion.ts");

/** Stands in for a title in the log: the same title always gives the same key. */
export function titleKey(title) {
  return createHash("sha256").update((title ?? "").trim().toLowerCase()).digest("hex").slice(0, 10);
}

/** An error's text can quote what it was reading, so only its type and HTTP status are shown. */
export function describeError(err) {
  const status = /\b[45]\d\d\b/.exec(err instanceof Error ? err.message : "")?.[0];
  return `${err instanceof Error ? err.name : typeof err}${status ? ` (HTTP ${status})` : ""}`;
}

function repoPriorityLines(priorities) {
  return [
    "-- Repo-native priorities (docs/company/DECISION-QUEUE.md) --\n",
    `decided entries in the last 14 days: ${priorities.unreviewedDecisions.length} (older: ${priorities.olderUnreviewedCount})`,
    ...priorities.unreviewedDecisions.map((d) => `  - [${d.id}] ${d.date}`),
    `your_call entries in the last 14 days: ${priorities.actionRequired.length} (older: ${priorities.olderActionRequiredCount})`,
    ...priorities.actionRequired.map((a) => `  - ${a.createdAt} ${titleKey(a.title)}`),
  ];
}

function handoffLines(activity) {
  return [
    "\n-- Repo-native handoff activity, last 14 days (handoff/_general/from-code/) --\n",
    ...(activity.length === 0 ? ["  none in the window."] : activity.map((h) => `  - ${h.date} ${h.file}`)),
  ];
}

function surfaceLines(surfaces) {
  const byStatus = new Map();
  for (const s of surfaces) byStatus.set(s.status, (byStatus.get(s.status) ?? 0) + 1);
  return [
    "\n-- Repo-native distribution surfaces (docs/operations/distribution-registry.yaml) --\n",
    `surfaces: ${surfaces.length}`,
    ...[...byStatus].map(([status, count]) => `  - ${status}: ${count}`),
  ];
}

function comparisonLines(title, comparison) {
  const side = (name, titles) =>
    titles.length > 0 ? [`    ${name} only: ${titles.length} (${titles.map(titleKey).join(", ")})`] : [];
  const differences = [...side("repo", comparison.repoOnly), ...side("notion", comparison.notionOnly)];
  return [
    `  ${title}: repo ${comparison.repoCount}, notion ${comparison.notionCount}`,
    ...(differences.length > 0 ? differences : ["    no disagreements by title."]),
  ];
}

/** The whole report as lines. `loadNotion` is null when there is no Notion key. */
export async function buildReport({ root, now, loadNotion }) {
  const repoPriorities = repoNativePriorities(root, { now });
  const repoSurfaces = repoNativeDistributionSurfaces(root);
  const lines = [
    "Shadow comparison, report only; Notion remains the authority until the M4 cutover.\n",
    ...repoPriorityLines(repoPriorities),
    ...handoffLines(recentHandoffActivity(root, { now, days: 14 })),
    ...surfaceLines(repoSurfaces),
  ];
  if (!loadNotion) return [...lines, "\nNOTION_API_KEY not set: skipping the Notion comparison half."];

  lines.push("\n-- Comparison against the live Notion digest priorities --\n");
  try {
    const notion = await loadNotion();
    const priorities = comparePriorities(repoPriorities, await notion.getPriorities());
    lines.push(...comparisonLines("unreviewed decisions", priorities.unreviewedDecisions));
    lines.push(...comparisonLines("action required", priorities.actionRequired));
    const surfaces = compareDistributionSurfaces(repoSurfaces, await notion.getDistributionSurfaces());
    lines.push(...comparisonLines("distribution surfaces", surfaces));
  } catch (err) {
    lines.push(`  Notion comparison unavailable: ${describeError(err)}`);
  }
  return lines;
}

// This CLI is report only and must always exit 0. It sets the exit code and
// lets Node exit on its own rather than calling process.exit(), which can cut
// off buffered stdout (on Windows it has crashed in libuv after printing).
// Anything unexpected that escapes the try block above still prints one line
// and the process still exits 0.
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = 0;
  buildReport({
    root: REPO_ROOT,
    now: new Date(),
    loadNotion: process.env.NOTION_API_KEY ? () => import(pathToFileURL(FETCH_NOTION_PATH).href) : null,
  })
    .then((lines) => console.log(lines.join("\n")))
    .catch((err) => console.log(`digest-shadow: unexpected error, reported and ignored: ${describeError(err)}`));
}
