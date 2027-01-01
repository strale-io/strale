/**
 * Keeps the one open issue "Listings to correct" up to date. What was read in earlier weeks is
 * kept inside that issue, in a comment people do not see, so the check writes nothing to the repository.
 *
 * Words from other sites are shown as code: they cannot mention anyone, link anywhere or add markup.
 * They cannot pose as the hidden part either: a comment in them is broken up, only the comment that
 * ends the text is read back, and everything in it is checked before it is used.
 */
import { existsSync, readFileSync } from 'node:fs';
import { ensureLabel } from '../production-watch/watch.mjs';

export const TITLE = 'Listings to correct';
export const LABEL = 'listings';
/** Weeks without a reading after which that is itself something to act on. */
export const UNREAD_LIMIT = 3;
const MAX_BODY = 60_000;
/** The first line of our issue, by which it is found again, also after somebody renamed it or took its label off. */
const MARKER = '<!-- weekly-listings-check -->\n';
const STATE_START = '<!-- listings-state:';
const STATE_END = ' -->';
/** GitHub drops empty lines at the end of a text, so the notice may also be the last thing in it. */
const FAILURE = /^<!-- listings-failure -->\n.*\n<!-- \/listings-failure -->\n*/;

const day = (date) => date.toISOString().slice(0, 10);
/** Monday of the week, so that two runs in one week count once. */
export function weekOf(date) {
  const monday = new Date(date);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return day(monday);
}

const code = (text) => `\`${String(text).replace(/[`\s\p{Cc}\p{Cf}]+/gu, ' ').replaceAll('<!-', '<! -').replaceAll('-->', '-- >').trim() || '(nothing)'}\``;
const own = (text) => String(text).replaceAll('@', '@\u200b');

const isText = (value) => typeof value === 'string';
const isDay = (value) => isText(value) && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isLine = (line) => isText(line?.says) && isText(line.truth) && (line.oursToo === undefined || isText(line.oursToo));
/** What we wrote about one place, and nothing else. */
const isRecord = (r) => r !== null && typeof r === 'object'
  && [[r.read, isDay], [r.week, isDay], [r.weeks, isCount], [r.total, isCount], [r.lines, (l) => Array.isArray(l) && l.every(isLine)]].every(([value, fits]) => value === undefined || fits(value))
  && (!r.lines?.length || r.read !== undefined) && (r.weeks === undefined) === (r.week === undefined);

/** What earlier weeks knew, from the comment that ends the text: { places, broken }. A record that is not ours is left out. */
export function readState(body) {
  const text = (body ?? '').replace(MARKER, '').replace(FAILURE, '').trim();
  if (!text) return { places: new Map(), broken: false };
  let found = null;
  const at = text.lastIndexOf(STATE_START);
  if (at >= 0 && text.endsWith(STATE_END)) {
    try { found = JSON.parse(text.slice(at + STATE_START.length, -STATE_END.length)); } catch { /* broken, told below */ }
  }
  if (found === null || typeof found !== 'object' || Array.isArray(found)) return { places: new Map(), broken: true };
  const all = Object.entries(found);
  const places = new Map(all.filter(([, record]) => isRecord(record)));
  return { places, broken: places.size < all.length };
}
const writeState = (state) => `${STATE_START}${JSON.stringify(state).replace(/[<>]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`).replaceAll('--', '-\\u002d').replaceAll('@', '\\u0040')}${STATE_END}`;

/**
 * This week's results on top of what was known. A place that could not be read keeps its old
 * lines, because nobody has seen them corrected; a place that was read drops the ones that are gone.
 */
export function merge({ places: previous, broken }, results, now) {
  const week = weekOf(now);
  const corrected = [];
  const places = results.map((result) => {
    const before = previous.get(result.id) ?? {};
    if (result.state === 'person') return result;
    if (result.state === 'unread') {
      const weeks = before.week === week ? before.weeks : (before.weeks ?? 0) + 1;
      return { ...result, findings: before.lines ?? [], total: before.total ?? 0, read: before.read, weeks, week };
    }
    const still = new Set(result.findings.map((f) => f.says));
    // A page that is gone has corrected nothing.
    if (result.state !== 'gone') for (const line of before.lines ?? []) if (!still.has(line.says)) corrected.push({ name: result.name, says: line.says });
    return { ...result, total: result.findings.length, read: day(now), weeks: 0 };
  });
  return { places, corrected, broken };
}

const WHO = { 'pull-request': 'pull request', 'package-release': 'package release', 'platform-sync': 'the site updates itself from our data', person: 'a person must sign in or ask' };
/** Everything but a sign-in or a question to the site: a change in a repository, or a release of our own package. */
const byAgent = (place) => place.fix !== 'person';
const link = (place) => `[${own(place.name)}](${place.address})`;

function placeLines(place, cap) {
  const shown = place.findings.slice(0, cap);
  const lines = [`### ${link(place)}`, `Who can fix it: ${WHO[place.fix]}. ${own(place.how)}${place.state === 'unread' ? ` Not readable this week; as read on ${place.read}.` : ''}`];
  for (const { says, truth, oursToo } of shown) lines.push(`- says ${code(says)}; true: ${code(truth)}${oursToo ? `. Our own ${code(oursToo)} says it too, so correct that first` : ''}`);
  if (place.total > shown.length) lines.push(`- and ${place.total - shown.length} more`);
  return [...lines, ''];
}

