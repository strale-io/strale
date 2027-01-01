/**
 * Polite reading of public pages for the weekly listings check.
 *
 * The rules, in one place so that no caller can skip them: a plain user agent, robots.txt
 * followed, one request at a time with a pause between two to the same host, no sign-in, and a
 * refusal is final. Only a broken connection or a server error is tried once more.
 */
export const USER_AGENT = 'listing-check/1.0';
/** The names whose robots.txt rules we follow: this reader's, and the documented one of our fetching tools. */
const ROBOT_NAMES = ['listing-check', 'stralebot'];
const PAUSE_MS = 2_000;
/** A site that asks for a longer pause than this is left to a person, not read faster than it wants. */
const MAX_PAUSE_MS = 30_000;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;

/**
 * The rules that apply to us, as RFC 9309 reads them. A name has its own groups, or else those for
 * `*`. We go by two names, this reader's and the one our own fetching tools document, and a page must
 * be open to both.
 */
export function parseRobots(text) {
  const groups = [];
  let group = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#', 1)[0];
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!group || group.started) groups.push((group = { agents: [], rules: [], delay: 0, started: false }));
      group.agents.push(value === '*' ? '*' : /^[a-z_-]*/.exec(value.toLowerCase())[0]);
    } else if (group && ['allow', 'disallow', 'crawl-delay'].includes(key)) {
      group.started = true;
      if (key === 'crawl-delay') group.delay = Number(value) || 0;
      else if (value) group.rules.push({ allow: key === 'allow', path: value });
    }
  }
  const chosen = ROBOT_NAMES.map((name) => {
    const named = groups.filter((g) => g.agents.includes(name));
    return named.length ? named : groups.filter((g) => g.agents.includes('*'));
  });
  return { rules: chosen.map((list) => list.flatMap((g) => g.rules)), delayMs: Math.max(0, ...chosen.flat().map((g) => g.delay)) * 1000 };
}

/** Whether `path` fits a robots.txt pattern (`*` is anything, a final `$` is the end), without ever going back. */
function fits(pattern, path) {
  const anchored = pattern.endsWith('$');
  const [first, ...rest] = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(first)) return false;
  if (!rest.length) return !anchored || path.length === first.length;
  const last = anchored ? rest.pop() : '';
  let at = first.length;
  for (const part of rest) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !anchored || (path.length - last.length >= at && path.endsWith(last));
}

/** For each of our names the longest matching rule decides; on a tie, allow. */
export function robotsAllow({ rules }, path) {
  return rules.every((own) => {
    let best = null;
    for (const rule of own) {
      if (!fits(rule.path, path)) continue;
      if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
    }
    return best ? best.allow : true;
  });
}

/**
 * True for an address on the open web. A redirect may point anywhere, so it is checked before it is
 * followed: no plain http, other port, sign-in, bare IP address or internal name, and never our own
 * API, where asking can start a tool.
 */
