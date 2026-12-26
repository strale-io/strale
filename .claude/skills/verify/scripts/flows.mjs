// SYNCED FROM wow-core skills/verify/scripts: edit there.
//
// Which customer flows does this change touch, and does the PR's receipt cover them? Part of the `verify` skill.
//
//   node flows.mjs plan  [--base origin/main] [--root .]
//   node flows.mjs check (--pr <n> [--repo owner/name] | --body-file <file>) [--base origin/main] [--root .]
//
// `plan` reads the Flows table in docs/VERIFY.md, matches the path globs (in backticks) in its "Runs when" column against
// the changed files, uncommitted ones included, and prints the flows to run and a receipt to fill in.
// `check` reads the PR body and says what the receipt leaves out. It reads what was written, not whether it is true.
// Exit: 0 fine, 1 the receipt is incomplete or a flow failed, 2 could not run.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Tests never touch a flow, whatever a glob says. The other files are ones no customer meets unless a flow's glob names them.
const TESTS = ["**/*.test.*", "**/*.spec.*", "**/__tests__/**", "**/e2e/**"];
const INTERNAL = [...TESTS, "docs/**", "*.md", "tasks/**", "handoff/**", "reports/**", "archive/**", "scripts/**", "tools/**", ".claude/**", ".agents/**", ".github/**"];

/** `**` crosses folders, `*` and `?` stay inside one, `{a,b}` is a choice; everything else is literal. */
export function globToRegExp(glob) {
  let re = "", depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (glob.startsWith("**/", i)) { re += "(?:.*/)?"; i += 2; }
    else if (glob.startsWith("**", i)) { re += ".*"; i++; }
    else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "{") { re += "(?:"; depth++; }
    else if (c === "}" && depth) { re += ")"; depth--; }
    else if (c === "," && depth) re += "|";
    else re += c.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
const matchesAny = (path, globs) => globs.some((g) => globToRegExp(g).test(path));

/** A Markdown table row's cells; a `|` inside backticks or after a backslash is text. */
function cells(line) {
  const out = [""];
  let code = false;
  const row = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < row.length; i++) {
    if (row[i] === "\\" && row[i + 1] === "|") { out[out.length - 1] += "|"; i++; }
    else if (row[i] === "|" && !code) out.push("");
    else { if (row[i] === "`") code = !code; out[out.length - 1] += row[i]; }
  }
  return out.map((c) => c.trim());
}

