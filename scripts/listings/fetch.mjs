/**
 * Polite reading of public pages for the weekly listings check.
 *
 * The rules, in one place so that no caller can skip them: a plain user agent, robots.txt
 * followed, one request at a time with a pause between two to the same host, no sign-in, and a
 * refusal is final. Only a broken connection or a server error is tried once more.
 */
export const USER_AGENT = 'listing-check/1.0';
/** The name sites use for this reader in robots.txt. */
const ROBOT_NAME = 'listing-check';
const PAUSE_MS = 2_000;
const MAX_PAUSE_MS = 30_000;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The rules that apply to us, as RFC 9309 reads them: our own group if there is one, else `*`. */
export function parseRobots(text) {
  const groups = [];
  let group = null;
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/#.*/, ''));
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === 'user-agent') {
      if (!group || group.started) groups.push((group = { agents: [], rules: [], delay: 0, started: false }));
      group.agents.push(value.toLowerCase());
    } else if (group && ['allow', 'disallow', 'crawl-delay'].includes(key)) {
      group.started = true;
      if (key === 'crawl-delay') group.delay = Number(value) || 0;
      else if (value) group.rules.push({ allow: key === 'allow', path: value });
    }
  }
  const named = groups.filter((g) => g.agents.includes(ROBOT_NAME));
  const chosen = named.length ? named : groups.filter((g) => g.agents.includes('*'));
  return { rules: chosen.flatMap((g) => g.rules), delayMs: Math.max(0, ...chosen.map((g) => g.delay)) * 1000 };
}

/** The longest matching rule decides; on a tie, allow. */
export function robotsAllow({ rules }, path) {
  let best = null;
  for (const rule of rules) {
    const anchored = rule.path.endsWith('$');
    const body = (anchored ? rule.path.slice(0, -1) : rule.path).split('*').map(escapeRegex).join('.*');
    if (!new RegExp(`^${body}${anchored ? '$' : ''}`).test(path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

/** True when `url` is on the list of places that have refused us. An entry is a host, with an optional path start. */
export function isRefused(url, refused) {
  const { hostname, pathname } = new URL(url);
  return refused.some((entry) => {
    const [name, ...path] = entry.split('/');
    return (hostname === name || hostname.endsWith(`.${name}`)) && pathname.startsWith(`/${path.join('/')}`);
  });
}

async function bodyText(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error(`the answer is larger than ${MAX_BYTES / 1024 / 1024} MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * A reader with its own memory of hosts and pages. `read(url)` resolves to one of:
 *   { state: 'ok', url, text }      the page was read
 *   { state: 'gone', url, status }  404 or 410
 *   { state: 'unread', url, why }   anything else; it never throws
 */
export function createReader({ refused = [], fetcher = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const robots = new Map();
  const lastRequest = new Map();
  const pages = new Map();
  let queue = Promise.resolve();

  async function request(url, delayMs = 0) {
    const { host } = new URL(url);
    const wait = (lastRequest.get(host) ?? -Infinity) + Math.min(MAX_PAUSE_MS, Math.max(PAUSE_MS, delayMs)) - now();
    if (wait > 0) await sleep(wait);
    try {
      const response = await fetcher(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json;q=0.9,*/*;q=0.5' },
      });
      return { status: response.status, location: response.headers.get('location'), text: await bodyText(response) };
    } catch (error) {
      return { error };
    } finally {
      lastRequest.set(host, now());
    }
  }

  async function withOneRetry(url, delayMs) {
    const first = await request(url, delayMs);
    if (!first.error && first.status < 500) return first;
    await sleep(10_000);
    return request(url, delayMs);
  }

  async function robotsFor(origin) {
    if (!robots.has(origin)) {
      const answer = await withOneRetry(`${origin}/robots.txt`);
      let rules;
      if (answer.error) rules = { blocked: 'the site could not be reached' };
      else if (answer.status === 200) rules = parseRobots(answer.text);
      else if ([401, 403, 429].includes(answer.status) || answer.status >= 500) rules = { blocked: `its robots.txt answers ${answer.status}` };
      else rules = { rules: [], delayMs: 0 };
      robots.set(origin, rules);
    }
    return robots.get(origin);
  }

  async function readOnce(start) {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (isRefused(url, refused)) return { state: 'unread', url, why: 'this site has refused automatic reading, so it is not asked' };
      const { origin, pathname, search } = new URL(url);
      const rules = await robotsFor(origin);
      if (rules.blocked) return { state: 'unread', url, why: rules.blocked };
      if (!robotsAllow(rules, pathname + search)) return { state: 'unread', url, why: 'its robots.txt does not allow this page to be read' };
      const answer = await withOneRetry(url, rules.delayMs);
      if (answer.error) return { state: 'unread', url, why: `no usable answer (${answer.error.cause?.code ?? answer.error.message})` };
      if (answer.status >= 300 && answer.status < 400 && answer.location) {
        url = new URL(answer.location, url).href;
        continue;
      }
      if (answer.status === 404 || answer.status === 410) return { state: 'gone', url, status: answer.status };
      if (answer.status !== 200) return { state: 'unread', url, why: `the site answered ${answer.status}` };
      return { state: 'ok', url, text: answer.text };
    }
    return { state: 'unread', url, why: 'too many redirects' };
  }

  return {
    read(address) {
      const key = address.split('#')[0];
      if (!pages.has(key)) {
        queue = queue.then(() => readOnce(key)).catch((error) => ({ state: 'unread', url: key, why: error.message }));
        pages.set(key, queue);
      }
      return pages.get(key);
    },
  };
}
