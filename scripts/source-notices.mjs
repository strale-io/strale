/**
 * May a source whose terms say nothing be used after a notice? (DEC-20270101-A, number 2)
 *
 * Petter allows it for a public source that is not about people, once a notice has stood for 72
 * hours without an objection. The notice is one line under `## NOTICES` in the decision queue:
 *
 *   **N-<number>** · `no objection` · source: <host>, <host> · public, not about people ·
 *     ends <YYYY-MM-DD HH:MM> Stockholm time · terms: <what they say>        (all on one line)
 *
 * Anything this file cannot read, or cannot find, is a no. It never turns "the terms forbid it"
 * into a yes: only a record that says `resale: "silent"` is asked about here.
 *
 * What it cannot see: whether Petter was also told in chat, and whether the terms really are
 * silent. The reviewer checks both.
 */
import { execFileSync } from "node:child_process";
import { parse as parseYaml } from "yaml";

export const QUEUE = "docs/company/DECISION-QUEUE.md";
export const NOTICE_HOURS = 72;
export const NOTICE_FORMAT = "**N-<number>** · `no objection` · source: <host>, <host> · public, not about people · ends <YYYY-MM-DD HH:MM> Stockholm time · terms: <what they say>";

const LINE = /^\*\*(N-\d+)\*\* · `no objection` · source: ([a-z0-9.-]+(?:, [a-z0-9.-]+)*) · public, not about people · ends (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) Stockholm time · terms: (\S.{19,})$/;
/** Words that mean somebody answered, wherever they stand on the line. */
const ANSWERED = /\b(?:object\w*|question\w*|stop\w*|petter\w*|DQ-\d+)/i;

const inStockholm = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
/** "2027-01-05 21:00" in Stockholm as a Date. Undefined for a time that does not exist; the later one where the clock shows it twice. */
export function stockholmTime(text) {
  const asUtc = Date.parse(`${text.replace(" ", "T")}:00Z`);
  if (!Number.isFinite(asUtc)) return undefined;
  return [1, 2].map(hours => new Date(asUtc - hours * 3_600_000)).find(at => inStockholm.format(at) === text);
}

/** The text between a `## ` heading and the next one. Undefined unless the heading stands there exactly once. */
function section(queue, heading) {
  const lines = queue.split(/\r?\n/);
  const at = lines.indexOf(heading);
  if (at < 0 || lines.indexOf(heading, at + 1) >= 0) return undefined;
  const end = lines.findIndex((line, i) => i > at && line.startsWith("## "));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

/** The one line for a notice, with a blank line or another notice after it. */
function noticeLine(queue, id) {
  const all = queue.split(/\r?\n/).filter(line => line.includes(`**${id}**`));
  const notices = section(queue, "## NOTICES") ?? [];
  const at = notices.findIndex(line => line.startsWith(`**${id}**`));
  const next = notices[at + 1] ?? "";
  return all.length === 1 && at >= 0 && (!next.trim() || /^\*\*N-\d+\*\*/.test(next)) ? notices[at] : undefined;
}

/**
 * The queue as it stood on main 72 hours ago, and after each change since. Throws when Git cannot
 * say. Times are those of the commits on main, so a date written in the line proves nothing alone.
 */
export function queueOnMain(root, now = new Date(), baseRef = "origin/main") {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
  const base = git("merge-base", baseRef, "HEAD").trim();
  const cutoff = now.getTime() / 1000 - NOTICE_HOURS * 3600;
  const commits = git("log", "--first-parent", "--format=%H %ct", base).trim().split("\n").map(line => line.split(" "));
  const before = commits.findIndex(([, time]) => Number(time) <= cutoff);
  if (before < 0) throw new Error(`the history of ${baseRef} here does not reach ${NOTICE_HOURS} hours back`);
  const changed = new Set(git("log", "--first-parent", "-m", "--format=%H", base, "--", QUEUE).trim().split("\n"));
  return commits.slice(0, before + 1).filter(([hash], i) => i === before || changed.has(hash)).map(([hash]) => git("show", `${hash}:${QUEUE}`));
}

/**
 * Why this record may not be used on its notice; empty when it may.
 * `read(path)` gives a file of the branch, `onMain()` what queueOnMain returns, `register` every terms record.
 */
export function noticeProblems(record, { read, onMain, register, now = new Date() }) {
  const problems = [];
  const hosts = record.hosts ?? [];
  if (record.resale !== "silent") return [`resale is "${record.resale}", and a notice covers only terms that say nothing`];
  if (!/^N-\d+$/.test(record.notice ?? "")) return ["no notice: add the number of its line under ## NOTICES, as notice: \"N-<number>\""];
  if (record.public_source !== true || record.about_people !== false) problems.push("a notice covers only a source recorded as public_source: true and about_people: false");
  if (!hosts.length) problems.push("the record names no host");
  const other = register.find(r => r !== record && !["permitted", "silent"].includes(r.resale) && r.hosts.some(h => hosts.includes(h)));
  if (other) problems.push(`the record "${other.vendor}" for the same host says resale is "${other.resale}"`);

  for (const slug of record.capabilities ?? []) {
    let tool;
    try { tool = parseYaml(read(`manifests/${slug}.yaml`)); } catch { /* reported below */ }
    const output = tool?.gdpr_art_22_classification ?? "data_lookup";
    if (tool?.processes_personal_data !== false || [tool.personal_data_categories ?? []].flat().length || output !== "data_lookup") {
      problems.push(`manifests/${slug}.yaml does not say that the tool has no personal data and is a plain lookup`);
    }
  }

  let queue;
  try { queue = read(QUEUE); } catch { return [...problems, `${QUEUE} cannot be read`]; }
  const line = noticeLine(queue, record.notice);
  if (!line) return [...problems, `${record.notice} is not one line of its own under ## NOTICES in ${QUEUE}`];
  const parts = LINE.exec(line);
  if (!parts) return [...problems, `${record.notice} is not in the format ${NOTICE_FORMAT}`];
  const [, , named, ends, terms] = parts;
  const missing = hosts.filter(host => !named.split(", ").includes(host));
  if (missing.length) problems.push(`${record.notice} does not name ${missing.join(", ")}`);
  if (ANSWERED.test(terms)) problems.push(`${record.notice} mentions an answer, a question or a queue entry. Settle it first, and describe the terms in other words`);
  const end = stockholmTime(ends);
  if (!end) problems.push(`${record.notice}: "${ends}" is not a time in Stockholm`);
  else if (end > now) problems.push(`${record.notice} runs until ${ends} Stockholm time`);

  const open = section(queue, "## OPEN")?.join("\n").toLowerCase();
  const waiting = [...hosts, record.vendor, ...(record.decision_ref?.match(/\bDQ-\d+\b/g) ?? []).map(id => `**${id}**`)].filter(Boolean);
  if (open === undefined) problems.push(`${QUEUE} has no readable ## OPEN section`);
  else for (const what of waiting) if (open.includes(what.toLowerCase())) problems.push(`an entry under ## OPEN is about ${what}, and what waits there stays Petter's`);

  let texts;
  try { texts = onMain(); } catch (error) { return [...problems, `cannot tell how long ${record.notice} has stood on main: ${error.message.split("\n")[0]}`]; }
  if (!texts.length || texts.some(text => noticeLine(text, record.notice) !== line)) {
    problems.push(`${record.notice} has not stood on main, word for word, for ${NOTICE_HOURS} hours`);
  }
  return problems;
}
