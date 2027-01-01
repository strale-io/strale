/**
 * Compares what a place says with the live facts and with the text we own.
 * Every difference is { says, truth }: the exact old words, and the fact that should be there.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { limited } from './read.mjs';

const API = 'https://api.strale.io';
const SAYS_LIMIT = 180;
const MAX_LINKS = 40;

/** Framing we have retired. The two claims are kept in docs/company/claims.yaml, so they are not repeated here. */
const RETIRED_CLAIMS = ['sqs-quality-score-trust-layer', 'retired-distribution-framing'];
const NO_SCORE = 'Strale publishes no quality or trust score';
const OLD_SENTENCES = [
  { pattern: /trust (?:and|&) quality|trust infrastructure/i, truth: 'old product sentence: Strale is a library of tools agents pay for per call' },
  { pattern: /\btrust (?:checks?|profile)\b|\bquality[- ]tested\b|verified data capabilities|continuous(?:ly)? (?:quality|tested)|\bquality score\b/i, truth: NO_SCORE },
  { pattern: /\b(?:initiate|start|EUR)\b[^.]{0,40}\bpayouts?\b/i, truth: 'Strale does not pay money out' },
];

/** Everything the check needs to know before it asks anyone else. Throws when the live facts cannot be read. */
export async function loadTruth(root, fetcher = fetch) {
  const get = async (path) => {
    const response = await fetcher(`${API}${path}`, { signal: AbortSignal.timeout(30_000) });
    if (response.status !== 200) throw new Error(`live facts: ${path} answered ${response.status}`);
    return response.json();
  };
  return truthFrom(root, await get('/v1/platform/facts'), await get('/v1/capabilities'));
}

export function truthFrom(root, facts, catalogue) {
  const prices = new Map((catalogue.capabilities ?? []).map((tool) => [tool.slug, tool.price_cents]));
  const counts = {
    tools: facts.capability_counts?.active_visible,
    'free tools': facts.capability_counts?.free_tier_slugs?.length,
    solutions: facts.solution_count_active,
    countries: facts.countries?.company_data_active_iso?.length,
  };
  const floor = facts.price_floor_cents;
  for (const [name, value] of Object.entries({ ...counts, 'lowest price': floor, 'catalogue rows': prices.size })) {
    if (!Number.isInteger(value) || value < 1) throw new Error(`live facts: no usable number for ${name}`);
  }
  const claims = parse(readFileSync(join(root, 'docs/company/claims.yaml'), 'utf8'));
  const retired = RETIRED_CLAIMS.map((id) => {
    const source = /^\/(.*)\/$/s.exec(claims.find((claim) => claim.id === id)?.claim ?? '')?.[1];
    if (!source) throw new Error(`docs/company/claims.yaml has no pattern for ${id}`);
    return { pattern: new RegExp(source, 'i'), truth: NO_SCORE };
  });
  const known = readdirSync(join(root, 'manifests')).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5));
  const rate = Number(/EUR_USD_RATE \?\? "([\d.]+)"/.exec(readFileSync(join(root, 'apps/api/src/lib/currency.ts'), 'utf8'))?.[1]);
  if (!(rate > 0)) throw new Error('no euro to dollar rate in apps/api/src/lib/currency.ts');
  return { counts, floor, prices, rate, notSold: new Set(known.filter((slug) => !prices.has(slug))), descriptions: catalogue.capabilities.map((tool) => plain(tool.description ?? '')).filter(Boolean), sentences: [...retired, ...OLD_SENTENCES] };
}

const euro = (cents) => `€${(cents / 100).toFixed(2)}`;
const plain = (text) => text.replace(/\s+/g, ' ').trim();
/** The part of a long line that holds the words at `index`. */
function excerpt(line, index = 0) {
  if (line.length <= SAYS_LIMIT) return line;
  const start = Math.max(0, Math.min(index - 40, line.length - SAYS_LIMIT));
  // The cut can fall inside a character of two halves, such as an emoji; half of one is not valid text.
  return `${start ? '…' : ''}${line.slice(start, start + SAYS_LIMIT).toWellFormed()}${start + SAYS_LIMIT < line.length ? '…' : ''}`;
}

