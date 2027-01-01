/**
 * Turns what a place answered into the parts the check compares:
 *   lines   text about us, one sentence or table row each
 *   links   addresses it links to
 *   prices  { slug, cents } or { slug, usd } it states as data
 *   slugs   tools it lists one by one (only when it lists them as data)
 *   version, readme   for packages and registries
 *
 * An answer without real text about us becomes `unread`, never an empty listing: a page that is drawn
 * by scripts, a sign-in page, a bot check and a removed entry all look like that, and none of them is
 * "right". Our name alone, in a title or a button, is not text about us.
 */
import vm from 'node:vm';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", rsquo: '’', '#8217': '’', '#x2019': '’', '#8599': '' };
const decode = (text) => text.replace(/&(#?\w+);/g, (whole, name) => ENTITIES[name] ?? whole);
const tidy = (text) => decode(text).replace(/\s+/g, ' ').trim();
const unique = (list) => [...new Set(list)];
const NAME = /strale/i;
const NO_TEXT = 'the answer holds no real text about Strale: the page may be empty, drawn by scripts, a sign-in page or a bot check, or the listing may be gone';
/** The least a place must say before it can be judged. The thinnest real pages say about three times as much. */
const PAGE_WORDS = 80;
const OUR_WORDS = 12;
const ENTRY_WORDS = 4;
const GATE = /\b(?:sign|log)(?:ed|ging|ing)?[ -]?(?:in|on|up)\b|\b(?:enable|requires?|turn on)\s+(?:javascript|cookies)|\brobot\b|captcha|just a moment|checking your browser|verify(?:ing)? (?:that )?you/i;
/** A page that says what was asked for is not there. Some sites say so with a normal answer and a full menu. */
const MISSING = /(?:\bnot|n['’]t|\bcannot|\bnothing) (?:be )?f(?:ou|i)nd\b|\b(?:error 404|404 error)\b|\bno longer (?:exists?|available|listed)\b|\b(?:does not|doesn['’]t) exist\b|\bno results\b|\b(?:page|listing|entry|server|package|repository|project|strale) (?:(?:is|was|has|been|currently) )*(?:not available|unavailable|removed|deleted|taken down)\b/i;
/** In a title or a main heading fewer words are enough. In running text a real listing may use these about something else. */
const GONE = /\b404\b|(?:\bnot|n['’]t) (?:currently )?available\b|\bunavailable\b|\b(?:been|was|is|page|listing) (?:removed|deleted|taken down)\b/i;
const saysMissing = (text) => MISSING.test(text) || GONE.test(text);
/** True for the title, a first-level heading or the first heading of the page; for any other heading only when it is about the page itself. */
const isMissingPage = ({ title, headings }) => saysMissing(title)
  || headings.some(({ level, text }, i) => saysMissing(text) && (level === 1 || i === 0 || /\b(?:page|listing|entry)\b/i.test(text)));
const NOT_THERE = 'the page says that what was asked for is not there';
const words = (lines) => lines.reduce((sum, line) => sum + (line.match(/[\p{L}\p{N}]+/gu) ?? []).length, 0);
/** The lines with our name that say something, so not a request to sign in, to prove you are a person, or that we are not there. */
const aboutUs = (lines) => lines.filter((line, i) => !GATE.test(line) && !MISSING.test(line) && (NAME.test(line) || (i > 0 && isHeading(lines[i - 1]) && NAME.test(lines[i - 1]))));

/** Runs `work` and stops it after `ms`, also in the middle of a pattern search. */
export function limited(work, ms = 20_000) {
  try {
    return vm.runInNewContext('work()', { work }, { timeout: ms });
  } catch (error) {
    if (error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new Error(`reading it took longer than ${ms / 1000} seconds`);
    throw error;
  }
}

const asciiLower = (text) => text.replace(/[A-Z]+/g, (part) => part.toLowerCase());
const SKIPPED = new Set(['script', 'style', 'noscript', 'svg', 'title', 'template']);
const INLINE = new Set(['a', 'b', 'i', 'em', 'strong', 'code', 'span', 'wbr', 'small', 'mark']);
const DESCRIPTIONS = new Set(['description', 'og:description', 'twitter:description']);

/** The attributes of one tag. Every step moves forward, so the time grows with the length only. */
function attributes(tag) {
  const found = {};
  const next = /[\s/]*([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;
  for (let m = next.exec(tag); m; m = next.exec(tag)) found[asciiLower(m[1])] ??= decode(m[2] ?? m[3] ?? m[4] ?? '');
  return found;
}

/**
 * Reads an HTML page once, from start to end: no step looks back or searches the same part twice, so
 * a page made to be slow cannot hold up the check. Gives
 *   title     the title
 *   head      the title and the descriptions
 *   headings  { level, text } for each heading, in order
 *   body      the visible text, one line per block and one per table row
 *   links     every address in an href
 *   anchors   { href, html } for each link with what stands inside it
 */
export function readHtml(html) {
  const lower = asciiLower(html);
  const head = [];
  let title = '';
  const out = [];
  const links = [];
  const anchors = [];
  const headings = [];
  const never = {};
  /** Where `text` comes next; once it is not found it is not looked for again. */
  const find = (text, from) => {
    if (never[text]) return -1;
    const at = lower.indexOf(text, from);
    if (at < 0) never[text] = true;
    return at;
  };
  let anchor = null;
  const closeAnchor = (end) => { if (anchor) anchors.push({ href: anchor.href, html: html.slice(anchor.start, end) }); anchor = null; };
  // A heading without an end stops where the next one starts, so no text is joined twice.
  let heading = null;
  const closeHeading = () => { if (heading) headings.push({ level: heading.level, text: tidy(out.slice(heading.from).join('')) }); heading = null; };
  let inRow = false;
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) { out.push(html.slice(at)); break; }
    if (open > at) out.push(html.slice(at, open));
    if (lower.startsWith('<!--', open)) {
      const end = find('-->', open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const name = /^<\/?([a-z][a-z0-9]{0,20})/.exec(lower.slice(open, open + 24))?.[1];
    if (!name && !/[!/?]/.test(lower[open + 1] ?? '')) { out.push('<'); at = open + 1; continue; }
    // The end of the tag, where a quoted value may hold a ">".
    let end = open + 1;
    for (; end < html.length && html[end] !== '>'; end += 1) {
      if ((html[end] === '"' || html[end] === "'") && html[end - 1] === '=') {
        const close = find(html[end], end + 1);
        if (close >= 0) end = close;
      }
    }
    const closing = html[open + 1] === '/';
    const start = end + 1;
    at = start;
    if (!closing && name) {
      const given = attributes(html.slice(open + 1 + name.length, end));
      if (given.href && !given.href.startsWith('#')) links.push(given.href);
      if (name === 'meta' && DESCRIPTIONS.has(asciiLower(given.name ?? given.property ?? ''))) head.push(given.content ?? '');
      if (name === 'a') { closeAnchor(open); anchor = { href: given.href ?? '', start }; }
    }
    if (closing && name === 'a') closeAnchor(open);
    if (/^h[1-6]$/.test(name ?? '')) { closeHeading(); if (!closing) heading = { level: Number(name[1]), from: out.length }; }
    if (!closing && SKIPPED.has(name) && html[end - 1] !== '/') {
      const close = find(`</${name}`, start);
      const until = close < 0 ? html.length : close;
      if (name === 'title') { head.push(html.slice(start, until)); title ||= tidy(html.slice(start, until)); }
      out.push(' ');
      at = until;
      continue;
    }
    if (name === 'tr' || name === 'table') { inRow = name === 'tr' && !closing; out.push('\n'); }
    else if (inRow) out.push(' ');
    else if (!INLINE.has(name)) out.push('\n');
  }
  closeAnchor(html.length);
  closeHeading();
  const text = out.join('');
  // Nobody writes a sentence of thousands of characters: that is program code the page carries along.
  const lines = (list) => unique(list.map(tidy).filter((line) => line && line.length <= 3000));
  return { title, headings, head: lines(head), body: lines(text.split('\n')), links, anchors };
}

/** A web address ends before the punctuation that follows it in a sentence. */
function withoutPunctuation(address) {
  let end = address.length;
  while (end && '.,;:*'.includes(address[end - 1])) end -= 1;
  return address.slice(0, end);
}
const urlsIn = (text) => [...text.matchAll(/https?:\/\/[^\s"'<>()[\]`\\]+/g)].map((m) => withoutPunctuation(m[0]));
const markdownLines = (text) => unique(text.split('\n').map(tidy).filter(Boolean));

/** Our name with one more word at most, beside an address: the text about us comes on the next line. */
const isHeading = (line) => (line.replace(/https?:\S+/g, '').match(/[\w-]+/g) ?? []).length <= 2;

/** In a long list, ours is every line with our name, and the line after one that is only a heading. */
function oursOf(lines) {
  return unique(lines.flatMap((line, i) => (NAME.test(line) ? [line, ...(isHeading(line) && lines[i + 1] ? [lines[i + 1]] : [])] : [])));
}

/** Every object in `value` that carries an address, with the price it states. */
function* entries(value) {
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value) && typeof value.url === 'string') yield value;
  for (const child of Object.values(value)) yield* entries(child);
}
function* texts(value, key = '') {
  if (typeof value === 'string') { if (/^(name|title|description|summary|tagline)$/.test(key)) yield value; return; }
  if (value && typeof value === 'object') for (const [k, child] of Object.entries(value)) yield* texts(child, Array.isArray(value) ? key : k);
}
const TOOL_PATH = /\/x402\/(?:v2\/)?([a-z0-9-]+)\/?$/;
function pricesOf(ours) {
  return [...entries(ours)].flatMap((entry) => {
    const slug = TOOL_PATH.exec(entry.url.split('?')[0])?.[1];
    const usd = entry.price_usd;
    return slug && typeof usd === 'number' ? [{ slug, usd }] : [];
  });
}

const onOurHost = (address) => { try { return /(^|\.)strale\.(io|dev)$/.test(new URL(address).hostname); } catch { return false; } };
const unread = (why, extra = {}) => ({ state: 'unread', why, ...extra });
const json = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
const NOT_JSON = 'the answer is not the data this address normally gives';
/** Stops reading a place in parts. A refusal of one part is a refusal of the place. */
const stopped = (why, answer) => Object.assign(new Error(why), { refused: Boolean(answer.refused) });

/** A search that answers in pages (`total`, `limit`, `offset`) is read to its end, ten pages at most. */
async function searchItems(reader, address, first) {
  const listIn = (body) => (Array.isArray(body) ? body : Object.values(body ?? {}).find(Array.isArray));
  const items = [...(listIn(first) ?? [])];
  for (let page = 1; page < 10 && Number.isInteger(first?.total) && items.length < first.total; page += 1) {
    const next = new URL(address);
    next.searchParams.set('offset', String(items.length));
    const answer = await reader.read(next.href);
    const more = answer.state === 'ok' ? listIn(json(answer.text)) : null;
    if (!more?.length) throw stopped(`only ${items.length} of ${first.total} rows could be read`, answer);
    items.push(...more);
  }
  return items;
}

const FORMATS = {
  /** A page that is about us from top to bottom. */
  page: ({ text }) => {
    const page = readHtml(text);
    const { head, body, links } = page;
    if (isMissingPage(page)) return unread(NOT_THERE);
    if (words(body) < PAGE_WORDS || words(aboutUs(body)) < OUR_WORDS) return unread(NO_TEXT);
    return { lines: unique([...head, ...body]), links };
  },
  /** A long list, on a page or as plain text, in which we are one entry. */
  list: ({ text }) => {
    const html = /<html[\s>]/i.test(text) ? readHtml(text) : null;
    if (html && isMissingPage(html)) return unread(NOT_THERE);
    const lines = oursOf(html ? html.body : markdownLines(text));
    if (words(aboutUs(lines)) < ENTRY_WORDS) return unread(NO_TEXT);
    // A card may be drawn by a script, so our own addresses count wherever the page carries them.
    const links = html
      ? [...urlsIn(text).filter(onOurHost), ...html.anchors.filter((a) => NAME.test(a.href) || NAME.test(a.html)).map((a) => a.href)]
      : lines.flatMap(urlsIn);
    return { lines, links: links.filter((link) => NAME.test(link)) };
  },
  /** A plain text or Markdown file that is ours from top to bottom. */
  text: ({ text }) => {
    const lines = markdownLines(text);
    return /<html[\s>]/i.test(text) || words(aboutUs(lines)) < OUR_WORDS ? unread(NO_TEXT) : { lines, links: urlsIn(text), readme: text };
  },
  /** A search that answers with data. Only rows whose own address is on our domain are ours. */
  search: async ({ text }, place, reader) => {
    const first = json(text);
    if (!first || typeof first !== 'object') return unread(NOT_JSON);
    const ours = (await searchItems(reader, place.watch.address, first)).filter((item) => onOurHost(item.url));
    if (!ours.length) return { state: 'gone', why: 'the search answers, and no row in it is ours' };
    return { lines: unique([...texts(ours)].map(tidy).filter(Boolean)), links: unique([...texts(ours)].flatMap(urlsIn)), prices: pricesOf(ours), rows: ours.length };
  },
  /** Articles: each one is read in full. */
  articles: async ({ text }, place, reader) => {
    const list = json(text);
    if (!Array.isArray(list)) return unread(NOT_JSON);
    if (!list.length) return { state: 'gone', why: 'no article is listed' };
    const articles = [];
    for (const { id, title } of list) {
      const answer = await reader.read(new URL(`/api/articles/${id}`, place.watch.address).href);
      const body = answer.state === 'ok' ? json(answer.text)?.body_markdown : null;
      if (!body) throw stopped(`the article "${title}" could not be read (${answer.why ?? answer.status ?? 'no text'})`, answer);
      articles.push({ title, text: body });
    }
    return { articles, lines: [], links: [] };
  },
  npm: ({ text }) => {
    const doc = json(text);
    const version = doc?.['dist-tags']?.latest;
    if (!version) return unread(NOT_JSON);
    const readme = doc.readme ?? '';
    return { version, readme, lines: unique([doc.description ?? '', ...markdownLines(readme)].filter(Boolean)), links: urlsIn(readme) };
  },
  /** PyPI's release feed: version and one-line description. Its robots.txt closes the JSON address. */
  pypi: ({ text }) => {
    const item = /<item>([\s\S]*?)<\/item>/.exec(text)?.[1] ?? '';
    const field = (name) => tidy(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(item)?.[1] ?? '');
    return field('title') && field('description') ? { version: field('title'), lines: [field('description')], links: [] } : unread(NOT_JSON);
  },
  'mcp-registry': ({ text }) => {
    const server = json(text)?.server;
    if (!server?.version || !server.description) return unread(NOT_JSON);
    return { version: server.version, lines: [server.title, server.description].filter(Boolean).map(tidy), links: unique([...JSON.stringify(server).matchAll(/https?:\/\/[^"\s]+/g)].map((m) => m[0])) };
  },
  /** Our own catalogue file as published: every tool with its price. */
  catalogue: ({ text }) => {
    const tools = json(text)?.capabilities;
    if (!Array.isArray(tools) || !tools.length) return unread(NOT_JSON);
    return { slugs: tools.map((t) => t.slug), prices: tools.map((t) => ({ slug: t.slug, cents: t.price_cents })), lines: unique(tools.map((t) => tidy(`${t.name}: ${t.description}`))), links: [] };
  },
};

/** One place. Never throws: whatever goes wrong is `unread`, with the reason. */
export async function readPlace(place, reader) {
  const answer = await reader.read(place.watch.address);
  if (answer.state !== 'ok') return answer;
  try {
    const listing = await limited(() => FORMATS[place.watch.read](answer, place, reader));
    return { state: 'ok', url: answer.url, ...listing };
  } catch (error) {
    return unread(error.message, { url: answer.url, refused: Boolean(error.refused) });
  }
}