function wrongLines(wrong, cap) {
  if (!wrong.length) return ['## To correct', '', 'Nothing.', ''];
  const part = (title, places) => (places.length ? [`## To correct: ${title}`, '', ...places.flatMap((p) => placeLines(p, cap))] : []);
  return [...part('an agent can do this', wrong.filter(byAgent)), ...part('a person must sign in or ask', wrong.filter((p) => !byAgent(p)))];
}

/** A site that said no is not asked again and again: somebody must look at once. */
const needsPerson = (place) => place.refused || place.weeks >= UNREAD_LIMIT;

/** The issue text, and whether there is anything to do. */
export function render({ places, corrected, broken }, now) {
  const wrong = places.filter((p) => p.findings.length);
  const unread = places.filter((p) => p.state === 'unread').sort((a, b) => b.weeks - a.weeks);
  const person = places.filter((p) => p.state === 'person').sort((a, b) => (a.looked ?? '').localeCompare(b.looked ?? ''));
  const count = (state) => places.filter((p) => p.state === state).length;
  const unfollowed = places.filter((p) => p.unfollowed);
  const open = wrong.length > 0 || unread.some(needsPerson);
  const text = (cap) => {
    const keep = Object.fromEntries(places.filter((p) => p.state !== 'person').map((p) => [p.id, {
      read: p.read, weeks: p.weeks || undefined, week: p.weeks ? p.week : undefined, total: p.total || undefined,
      lines: p.findings.length ? p.findings.slice(0, cap).map(({ says, truth, oursToo }) => ({ says, truth, oursToo })) : undefined,
    }]));
    return [
      `${MARKER}Checked on ${day(now)}: ${count('right')} right, ${count('wrong')} wrong, ${count('gone')} gone, ${count('unread')} could not be read, ${person.length} only a person can read.`, '',
      'This text is written by the weekly check. A line goes away once the place shows the right fact.', '',
      ...(broken ? ['The record of earlier weeks was damaged, so what was damaged starts again: weeks are counted from now, and nothing of it is called corrected.', ''] : []),
      ...wrongLines(wrong, cap),
      ...(corrected.length ? ['## Corrected since the last check', '', ...corrected.slice(0, 30).map((c) => `- ${own(c.name)}: ${code(c.says)}`), ''] : []),
      ...(unread.length ? ['## Could not be read, so not known to be right', '', ...unread.map((p) => `- ${link(p)}: ${code(p.why)}. ${p.refused ? '**A person must look. The site does not want to be read, so add it to `refused_sites` and it is not asked again.**' : p.weeks >= UNREAD_LIMIT ? `**${p.weeks} weeks in a row: a person must look.**` : `Week ${p.weeks}.`}${p.read ? ` Last read on ${p.read}.` : ''}`), ''] : []),
      ...(unfollowed.length ? ['## Links to us that could not be followed', '', ...unfollowed.map((p) => `- ${link(p)}: ${p.unfollowed}`), ''] : []),
      '## A person, or the site\'s own interface, must read these', '',
      ...person.map((p) => `- ${link(p)}: ${p.looked ? `last looked at on ${p.looked}` : '**what it says is not known**'}. ${own(p.why)}`), '',
      'After looking, update `status` and `status_date` for the place in `docs/operations/distribution-registry.yaml`. How to add a place: `docs/operations/distribution-registry.md`.', '',
      writeState(keep),
    ].join('\n');
  };
  const body = [6, 4, 2, 1].map(text).find((t) => t.length <= MAX_BODY);
  if (!body) throw new Error('the issue text is too long even with one line for each place');
  return { body, open };
}

/** Our issue by its first line, whatever its title and labels are now. */
async function find(github, repo) {
  const issues = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: 'all', creator: 'github-actions[bot]', per_page: 100 });
  const ours = issues.filter((issue) => !issue.pull_request && issue.body?.replaceAll('\r', '').startsWith(MARKER));
  return ours.find((issue) => issue.state === 'open') ?? ours[0];
}
const bodyOf = (issue) => issue?.body?.replaceAll('\r', '') ?? '';
async function save(github, repo, issue, body, open) {
  if (issue) return github.rest.issues.update({ ...repo, issue_number: issue.number, body, state: open ? 'open' : 'closed' });
  const { data } = await github.rest.issues.create({ ...repo, title: TITLE, body, labels: [LABEL] });
  return open ? data : github.rest.issues.update({ ...repo, issue_number: data.number, state: 'closed' });
}

/** Writes the result of a check, also of one that stopped halfway: the places it did not reach are unread in it. The issue is closed when nothing is left to do, and kept for its memory. */
export async function publish(github, context, file) {
  if (!existsSync(file)) return;
  const { checked, results } = JSON.parse(readFileSync(file, 'utf8'));
  // Not one answer says more about us than about the places, so the issue stays as it is.
  if (!results.some((r) => !['unread', 'person'].includes(r.state))) return;
  const now = new Date(checked);
  await ensureLabel(github, context.repo, LABEL);
  const issue = await find(github, context.repo);
  const { body, open } = render(merge(readState(bodyOf(issue)), results, now), now);
  await save(github, context.repo, issue, body, open);
}

/** Says in the same issue that the check itself did not run, and leaves everything else as it was. */
export async function failed(github, context, now = new Date()) {
  await ensureLabel(github, context.repo, LABEL);
  const issue = await find(github, context.repo);
  const run = `https://github.com/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
  const notice = `<!-- listings-failure -->\n**The check of ${day(now)} did not run to its end, so nothing below is newer than the date it names.** [Log](${run})\n<!-- /listings-failure -->\n\n`;
  await save(github, context.repo, issue, MARKER + notice + bodyOf(issue).replace(MARKER, '').replace(FAILURE, ''), true);
}
