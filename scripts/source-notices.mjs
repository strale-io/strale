/**
 * May a source whose terms say nothing be used? (DEC-20270101-A, number 2; DEC-20270102-D and -N)
 *
 * Yes, at once, for a public source that is not about people, and for an official register that names
 * people. Petter is told the same day, and the record says when: told_petter_on.
 *
 * Anything this file cannot read, or cannot find, is a no. It never turns "the terms forbid it" into a
 * yes: only a record that says `resale: "silent"` is asked about here, and silentProblems() holds which
 * records may start to say that.
 *
 * What it cannot see: whether Petter really was told, whether the terms really are silent, and an
 * objection that is not under ## OPEN. The reviewer checks them.
 */
import { parse as parseYaml } from "yaml";

/** Petter decided that day that telling is enough (DEC-20270102-N). Nobody was told this way before it. */
const FIRST_DAY = "2027-01-02";

export const QUEUE = "docs/company/DECISION-QUEUE.md";

/** A day that exists, as YYYY-MM-DD. */
export const isoDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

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

/** The text between a `## ` heading and the next one. Undefined unless the heading stands there exactly once. */
export function section(queue, heading) {
  const lines = queue.split(/\r?\n/);
  const at = lines.indexOf(heading);
  if (at < 0 || lines.indexOf(heading, at + 1) >= 0) return undefined;
  const end = lines.findIndex((line, i) => i > at && line.startsWith("## "));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

const forbids = record => !["permitted", "silent"].includes(record.resale);

/**
 * Why this record may not say "silent"; empty when it may. Only a source that was never in the register,
 * or is silent there already, may: the rest were read or asked about before, and stay as they are until
 * Petter decides. That decision is an entry in docs/decisions/ACTIVE.md on main with the words
 * "silent source: <host>, <host>", and decision_ref names it.
 * A row that gains a host is a new source to Petter: the day told must be later than the row's on main, or today.
 * `registers` is every version of the register on main, newest first; `decisions` is ACTIVE.md on main.
 */
export function silentProblems(record, { registers, register, decisions, today }) {
  const hosts = record.hosts ?? [];
  const name = vendor => vendor?.trim().toLowerCase();
  const before = registers[0]?.find(old => old.resale === "silent" && name(old.vendor) === name(record.vendor));
  const added = hosts.filter(host => !before?.hosts.includes(host));
  if (before && !added.length) return [];
  if (before?.told_petter_on && record.told_petter_on <= before.told_petter_on && record.told_petter_on !== today) {
    return [`${added.join(", ")} is new on this row, and told_petter_on is from before. Tell Petter about it and write that day`];
  }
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
 * Why the tools on this record may not be used yet; empty when they may.
 * `read(path)` gives a file of the branch, `register` every terms record, `today` the day in UTC.
 */
export function silentUseProblems(record, { read, register, today }) {
  const problems = [];
  const hosts = record.hosts ?? [];
  if (record.resale !== "silent") return [`resale is "${record.resale}", and only terms that say nothing are asked about here`];
  if (!isoDay(record.told_petter_on) || record.told_petter_on > today || record.told_petter_on < FIRST_DAY) problems.push(`told_petter_on must be the day Petter was told that this source is used, as "YYYY-MM-DD" in UTC, not a day to come and not before ${FIRST_DAY}`);
  const aboutPeople = record.about_people === true && record.official_register === true;
  if (record.public_source !== true || (record.about_people !== false && !aboutPeople)) problems.push("only a source recorded as public_source: true and about_people: false may be used, or an official register that names people, recorded as about_people: true and official_register: true. Other data about people needs Petter's yes");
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
  const open = section(queue, "## OPEN")?.join("\n");
  if (open === undefined) problems.push(`${QUEUE} has no readable ## OPEN section`);
  else {
    const what = namedIn(open, record) ?? record.decision_ref?.match(/\bDQ-\d+\b/g)?.find(id => open.includes(`**${id}**`));
    if (what) problems.push(`an entry under ## OPEN is about ${what}, and what waits there stays Petter's. If it is an objection, pause the tools on this row and change its resale`);
  }
  return problems;
}