/** The flows in docs/VERIFY.md: [{ name, globs }]. A flow without globs has to be judged by whoever reads it. */
export function parseFlows(markdown) {
  const section = markdown.replace(/\r\n/g, "\n").split(/^## /m).find((s) => /^Flows\s*$/m.test(s.split("\n")[0]));
  if (!section) throw new Error('docs/VERIFY.md has no "## Flows" section');
  const rows = section.split("\n").filter((l) => l.trim().startsWith("|")).map(cells);
  const head = rows.findIndex((r) => r[0].toLowerCase() === "flow");
  const when = head < 0 ? -1 : rows[head].findIndex((c) => c.toLowerCase() === "runs when");
  if (when < 0) throw new Error('the Flows table needs the columns "Flow" and "Runs when"');
  return rows.slice(head + 2).map((r) => ({
    name: r[0].replace(/`/g, ""),
    globs: [...(r[when] ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((g) => /[/*]/.test(g)),
  })).filter((f) => f.name);
}

export function planFlows(flows, changed) {
  const hit = flows.map((f) => ({ ...f, files: changed.filter((p) => matchesAny(p, f.globs) && !matchesAny(p, TESTS)) }));
  return {
    run: hit.filter((f) => f.files.length),
    judge: hit.filter((f) => !f.globs.length).map((f) => f.name),
    uncovered: changed.filter((p) => !matchesAny(p, INTERNAL) && !hit.some((f) => f.files.includes(p))),
  };
}

// Only what `skeleton` prints; an honest receipt may hold "<id>" or "<b>" of its own.
const PLACEHOLDER = /<(?:how it was started|none, or which service|the new thing itself|pass \| fail|steps and input|the value or text|flow>|input>|what happened|this change \| older|the last line pages|where, if the look|what, and why|one line)/i;
const words = (s) => s.replace(/[^\p{L}\p{N}]/gu, "");

/** What is wrong with the receipt in a PR body. `sinceReceipt(sha)` gives the files changed after that commit, or null. */
export function checkReceipt(body, plan, head, sinceReceipt = () => null) {
  const problems = [], notes = [];
  const text = body.replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "").replace(/\*\*|(?<!`)`(?!`)/g, "");
  const needed = plan.run.map((f) => f.name);
  const uncovered = new Set(plan.uncovered);
  if (plan.judge.length) notes.push(`flows without path globs, not checked here: ${plan.judge.join(", ")}`);
  const done = () => {
    if (uncovered.size) notes.push(`matched by no flow, so not checked here: ${few([...uncovered])}`);
    return { problems, notes, blocked };
  };
  let blocked = [];
  const nothing = /^\W*verify:\s*nothing a customer meets\b(.*)$/im.exec(text);
  const stamp = /^\W*verify:\s*(?:commit\s+)?\[?([0-9a-f]{7,40})\b/im.exec(text);
  if (!stamp) {
    const missed = needed.filter((n) => !nothing?.[1].toLowerCase().includes(n.toLowerCase()));
    if (!nothing) problems.push('no receipt: the body has neither "Verify: <commit>" nor "Verify: nothing a customer meets"');
    else if (words(nothing[1]).length < 10) problems.push('"nothing a customer meets" needs a reason');
    else if (missed.length) problems.push(`the body says nothing a customer meets, but the change touches ${missed.join(", ")}: run them, or name them in that line with the reason`);
    return done();
  }
  const sha = stamp[1].toLowerCase();
  let stale = [];
  if (!head.startsWith(sha)) {
    const files = sinceReceipt(sha);
    if (files === null) problems.push(`the receipt is for ${sha}, which is not an earlier commit of this branch`);
    else stale = planFlows(plan.flows, files).run.map((f) => f.name);
  }
  // The receipt ends at the next heading or code fence. A line belongs to the flow line above it.
  const block = text.slice(stamp.index).split(/\n(?=#{1,6} |```)/)[0];
  if (PLACEHOLDER.test(block)) problems.push(`the printed receipt is not filled in: "${PLACEHOLDER.exec(block)[0]} …"`);
  const lines = [], known = new Set(plan.flows.map((f) => f.name.toLowerCase()));
  // "quote (desktop, 390 px)" is the flow "quote", unless a flow has the whole name.
  const flowOf = (s) => (known.has(s.toLowerCase()) ? s : s.replace(/\s*\([^)]*\)$/, "")).toLowerCase();
  let broke = "", under = "flow";
  for (const row of block.split("\n").slice(1)) {
    const m = /^\s*[-*]\s+(.+?)\s*:\s*[^\p{L}\p{N}]*(pass|fail|blocked)(?:ed)?\b(.*)$/iu.exec(row);
    const aside = /^\s*[-*]\s+(pages|not verified)\b/i.test(row), nested = under !== "flow" && /^\s+\S/.test(row);
    if (/tried to break:/i.test(row)) { broke += row.replace(/.*tried to break:/i, ""); under = "break"; }
    // A listed flow, or anything that failed, counts wherever it stands; other rows depend on the line they are under.
    else if (m && !/\b(did|saw)\b/i.test(m[1]) && (known.has(flowOf(m[1])) || (/fail/i.test(m[2]) && !/^not verified/i.test(m[1])) || !(aside || nested))) { under = "flow"; lines.push({ flow: flowOf(m[1]), result: m[2].toLowerCase(), rest: m[3] }); }
    else if (aside) under = "aside";
    else if (nested) broke += under === "break" ? row : "";
    else if (lines.length && under !== "aside") lines.at(-1).rest += `\n${row}`;
  }
  const said = (rest, what) => words(new RegExp(`\\b${what}:([\\s\\S]*?)(?=\\b(?:did|saw):|$)`, "i").exec(rest)?.[1] ?? "");
  const full = (l) => said(l.rest, "did") && said(l.rest, "saw");
  for (const name of needed) {
    if (!lines.some((l) => l.flow === name.toLowerCase())) problems.push(`${name}: touched by the change, no line in the receipt`);
    else if (stale.includes(name)) problems.push(`${name}: files it depends on changed after ${sha}; run it again`);
  }
  // A line that names no listed flow is the new thing itself, or somebody's "lint: pass"; one of them has to say something.
  if (!lines.some((l) => known.has(l.flow) || l.result !== "pass" || full(l))) problems.push('no line of the form "- <flow>: pass | fail | blocked. Did: … Saw: …"');
  for (const l of lines) {
    if (l.result === "fail") problems.push(`${l.flow}: failed`);
    if (l.result === "pass" && known.has(l.flow) && !full(l)) problems.push(`${l.flow}: a pass says what you did ("Did: …") and the text or value you saw ("Saw: …")`);
    if (l.result === "pass" && /\b(?:read|checked|seen|verified) in code\b|\(in code\)|saw:\s*in code\b/i.test(l.rest)) problems.push(`${l.flow}: read in code is blocked, not pass`);
    if (l.result === "blocked") {
      blocked.push(l.flow);
      if (words(l.rest).length < 10) problems.push(`${l.flow}: blocked by what?`);
    }
  }
  if (lines.some((l) => l.result === "pass" && full(l)) && words(broke).length < 8) problems.push('nothing after "tried to break:", or no such line');
  return done();
}
const few = (a) => a.slice(0, 4).join(", ") + (a.length > 4 ? ` and ${a.length - 4} more` : "");

export function skeleton(plan, head) {
  const flows = plan.run.length ? plan.run.map((f) => f.name) : ["<the new thing itself>"];
  return [
    `Verify: ${head.slice(0, 12)}, <how it was started>. Stand-ins: <none, or which service>`,
    ...flows.map((f) => `- ${f}: <pass | fail | blocked>. Did: <steps and input>. Saw: <the value or text on screen>.`),
    "- <flow>, tried to break: <input> -> <what happened> (<this change | older>)",
    "- Pages: <the last line pages.mjs printed>. Screenshots: <where, if the look matters>",
    "- Not verified: <what, and why; or nothing>. Remaining risk: <one line>",
  ].join("\n");
}

function main(argv) {
  const [command, ...rest] = argv;
  const opt = { base: "origin/main", root: process.cwd() };
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].replace(/^--/, "");
    if (!["base", "root", "pr", "repo", "body-file"].includes(name) || rest[i + 1] === undefined) throw new Error(`unknown or empty option ${rest[i]}`);
    opt[name] = rest[i + 1];
  }
  if (!["plan", "check"].includes(command)) throw new Error("usage: flows.mjs plan | check (--pr <n> | --body-file <file>)");
  const git = (...a) => execFileSync("git", ["-C", opt.root, "-c", "core.quotepath=off", ...a], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  const list = (s) => s.split("\n").filter(Boolean);
  const file = join(opt.root, "docs/VERIFY.md");
  if (!existsSync(file)) throw new Error("no docs/VERIFY.md here: pick the flows from the brief and the diff, and say so in the receipt");
  const flows = parseFlows(readFileSync(file, "utf8"));
  const head = git("rev-parse", "HEAD").trim();
  const changed = [...new Set([
    ...list(git("diff", "--name-only", "--no-renames", `${opt.base}...HEAD`)),
    ...(command === "plan" ? [...list(git("diff", "--name-only", "--no-renames", "HEAD")), ...list(git("ls-files", "--others", "--exclude-standard"))] : []),
  ])];
  const plan = { ...planFlows(flows, changed), flows };
  if (command === "plan") {
    console.log(`${changed.length} changed files against ${opt.base}.`);
    console.log(plan.run.length ? "Run these flows, after the new thing itself:" : "No listed flow matches.");
    for (const f of plan.run) console.log(`  ${f.name}  (${few(f.files)})`);
    if (plan.judge.length) console.log(`No path globs, judge by hand: ${plan.judge.join(", ")}`);
    const tracked = list(git("ls-files"));
    const dead = flows.flatMap((f) => f.globs.filter((g) => !tracked.some((p) => globToRegExp(g).test(p))).map((g) => `${f.name} \`${g}\``));
    if (dead.length) console.log(`Globs in docs/VERIFY.md that match no file, correct them: ${dead.join(", ")}`);
    if (plan.uncovered.length) console.log(`Matched by no flow (does a customer meet these?): ${few(plan.uncovered)}`);
    console.log(`\nReceipt for the PR body:\n\n${skeleton(plan, head)}`);
    return 0;
  }
  let body, prHead = head;
  if (opt["body-file"]) body = readFileSync(opt["body-file"], "utf8");
  else if (/^\d+$/.test(opt.pr ?? "")) {
    const repo = opt.repo ?? /github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/.exec(git("remote", "get-url", "origin"))?.[1];
    const pr = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/pulls/${opt.pr}`], { encoding: "utf8", maxBuffer: 1 << 26 }));
    body = pr.body ?? "";
    prHead = pr.head.sha;
    if (prHead !== head) throw new Error(`the PR's head is ${prHead.slice(0, 12)} and this checkout is at ${head.slice(0, 12)}: check out the PR first`);
  } else throw new Error("check needs --pr <n> or --body-file <file>");
  const since = (sha) => {
    try { git("merge-base", "--is-ancestor", sha, "HEAD"); return list(git("diff", "--name-only", "--no-renames", sha, "HEAD")); } catch { return null; }
  };
  const { problems, notes, blocked } = checkReceipt(body, plan, prHead, since);
  for (const n of notes) console.log(`note: ${n}`);
  for (const p of problems) console.log(`missing: ${p}`);
  if (problems.length) console.log(`receipt: not complete (${problems.length})`);
  else if (blocked.length) console.log(`receipt: filled in, but nobody has seen ${blocked.join(", ")} work. Not ready if the change is to UI, routing, middleware or sign-in.`);
  else console.log("receipt: filled in. Whether it is true is for the reviewer.");
  return problems.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`flows: ${String(e.stderr || e.message).trim()}`); process.exitCode = 2; }
}
