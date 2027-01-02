/**
 * May a source whose terms say nothing be used after a notice? (DEC-20270101-A, number 2)
 *
 * Petter allows it for a public source that is not about people, and since DEC-20270102-D for data
 * from an official register that names people, once a notice has stood for 72 hours without an
 * objection. The notice is one line under `## NOTICES` in the decision queue:
 *
 *   **N-<number>** · `no objection` · source: <host>, <host> · public, not about people ·
 *     ends <YYYY-MM-DD HH:MM> Stockholm time · terms: <terms_url> says nothing about reuse
 *     (all on one line; for an official register that names people, write "public, official register
 *     that names people" where this says "public, not about people")
 *
 * The line has no free text, so an answer cannot hide in it, and it counts only while nothing else
 * in the file mentions its number. Anything this file cannot read, or cannot find, is a no. It never
 * turns "the terms forbid it" into a yes: only a record that says `resale: "silent"` is asked about
 * here, and silentProblems() holds which records may start to say that.
 *
 * What it cannot see: whether Petter was also told in chat, whether the terms really are silent, and
 * an objection outside ## OPEN and ## NOTICES that leaves out the number. The reviewer checks them.
 */
import { execFileSync } from "node:child_process";
import { parse as parseYaml } from "yaml";

export const QUEUE = "docs/company/DECISION-QUEUE.md";
export const NOTICE_HOURS = 72;
export const NOTICE_FORMAT = "**N-<number>** · `no objection` · source: <host>, <host> · public, not about people · ends <YYYY-MM-DD HH:MM> Stockholm time · terms: <terms_url> says nothing about reuse";
/** What the line says of a register whose record has about_people: true and official_register: true. */
export const PEOPLE_REGISTER = "official register that names people";
/** Under it stand only notices, one to a line. */
export const LIST_START = "<!-- Notices below, one to a line and nothing else. -->";

const LINE = /^\*\*(N-\d+)\*\* · `no objection` · source: ([a-z0-9.-]+(?:, [a-z0-9.-]+)*) · public, (not about people|official register that names people) · ends (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) Stockholm time · terms: (https:\/\/[^\s·]+) says nothing about reuse$/;

/** Every way to write the number: N-4, n 4, N4, notice 4, notice no. 4. */
const mentions = (text, id) => {
  const n = id.slice(2);
  return text.match(new RegExp(`(?<![\\p{L}\\p{N}])(?:N[-‐-―\\s]?|notice[-\\s]+(?:no\\.?|number|#)?\\s*)0*${n}(?!\\d)`, "giu"))?.length ?? 0;
};

// ── which source is meant ──

/** Endings many owners share, such as gov.uk: never a source of their own. */
const SHARED_ENDING = /^(?:[^.]+|(?:gov|gouv|gob|go|gv|gc|govt|co|com|org|net|ac|or|edu)\.[a-z]{2})$/;
const bare = host => { const rest = host.toLowerCase().replace(/^www\./, ""); return SHARED_ENDING.test(rest) ? host.toLowerCase() : rest; };
/** The same domain, or one is part of the other. */
function sameSource(a, b) {
  const [x, y] = [bare(a), bare(b)];
  return x === y || (!SHARED_ENDING.test(y) && x.endsWith(`.${y}`)) || (!SHARED_ENDING.test(x) && y.endsWith(`.${x}`));
}
const domainsIn = text => text.match(/(?<![a-z0-9.-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?![a-z0-9-])/gi) ?? [];
/** A whole name, so "Met" is not found in "metered". A name of one word must have its capitals too. */
function hasName(text, name) {
  const words = name.trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s+")}(?![\\p{L}\\p{N}])`, words.length > 1 ? "iu" : "u").test(text);
}
/** How a text names this source: a domain or its name. Undefined when it does not. */
function namedIn(text, { hosts, vendor }) {
  const names = [vendor, vendor?.replace(/\s*\([^)]*\)/g, "")].filter(name => name?.trim());
  return domainsIn(text).find(domain => hosts.some(host => sameSource(host, domain))) ?? names.find(name => hasName(text, name));
}