const WORDS = { five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const COUNT = /(?<![\w.,€$-])(\d[\d,]*|five|six|seven|eight|nine|ten|eleven|twelve)(\+?)\s+((?:[\w&/'’-]+,?\s+){0,4}?)(capabilities|capability slugs|tools|solutions|countries)\b(\s+are free)?/gi;

/** Wrong when it is above the live number, when it is an exact number that is not the live one, or when "N+" is more than a tenth too low. */
function countTruth(match, before, counts) {
  const [, digits, plus, between, noun, areFree] = match;
  const said = WORDS[digits.toLowerCase()] ?? Number(digits.replaceAll(',', ''));
  let fact = { solutions: 'solutions', countries: 'countries' }[noun.toLowerCase()] ?? 'tools';
  if (fact === 'tools' && (areFree || /\bfree\b/i.test(between))) fact = 'free tools';
  // Small numbers are about one plugin or one server, and EU VAT covers its own set of countries.
  if (said < { tools: 50, solutions: 10, countries: 10, 'free tools': 1 }[fact]) return null;
  if (fact === 'countries' && (/\bVAT\b[^.;,]{0,25}$/i.test(before) || !/compan|regist/i.test(match.input))) return null;
  const live = counts[fact];
  // "10,000+ tools" is the site talking about itself or an advertisement; we never said anything near it.
  if (said > live * 3) return null;
  if (plus ? said <= live && said >= live * 0.9 : said === live) return null;
  return fact === 'countries' ? `company data covers ${live} countries today` : `${live} ${fact} today`;
}

const CHECKS = {
  counts(line, truth) {
    return [...line.matchAll(COUNT)].map((m) => ({ index: m.index, truth: countTruth(m, line.slice(0, m.index), truth.counts) })).filter((f) => f.truth);
  },
  sentences(line, truth) {
    // A live tool's own description may speak of, say, the quality score of a data file.
    if (truth.descriptions.some((text) => line.includes(text))) return [];
    return truth.sentences.flatMap(({ pattern, truth: text }) => { const m = pattern.exec(line); return m ? [{ index: m.index, truth: text }] : []; });
  },
  tool_names(line, truth) {
    return [...line.matchAll(/(?<![\w/.-])[a-z0-9]+(?:-[a-z0-9]+)+(?![\w/-])/g)].filter((m) => truth.notSold.has(m[0])).map((m) => ({ index: m.index, truth: `${m[0]} is not in the live catalogue` }));
  },
  prices(line, truth) {
    const amounts = [...line.matchAll(/([€$])\s?(\d+(?:\.\d+)?)/g)];
    if (amounts.length !== 1) return [];
    const [{ index, 1: currency, 2: amount }] = amounts;
    const said = { [currency === '€' ? 'cents' : 'usd']: Number(amount) * (currency === '€' ? 100 : 1) };
    const slugs = [...new Set([...line.matchAll(/[a-z0-9]+(?:-[a-z0-9]+)+/g)].map((m) => m[0]).filter((s) => truth.prices.has(s)))];
    if (slugs.length === 1) { const t = priceTruth(slugs[0], said, truth); return t ? [{ index, truth: t }] : []; }
    if (currency === '€' && /\b(?:from|starting at|starts at)\s*$/i.test(line.slice(0, index)) && /per call|a call|\/call/i.test(line) && said.cents !== truth.floor) return [{ index, truth: `the lowest price is ${euro(truth.floor)}` }];
    return [];
  },
};

/** Null when right. Dollar prices are the euro price at our fixed rate, rounded up. */
function priceTruth(slug, { cents, usd }, { prices, rate }) {
  const live = prices.get(slug);
  const due = (live / 100) * rate;
  const right = usd === undefined ? Math.abs(cents - live) < 0.001 : Math.abs(usd - due) <= 0.0006;
  return right ? null : `${slug} costs ${euro(live)}${usd === undefined ? '' : ` ($${Number(due.toFixed(4))})`}`;
}

/**
 * All line checks over `lines`, with everything wrong in one line told together. A page repeats its
 * introduction in the title, the description and the headings, so a line is left out when a shorter
 * one inside it has the same fault.
 */
function lineFindings(lines, shows, truth) {
  const all = lines.flatMap((line) => {
    const found = shows.flatMap((fact) => CHECKS[fact]?.(line, truth) ?? []);
    if (!found.length) return [];
    return [{ says: excerpt(line, Math.min(...found.map((f) => f.index))), truth: [...new Set(found.map((f) => f.truth))].join('; '), line }];
  });
  return all.filter((f) => !all.some((other) => other.line.length < f.line.length && other.truth === f.truth && f.line.includes(other.line)));
}

function ownVersion(root, file) {
  const text = readFileSync(join(root, file), 'utf8');
  return file.endsWith('.toml') ? /^version\s*=\s*"([^"]+)"/m.exec(text)?.[1] : JSON.parse(text).version;
}
/** The text we own for a place: a JSON file's description, a pyproject's description, or a whole Markdown file. */
export function ownText(root, file) {
  const text = readFileSync(join(root, file), 'utf8');
  if (file.endsWith('.json')) return JSON.parse(text).description;
  if (file.endsWith('.toml')) return /^description\s*=\s*"([^"]+)"/m.exec(text)?.[1];
  return text;
}

function ownTextFinding(listing, file, own) {
  if (!file.endsWith('.md')) {
    if (plain(listing.lines.join(' ')).includes(plain(own))) return [];
    return [{ says: 'our own description is not shown', truth: excerpt(plain(own)) }];
  }
  const ours = new Set(own.split('\n').map(plain));
  const old = (listing.readme ?? '').split('\n').map(plain).filter((line) => line && !ours.has(line));
  const shown = new Set((listing.readme ?? '').split('\n').map(plain));
  const missing = [...ours].filter((line) => line && !shown.has(line));
  if (!old.length && !missing.length) return [];
  return [{ says: old.length ? excerpt(old[0]) : 'a part of our text is missing', truth: `${file} has changed since (${old.length} old and ${missing.length} new lines)` }];
}