export function isSafe(address) {
  let url;
  try { url = new URL(address); } catch { return false; }
  const host = url.hostname;
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(host) && !/\.(?:local|localhost|internal|lan|home|arpa)$/.test(host)
    && !/^api\.strale\.(?:io|dev)$/.test(host);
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

/** Answers that say no. Nobody asks twice after one of these. */
const REFUSALS = [401, 403, 407, 429, 451];

/**
 * A reader with its own memory of hosts and pages. `read(url)` resolves to one of:
 *   { state: 'ok', url, text }              the page was read
 *   { state: 'gone', url, status }          404 or 410
 *   { state: 'unread', url, why, refused }  anything else; it never throws. `refused` is true when
 *                                           the site said no, so that a person must look
 * `limit(ms)` starts a new time limit for everything that is read from then on.
 */
export function createReader({ refused = [], fetcher = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const robots = new Map();
  const lastRequest = new Map();
  const pages = new Map();
  let queue = Promise.resolve();
  let deadline = Infinity;
  const late = () => now() >= deadline;

  async function request(url, delayMs = 0) {
    const { host } = new URL(url);
    const wait = (lastRequest.get(host) ?? -Infinity) + Math.max(PAUSE_MS, delayMs) - now();
    if (wait > 0) await sleep(wait);
    if (late()) return { error: new Error('the time for this place was up') };
    try {
      const response = await fetcher(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1, Math.min(TIMEOUT_MS, deadline - now()))),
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

  /** Where a redirect leads, or why it is not followed. */
  function nextAddress(answer, url) {
    if (!answer.location) return { why: `the site answered ${answer.status} without an address` };
    let next;
    try { next = new URL(answer.location, url).href; } catch { return { why: 'it redirects to something that is not an address' }; }
    if (isRefused(next, refused)) return { why: 'it redirects to a site that has refused automatic reading', refused: true };
    if (!isSafe(next)) return { why: 'it redirects to an address this check does not ask' };
    return { next };
  }

  async function loadRobots(origin) {
    let url = `${origin}/robots.txt`;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const answer = await withOneRetry(url);
      if (answer.error) return { blocked: 'the site could not be reached' };
      if (answer.status >= 300 && answer.status < 400) {
        const { next, why, refused: no } = nextAddress(answer, url);
        if (!next) return { blocked: `its robots.txt could not be read: ${why}`, refused: no };
        url = next;
        continue;
      }
      if (answer.status === 200) {
        const rules = parseRobots(answer.text);
        return rules.delayMs > MAX_PAUSE_MS ? { blocked: `its robots.txt asks for ${rules.delayMs / 1000} seconds between two requests, which is longer than this check waits`, refused: true } : rules;
      }
      if (REFUSALS.includes(answer.status) || answer.status >= 500) return { blocked: `its robots.txt answers ${answer.status}`, refused: answer.status < 500 };
      return { rules: [], delayMs: 0 };
    }
    return { blocked: 'its robots.txt redirects too many times' };
  }
  async function robotsFor(origin) {
    if (!robots.has(origin)) {
      const rules = await loadRobots(origin);
      if (late()) return rules;
      robots.set(origin, rules);
    }
    return robots.get(origin);
  }

  async function readOnce(start) {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const unread = (why, no = false) => ({ state: 'unread', url, why, refused: no });
      if (isRefused(url, refused)) return unread('this site has refused automatic reading, so it is not asked', true);
      if (!isSafe(url)) return unread('this check does not ask this address');
      const { origin, pathname, search } = new URL(url);
      const rules = await robotsFor(origin);
      if (rules.blocked) return unread(rules.blocked, Boolean(rules.refused));
      if (!robotsAllow(rules, pathname + search)) return unread('its robots.txt does not allow this page to be read', true);
      const answer = await withOneRetry(url, rules.delayMs);
      if (answer.error) return unread(`no usable answer (${answer.error.cause?.code ?? answer.error.message})`);
      if (answer.status >= 300 && answer.status < 400) {
        const { next, why, refused: no } = nextAddress(answer, url);
        if (!next) return unread(why, Boolean(no));
        url = next;
        continue;
      }
      if (answer.status === 404 || answer.status === 410) return { state: 'gone', url, status: answer.status };
      if (answer.status !== 200) return unread(`the site answered ${answer.status}`, REFUSALS.includes(answer.status));
      return { state: 'ok', url, text: answer.text };
    }
    return { state: 'unread', url, why: 'too many redirects', refused: false };
  }

  return {
    limit(ms) { deadline = now() + ms; },
    read(address) {
      const key = address.split('#')[0];
      if (!pages.has(key)) {
        queue = queue.then(() => readOnce(key)).catch((error) => ({ state: 'unread', url: key, why: error.message, refused: false }))
          .then((answer) => { if (answer.state === 'unread' && late()) pages.delete(key); return answer; });
        pages.set(key, queue);
      }
      return pages.get(key);
    },
  };
}
