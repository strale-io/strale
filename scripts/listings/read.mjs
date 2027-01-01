/**
 * Turns what a place answered into the parts the check compares:
 *   lines   text about us, one sentence or table row each
 *   links   addresses it links to
 *   prices  { slug, cents } or { slug, usd } it states as data
 *   slugs   tools it lists one by one (only when it lists them as data)
 *   version, readme   for packages and registries
 *
 * An answer without our name in it becomes `unread`, never an empty listing: a page that is drawn
 * by scripts, a bot check and a removed entry all look like that, and none of them is "right".
 */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#8599': '' };
const decode = (text) => text.replace(/&(#?\w+);/g, (whole, name) => ENTITIES[name] ?? whole);
const tidy = (text) => decode(text).replace(/\s+/g, ' ').trim();
const unique = (list) => [...new Set(list)];
const NAME = /strale/i;
const NO_NAME = 'the answer does not mention Strale: the page may be empty, drawn by scripts or a bot check, or the listing may be gone';

/** Visible text of an HTML page, one line per block and one per table row, plus its title and descriptions. */
export function htmlLines(html) {
  const head = [...html.matchAll(/<title[^>]*>([^<]*)|<meta\b[^>]*>/gi)].map(([tag, title]) => {
    if (title !== undefined) return title;
    if (!/(?:name|property)=["'](?:description|og:description|twitter:description)["']/i.test(tag)) return '';
    return /content="([^"]*)"|content='([^']*)'/i.exec(tag)?.slice(1).find(Boolean) ?? '';
  });
  const body = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(style|noscript|svg|title)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<tr\b[\s\S]*?<\/tr>/gi, (row) => `\n${row.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')}\n`)
    .replace(/<\/?(?:a|b|i|em|strong|code|span|wbr|small|mark)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '\n');
  // Nobody writes a sentence of thousands of characters: that is program code the page carries along.
  return unique([...head, ...body.split('\n')].map(tidy).filter((line) => line && line.length <= 3000));
}

const hrefs = (html) => [...html.matchAll(/\bhref=["']([^"'#][^"']*)["']/gi)].map((m) => decode(m[1]));
const urlsIn = (text) => [...text.matchAll(/https?:\/\/[^\s"'<>()[\]`\\]+/g)].map((m) => m[0].replace(/[.,;:*]+$/, ''));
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

/** A search that answers in pages (`total`, `limit`, `offset`) is read to its end, ten pages at most. */
async function searchItems(reader, address, first) {
  const listIn = (body) => (Array.isArray(body) ? body : Object.values(body ?? {}).find(Array.isArray));
  const items = [...(listIn(first) ?? [])];
  for (let page = 1; page < 10 && Number.isInteger(first?.total) && items.length < first.total; page += 1) {
    const next = new URL(address);
    next.searchParams.set('offset', String(items.length));
    const answer = await reader.read(next.href);
    const more = answer.state === 'ok' ? listIn(json(answer.text)) : null;
    if (!more?.length) throw new Error(`only ${items.length} of ${first.total} rows could be read`);
    items.push(...more);
  }
  return items;
}

const FORMATS = {
  /** A page that is about us from top to bottom. */
  page: ({ text }) => {
    const lines = htmlLines(text);
    return lines.some((line) => NAME.test(line)) ? { lines, links: hrefs(text) } : unread(NO_NAME);
  },
  /** A long list, on a page or as plain text, in which we are one entry. */
  list: ({ text }) => {
    const html = /<html[\s>]/i.test(text);
    const lines = oursOf(html ? htmlLines(text) : markdownLines(text));
    if (!lines.length) return unread(NO_NAME);
    // A card may be drawn by a script, so our own addresses count wherever the page carries them.
    const links = html
      ? [...urlsIn(text).filter(onOurHost), ...[...text.matchAll(/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)].filter((m) => NAME.test(m[0])).map((m) => decode(m[1]))]
      : lines.flatMap(urlsIn);
    return { lines, links: links.filter((link) => NAME.test(link)) };
  },
  /** A plain text or Markdown file that is ours from top to bottom. */
  text: ({ text }) => (NAME.test(text) ? { lines: markdownLines(text), links: urlsIn(text), readme: text } : unread(NO_NAME)),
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
      if (!body) throw new Error(`the article "${title}" could not be read (${answer.why ?? answer.status ?? 'no text'})`);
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
    return field('title') ? { version: field('title'), lines: [field('description')].filter(Boolean), links: [] } : unread(NOT_JSON);
  },
  'mcp-registry': ({ text }) => {
    const server = json(text)?.server;
    if (!server?.version) return unread(NOT_JSON);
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
    const listing = await FORMATS[place.watch.read](answer, place, reader);
    return { state: 'ok', url: answer.url, ...listing };
  } catch (error) {
    return unread(error.message, { url: answer.url });
  }
}