/** Every mention of the old domain, in the text or behind a link, told once. */
function oldDomainFinding(listing) {
  const text = [...listing.lines, ...listing.links].join('\n');
  const old = new Set([...text.matchAll(/strale\.dev(?![\w-])(?:\/[\w./-]{0,200})?/gi)].map((m) => {
    const before = /(?:[\w-]{1,30}\.){0,3}$/.exec(text.slice(Math.max(0, m.index - 60), m.index))[0];
    return `${before}${m[0]}`.replace(/[./]{1,200}$/, '');
  }));
  return old.size ? [{ says: [...old].slice(0, 4).join(', '), truth: 'the address is strale.io' }] : [];
}

/**
 * Dead links on our own domain and repositories, and how many links nobody could follow. The query
 * is dropped: it only says where a visitor came from.
 */
async function linkFindings(listing, reader) {
  const findings = [];
  const ours = new Set(listing.links.flatMap((link) => {
    try {
      const url = new URL(link);
      const mine = ['strale.io', 'www.strale.io'].includes(url.hostname) || (url.hostname === 'github.com' && url.pathname.startsWith('/strale-io/'));
      return mine ? [`${url.origin}${url.pathname}`] : [];
    } catch { return []; }
  }));
  const followed = [...ours].slice(0, MAX_LINKS);
  let unfollowed = ours.size - followed.length;
  for (const link of followed) {
    const { state } = await reader.read(link);
    if (state === 'gone') findings.push({ says: link, truth: 'this page no longer exists' });
    else if (state === 'unread') unfollowed += 1;
  }
  return { findings, unfollowed };
}

/**
 * Compares one read listing. `place.watch.shows` names the facts to look at, so a fact the place
 * does not show is never reported as right or wrong. Returns the findings, and the number of our
 * links on it that could not be followed.
 */
export async function compare(listing, place, { root, truth, reader }) {
  const findings = limited(() => textFindings(listing, place, root, truth));
  const links = place.watch.shows.includes('links') ? await linkFindings(listing, reader) : { findings: [], unfollowed: 0 };
  findings.push(...links.findings);
  const seen = new Set();
  const once = findings.filter(({ says }) => !seen.has(says) && seen.add(says));
  // A short list shows the first few, so every different fault comes before a second line with the same one.
  const faults = new Set();
  const repeats = new Set(once.filter(({ truth: fact }) => faults.size === faults.add(fact).size));
  return { findings: [...once.filter((f) => !repeats.has(f)), ...repeats], unfollowed: links.unfollowed };
}

/** Every difference that can be told without asking another page. */
function textFindings(listing, place, root, truth) {
  const { shows, own_text: ownFile, version_file: versionFile, complete } = place.watch;
  const skip = (place.watch.ignore ?? []).map((text) => text.toLowerCase());
  const lines = listing.lines.filter((line) => !skip.some((text) => line.toLowerCase().includes(text)));
  const own = ownFile ? ownText(root, ownFile) : null;
  const findings = lineFindings(lines, shows, truth).map(({ line, ...finding }) => (own && plain(own).includes(plain(line)) ? { ...finding, oursToo: ownFile } : finding));

  for (const article of listing.articles ?? []) {
    if (place.watch.excused_by && article.text.includes(place.watch.excused_by)) continue;
    const wrong = lineFindings(article.text.split('\n').map(plain).filter(Boolean), shows, truth);
    if (wrong.length) findings.push({ says: `${article.title}: ${wrong[0].says}`, truth: `${wrong[0].truth}${wrong.length > 1 ? ` (and ${wrong.length - 1} more old lines)` : ''}` });
  }
  if (shows.includes('prices')) {
    for (const { slug, ...said } of listing.prices ?? []) {
      const wrong = truth.prices.has(slug) ? priceTruth(slug, said, truth) : null;
      if (wrong) findings.push({ says: `${slug}: ${said.usd === undefined ? euro(said.cents) : `$${said.usd}`}`, truth: wrong });
    }
  }
  if (shows.includes('tool_names')) {
    const listed = new Set(listing.slugs ?? (listing.prices ?? []).map((p) => p.slug));
    for (const slug of listed) if (listing.slugs ? !truth.prices.has(slug) : truth.notSold.has(slug)) findings.push({ says: slug, truth: `${slug} is not in the live catalogue` });
    if (complete) for (const slug of truth.prices.keys()) if (!listed.has(slug)) findings.push({ says: `${slug} is missing`, truth: `${slug} is in the live catalogue` });
  }
  if (shows.includes('version')) {
    const wanted = ownVersion(root, versionFile);
    if (listing.version !== wanted) findings.push({ says: `version ${listing.version}`, truth: `our file says ${wanted}` });
  }
  if (shows.includes('own_text')) findings.push(...ownTextFinding(listing, ownFile, own));
  if (shows.includes('sentences')) findings.push(...oldDomainFinding({ ...listing, lines }));
  return findings;
}