const inStockholm = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
/** "2027-01-05 21:00" in Stockholm as a Date. Undefined for a time that does not exist; the later one where the clock shows it twice. */
export function stockholmTime(text) {
  const asUtc = Date.parse(`${text.replace(" ", "T")}:00Z`);
  if (!Number.isFinite(asUtc)) return undefined;
  return [1, 2].map(hours => new Date(asUtc - hours * 3_600_000)).find(at => inStockholm.format(at) === text);
}

/** The text between a `## ` heading and the next one. Undefined unless the heading stands there exactly once. */
export function section(queue, heading) {
  const lines = queue.split(/\r?\n/);
  const at = lines.indexOf(heading);
  if (at < 0 || lines.indexOf(heading, at + 1) >= 0) return undefined;
  const end = lines.findIndex((line, i) => i > at && line.startsWith("## "));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

/** The line of a notice in one version of the queue, or why it does not count there. */
function standing(queue, id) {
  const notices = section(queue, "## NOTICES") ?? [];
  const list = notices.slice(notices.indexOf(LIST_START) + 1);
  const line = notices.includes(LIST_START) ? list.find(text => text.startsWith(`**${id}**`)) : undefined;
  if (!line) return { why: `${id} is not a line under "${LIST_START}" in ## NOTICES of ${QUEUE}` };
  const stray = list.find(text => text.trim() && !/^\*\*N-\d+\*\* · /.test(text));
  if (stray) return { why: `the list under ## NOTICES holds something that is not a notice: "${stray.slice(0, 60)}"` };
  if (!LINE.test(line)) return { why: `${id} is not exactly in the form ${NOTICE_FORMAT} (or "${PEOPLE_REGISTER}" for "not about people")` };
  if (mentions(queue, id) !== 1) return { why: `${QUEUE} mentions ${id} in another place too, so somebody may have answered it` };
  return { line };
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

const forbids = record => !["permitted", "silent"].includes(record.resale);

/**
 * Why this record may not say "silent"; empty when it may. Only a source that was never in the register,
 * or is silent there already, may: the rest were read or asked about before, and stay as they are until
 * Petter decides. That decision is an entry in docs/decisions/ACTIVE.md on main with the words
 * "silent source: <host>, <host>", and decision_ref names it.
 * `registers` is every version of the register on main, newest first; `decisions` is ACTIVE.md on main.
 */
export function silentProblems(record, { registers, register, decisions }) {
  const hosts = record.hosts ?? [];
  const name = vendor => vendor?.trim().toLowerCase();
  if (registers[0]?.some(old => old.resale === "silent" && name(old.vendor) === name(record.vendor) && hosts.every(host => old.hosts.includes(host)))) return [];
  const sameHost = old => old.hosts.some(a => hosts.some(b => sameSource(a, b)));
  const was = registers.flat().find(old => old.resale !== "silent" && (name(old.vendor) === name(record.vendor) || (forbids(old) && sameHost(old))))
    // A site can hold several sources. Another record's yes matters only when this one takes its place.
    ?? registers[0]?.find(old => old.resale === "permitted" && sameHost(old) && !register.some(r => r.vendor === old.vendor));
  if (!was) return [];
  const approved = decisions.split(/\r?\n/).some(entry => {
    const id = /^- \*\*(DEC-\d{8}-[A-Z]+)\*\* \([^)]*, active\b/.exec(entry)?.[1];
    const named = /\bsilent source: ([a-z0-9.-]+(?:, [a-z0-9.-]+)*)/.exec(entry)?.[1].split(", ").map(host => host.replace(/\.$/, ""));
    return id && named && (record.decision_ref ?? "").match(/\bDEC-\d{8}-[A-Z]+\b/g)?.includes(id) && hosts.every(host => named.includes(host));
  });
  return approved ? [] : [`main has recorded "${was.vendor}" as "${was.resale}", and only a source that is new may become "silent". This needs Petter's decision, recorded in docs/decisions/ACTIVE.md as "silent source: ${hosts.join(", ")}" and named in decision_ref`];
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
  const aboutPeople = record.about_people === true && record.official_register === true;
  if (record.public_source !== true || (record.about_people !== false && !aboutPeople)) problems.push("a notice covers only a source recorded as public_source: true and about_people: false, or an official register that names people, recorded as about_people: true and official_register: true");
  if (!hosts.length) problems.push("the record names no host");
  const other = register.find(r => r !== record && forbids(r) && r.hosts.some(a => hosts.some(b => sameSource(a, b))));
  if (other) problems.push(`the record "${other.vendor}" for the same host says resale is "${other.resale}"`);

  for (const slug of record.capabilities ?? []) {
    let tool;
    try { tool = parseYaml(read(`manifests/${slug}.yaml`)); } catch { /* reported below */ }
    const output = tool?.gdpr_art_22_classification ?? "data_lookup";
    const people = tool?.processes_personal_data !== false || [tool.personal_data_categories ?? []].flat().length > 0;
    if (!tool || output !== "data_lookup") problems.push(`manifests/${slug}.yaml does not say that the tool is a plain lookup`);
    else if (people && !aboutPeople) problems.push(`manifests/${slug}.yaml does not say that the tool has no personal data`);
    else if (aboutPeople && tool.processes_personal_data !== true) problems.push(`manifests/${slug}.yaml does not say that the tool returns personal data, and its register names people`);
  }

  let queue;
  try { queue = read(QUEUE); } catch { return [...problems, `${QUEUE} cannot be read`]; }
  const { line, why } = standing(queue, record.notice);
  if (!line) return [...problems, why];
  const [, , named, subject, ends, terms] = LINE.exec(line);
  if ((subject === PEOPLE_REGISTER) !== aboutPeople) problems.push(`${record.notice} says "${subject}", and the record says ${aboutPeople ? "it is an official register that names people" : "otherwise"}`);
  const missing = hosts.filter(host => !named.split(", ").includes(host));
  if (missing.length) problems.push(`${record.notice} does not name ${missing.join(", ")}`);
  if (terms !== record.terms_url) problems.push(`${record.notice} points to ${terms}, and the record's terms_url is ${record.terms_url}`);
  const end = stockholmTime(ends);
  if (!end) problems.push(`${record.notice}: "${ends}" is not a time in Stockholm`);
  else if (end > now) problems.push(`${record.notice} runs until ${ends} Stockholm time`);

  const open = section(queue, "## OPEN")?.join("\n");
  if (open === undefined) problems.push(`${QUEUE} has no readable ## OPEN section`);
  else {
    const what = namedIn(open, record) ?? record.decision_ref?.match(/\bDQ-\d+\b/g)?.find(id => open.includes(`**${id}**`));
    if (what) problems.push(`an entry under ## OPEN is about ${what}, and what waits there stays Petter's`);
  }
  // Another running notice may be for the same site. Anything else there about it may be an answer.
  const beside = namedIn(section(queue, "## NOTICES").filter(text => !LINE.test(text)).join("\n"), record);
  if (beside) problems.push(`another text under ## NOTICES is about ${beside}`);

  let texts;
  try { texts = onMain(); } catch (error) {
    return [...problems, `cannot tell how long ${record.notice} has stood on main (${error.message.split("\n")[0]}). Fetch main with its history, then run this again: git fetch origin main`];
  }
  if (!texts.length || texts.some(text => standing(text, record.notice).line !== line)) {
    problems.push(`${record.notice} has not stood on main, word for word and with no answer, for ${NOTICE_HOURS} hours`);
  }
  return problems;
}
