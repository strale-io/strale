#!/usr/bin/env node
/**
 * Fails when a tool that is new on this branch does not meet the conditions of
 * Petter's standing approval (DEC-20261223-A, widened by DEC-20270101-A). See new-tools-lib.mjs.
 *
 *   node scripts/check-new-tools.mjs                 new tools only; what CI runs
 *   node scripts/check-new-tools.mjs --slug <slug>   one tool, new or not
 *   node scripts/check-new-tools.mjs --onboarding <slug,slug>
 *                                                    what the onboarding workflow runs before it touches the
 *                                                    database; skips tools older than this check
 *   node scripts/check-new-tools.mjs --all [--json]  count how every tool would do; never fails
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONDITIONS, checkPendingList, checkTool, loadContext, loadManifests, slugsAtBase, slugsBeforeGate, untracedRequests } from "./new-tools-lib.mjs";
import { parseSlugs } from "../.github/scripts/onboard-capability.mjs";
import { requireInputs } from "./require-inputs.mjs";

export async function run(root, args = []) {
  const flag = name => args.includes(name);
  const tools = requireInputs(loadManifests(root), "new-tools: manifests/*.yaml").map(t => ({ ...t, slug: t.manifest.slug }));
  const ctx = await loadContext(root);
  const lines = [];

  if (flag("--all") && !flag("--onboarding")) {
    const results = tools.map(tool => ({ slug: tool.slug, findings: checkTool(tool, ctx) }));
    const failing = pick => results.filter(r => r.findings.some(pick)).length;
    const codes = [...new Set(results.flatMap(r => r.findings.map(f => `${f.condition}.${f.code}`)))].sort();
    const counts = {
      tools: tools.length,
      meet_all: results.filter(r => !r.findings.length).length,
      fail_condition: Object.fromEntries(CONDITIONS.map(c => [c, failing(f => f.condition === c)])),
      fail_code: Object.fromEntries(codes.map(c => [c, failing(f => `${f.condition}.${f.code}` === c)])),
    };
    return { ok: true, lines: [JSON.stringify(flag("--json") ? { counts, results } : counts, null, 2)] };
  }

  const only = flag("--slug") ? args[args.indexOf("--slug") + 1] : undefined;
  const onboarding = flag("--onboarding") ? parseSlugs(args[args.indexOf("--onboarding") + 1] ?? "") : undefined;
  let selected;
  if (onboarding) {
    const older = slugsBeforeGate(root);
    selected = [];
    for (const slug of onboarding) {
      const tool = tools.find(t => t.slug === slug);
      if (!tool) return { ok: false, lines: [`FAIL no manifest has slug "${slug}"`] };
      // The pipeline opens manifests/<slug>.yaml, so that is the file that must be checked.
      if (tool.file !== `manifests/${slug}.yaml`) return { ok: false, lines: [`FAIL "${slug}" is in ${tool.file}; onboarding reads manifests/${slug}.yaml`] };
      if (older.has(slug)) lines.push(`skip ${slug}: older than this check`); else selected.push(tool);
    }
  } else if (only) selected = tools.filter(t => t.slug === only);
  else { const before = slugsAtBase(root); selected = tools.filter(t => !before.has(t.slug)); }
  if (only && !selected.length) return { ok: false, lines: [`FAIL no manifest has slug "${only}"`] };

  // An unrelated row in the pending list is for pull requests, not a reason to stop a run.
  const listProblems = onboarding ? [] : checkPendingList(ctx, new Set(tools.map(t => t.slug)));
  lines.push(...listProblems.map(p => `FAIL ${p}`));
  let failed = listProblems.length;
  for (const tool of selected) {
    // A released tool has left the pending list, and nothing here can tell that from a missing row.
    const findings = checkTool(tool, ctx).filter(f => !onboarding || f.code !== "PACKAGE_RELEASE");
    failed += findings.length;
    lines.push(`${findings.length ? "FAIL" : "ok  "} ${tool.slug}`);
    for (const f of findings) lines.push(`  ${f.condition} ${f.code}: ${f.detail}`);
    if (tool.manifest.upstream_note) {
      lines.push(`  for the reviewer, upstream_note (a page the caller names must go through the safe page reader, web-provider.ts or safe-fetch.ts; a host the caller names that is reached another way, or a page a search picked, needs Petter's yes): ${tool.manifest.upstream_note.trim()}`);
      lines.push(...untracedRequests(ctx.upstreams(tool.slug).open).map(where => `    ${where}`));
    }
    const { processes_personal_data: personal, gdpr_art_22_classification: art22 } = tool.manifest;
    if (personal) lines.push("  for the reviewer, personal data: company officers, public register entries, contact details a business publishes and details the customer sends are covered (DEC-20270101-A, number 3). Anything else about people needs Petter's yes");
    if (art22 && art22 !== "data_lookup") lines.push(`  needs Petter's yes: ${art22} output. Its classification, sanctions-type lists and bulk screening data are Petter's (DEC-20260428-B)`);
  }
  lines.push(`new-tools: ${selected.length} ${only || onboarding ? "checked" : "new"}, ${failed} problem${failed === 1 ? "" : "s"}${failed ? ". What each means: .claude/skills/onboard-capability/SKILL.md" : ""}`);
  return { ok: failed === 0, lines };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { ok, lines } = await run(resolve(dirname(fileURLToPath(import.meta.url)), ".."), process.argv.slice(2));
    console.log(lines.join("\n"));
    process.exitCode = ok ? 0 : 1;
  } catch (error) { console.error(`FAIL new-tools: ${error.message}`); process.exitCode = 1; }
}
