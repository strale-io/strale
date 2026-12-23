#!/usr/bin/env node
/**
 * Fails when a tool that is new on this branch does not meet the conditions of
 * Petter's standing approval (DEC-20261223-A). See new-tools-lib.mjs.
 *
 *   node scripts/check-new-tools.mjs                 new tools only; what CI runs
 *   node scripts/check-new-tools.mjs --slug <slug>   one tool, new or not
 *   node scripts/check-new-tools.mjs --all [--json]  count how every tool would do; never fails
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONDITIONS, checkPendingList, checkTool, loadContext, loadManifests, slugsAtBase } from "./new-tools-lib.mjs";
import { requireInputs } from "./require-inputs.mjs";

export async function run(root, args = []) {
  const flag = name => args.includes(name);
  const tools = requireInputs(loadManifests(root), "new-tools: manifests/*.yaml").map(t => ({ ...t, slug: t.manifest.slug }));
  const ctx = await loadContext(root);
  const lines = [];

  if (flag("--all")) {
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
  let selected;
  if (only) selected = tools.filter(t => t.slug === only);
  else { const before = slugsAtBase(root); selected = tools.filter(t => !before.has(t.slug)); }
  if (only && !selected.length) return { ok: false, lines: [`FAIL no manifest has slug "${only}"`] };

  const listProblems = checkPendingList(ctx, new Set(tools.map(t => t.slug)));
  lines.push(...listProblems.map(p => `FAIL ${p}`));
  let failed = listProblems.length;
  for (const tool of selected) {
    const findings = checkTool(tool, ctx);
    failed += findings.length;
    lines.push(`${findings.length ? "FAIL" : "ok  "} ${tool.slug}`);
    for (const f of findings) lines.push(`  ${f.condition} ${f.code}: ${f.detail}`);
    if (tool.manifest.gdpr_art_22_classification && tool.manifest.gdpr_art_22_classification !== "data_lookup") {
      lines.push(`  note: ${tool.manifest.gdpr_art_22_classification} output. Sanctions-type lists and bulk screening data still need Petter's own yes (DEC-20260428-B)`);
    }
  }
  lines.push(`new-tools: ${selected.length} ${only ? "checked" : "new"}, ${failed} problem${failed === 1 ? "" : "s"}${failed ? ". What each means: .claude/skills/onboard-capability/SKILL.md" : ""}`);
  return { ok: failed === 0, lines };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { ok, lines } = await run(resolve(dirname(fileURLToPath(import.meta.url)), ".."), process.argv.slice(2));
    console.log(lines.join("\n"));
    process.exitCode = ok ? 0 : 1;
  } catch (error) { console.error(`FAIL new-tools: ${error.message}`); process.exitCode = 1; }
}
