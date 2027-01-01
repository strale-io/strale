import { Readable, pipeline } from "node:stream";
import { createGunzip } from "node:zlib";
import { logWarn } from "../../lib/log.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../../lib/upstream-result.js";

/**
 * The two lists behind website-popularity, each about a million rows, read as
 * files and kept in this process's memory. A call sends nothing to the sources
 * once they are held, so 50 names cost the same as one.
 *
 *   - Chrome UX Report: how often people open a site in Chrome, in steps
 *     (top 1,000, 5,000, 10,000 …), published monthly by Google under CC BY 4.0.
 *     Google itself hands out the ranking only through BigQuery, which wants a
 *     billing account, so the file read here is the monthly copy of Google's
 *     table at github.com/zakird/crux-top-lists. It holds the first million.
 *   - Majestic Million: the million domains linked to from most networks, by
 *     Majestic under CC BY 3.0, republished daily. Read about once a week.
 *
 * A name is kept as a 64-bit hash in flat arrays, 44 MB for both lists, where
 * a Map of names would take several times that.
 */

/** The steps Chrome's list uses. Majestic's ranks are put in the same ones. */
export const BANDS = [1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];
/** A shorter file was cut off on the way, or is another file. */
export const MIN_ROWS = 900_000;
const CHROME_MONTHS_BACK = 4;
const MAJESTIC_MAX_AGE_DAYS = 60;

const CHROME = "Chrome UX Report top million";
const MAJESTIC = "Majestic Million";
const MAJESTIC_FILE = "https://downloads.majestic.com/majestic_million.csv.gz";

const DAY = 24 * 3_600_000;
/** A paid call has 15 seconds in all. A longer read goes on for the next caller. */
const CALLER_WAIT_MS = 11_000;
const READ_TIMEOUT_MS = 90_000;
const REST_AFTER_FAILURE_MS = 5 * 60_000;
const MAX_PACKED_BYTES = 120 * 1024 * 1024;
const MAX_LINE = 4_096;

// ─── A table of names ────────────────────────────────────────────────────────

let high = 0;
let low = 0;
/** cyrb53's two halves, left in `high` and `low`: returning a pair would make an object for every name. */
function hash(name: string): void {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  high = b >>> 0;
  // 0 marks an empty place.
  low = a >>> 0 || 1;
}

const PLACES = 1 << 21;

/** Names with one small number each, in open addressing. */
export class NameTable {
  private readonly highs = new Uint32Array(PLACES);
  private readonly lows = new Uint32Array(PLACES);
  size = 0;

  constructor(private readonly values: Uint8Array | Uint32Array) {}

  private place(name: string): number {
    hash(name);
    let at = high & (PLACES - 1);
    while (this.lows[at] !== 0 && (this.lows[at] !== low || this.highs[at] !== high)) at = (at + 1) & (PLACES - 1);
    return at;
  }

  /** 0 for a name that is not in the table. */
  get(name: string): number {
    return this.values[this.place(name)];
  }

  put(name: string, value: number): void {
    const at = this.place(name);
    if (this.lows[at] === 0) {
      if (++this.size > PLACES * 0.9) throw new RangeError("The name table is full.");
      this.lows[at] = low;
      this.highs[at] = high;
    }
    this.values[at] = value;
  }
}

// ─── Reading a file ──────────────────────────────────────────────────────────

const unusable = (label: string, detail: string) =>
  new UpstreamUnavailableError(label, detail, { code: "unexpected_reply", retryable: false });

/** Each line of a gzipped text file, a chunk at a time, so the thread is never held for long. */
async function eachLine(label: string, response: Response, onLine: (line: string, n: number) => void): Promise<number> {
  if (!response.body) throw unusable(label, "the reply had no content.");
  const text = createGunzip();
  pipeline(
    Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
    async function* (source: AsyncIterable<Uint8Array>) {
      let bytes = 0;
      for await (const chunk of source) {
        bytes += chunk.length;
        if (bytes > MAX_PACKED_BYTES) throw unusable(label, "the file was larger than this list can be.");
        yield chunk;
      }
    },
    text,
    () => { /* a failure ends `text`, so the loop below throws it */ },
  );
  // Both lists are plain ASCII: a name outside it is in its xn-- form.
  text.setEncoding("latin1");
  let rest = "";
  let n = 0;
  try {
    for await (const chunk of text as AsyncIterable<string>) {
      const block = rest + chunk;
      let from = 0;
      for (let end = block.indexOf("\n"); end !== -1; end = block.indexOf("\n", from)) {
        onLine(block.slice(from, block[end - 1] === "\r" ? end - 1 : end), n++);
        from = end + 1;
      }
      rest = block.slice(from);
      if (rest.length > MAX_LINE) throw unusable(label, "the file was not a list of lines.");
    }
  } catch (err) {
    // zlib's own words say nothing of whose file it was.
    if (/^Z_/.test(String((err as { code?: unknown } | null)?.code))) throw unusable(label, "the file could not be unpacked.");
    throw err;
  }
  if (rest) onLine(rest, n++);
  return n;
}

async function get(label: string, url: string): Promise<Response> {
  // unguarded-fetch-ok: both callers pass a fixed address
  return fetch(url, {
    headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT },
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  }).catch((err: unknown) => {
    throw fetchUnavailable(label, err);
  });
}

export interface HeldList {
  table: NameTable;
  /** A month for Chrome's list ("2026-11"), a day for Majestic's. */
  asOf: string;
  rows: number;
  /** When the file was read, in ms. */
  readAt: number;
}

/** The last `count` whole months before `now`, newest first. */
export function monthsBefore(now: Date, count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - i, 1)).toISOString().slice(0, 7));
}

/** Chrome's value holds two steps, counted from 1: the address itself, and the best of it and every address below it. */
export const ownStep = (value: number) => value & 15;
export const bestStep = (value: number) => value >> 4;
const better = (a: number, b: number) => (a === 0 ? b : Math.min(a, b));

/** The newest monthly list; the one already held when there is none newer. */
async function readChrome(held: HeldList | null): Promise<HeldList> {
  for (const month of monthsBefore(new Date(), CHROME_MONTHS_BACK)) {
    if (held?.asOf === month) return held;
    const response = await get(CHROME, `https://raw.githubusercontent.com/zakird/crux-top-lists/main/data/global/${month.replace("-", "")}.csv.gz`);
    if (response.status === 404) {
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw httpUnavailable(CHROME, response.status);
    const table = new NameTable(new Uint8Array(PLACES));
    const rows = await eachLine(CHROME, response, (line, n) => {
      if (n === 0) {
        if (line !== "origin,rank") throw unusable(CHROME, "the file had other columns than this list.");
        return;
      }
      const comma = line.lastIndexOf(",");
      const step = BANDS.indexOf(Number(line.slice(comma + 1))) + 1;
      const host = /^https?:\/\/(?:www\.)?([^/:,]+)(?::\d+)?$/.exec(line.slice(0, comma))?.[1];
      if (!step || !host) throw unusable(CHROME, `line ${n + 1} was not an address and a rank.`);
      const before = table.get(host);
      table.put(host, (better(bestStep(before), step) << 4) | better(ownStep(before), step));
      for (let dot = host.indexOf("."); dot !== -1; dot = host.indexOf(".", dot + 1)) {
        const parent = host.slice(dot + 1);
        // An ending such as "com" is no site. "co.uk" gets in, and a call never reads its best step.
        if (!parent.includes(".")) break;
        const above = table.get(parent);
        table.put(parent, (better(bestStep(above), step) << 4) | ownStep(above));
      }
    });
    if (rows - 1 < MIN_ROWS) throw unusable(CHROME, `the file held ${rows - 1} rows, and the list has a million.`);
    return { table, asOf: month, rows: rows - 1, readAt: Date.now() };
  }
  throw unusable(CHROME, "no list from the last four months could be read.");
}

async function readMajestic(): Promise<HeldList> {
  const response = await get(MAJESTIC, MAJESTIC_FILE);
  if (!response.ok) throw httpUnavailable(MAJESTIC, response.status);
  const changed = Date.parse(response.headers.get("last-modified") ?? "");
  if (!(Date.now() - changed < MAJESTIC_MAX_AGE_DAYS * DAY)) {
    await response.body?.cancel();
    throw unusable(MAJESTIC, `the file is older than ${MAJESTIC_MAX_AGE_DAYS} days or has no date.`);
  }
  const table = new NameTable(new Uint32Array(PLACES));
  const rows = await eachLine(MAJESTIC, response, (line, n) => {
    if (n === 0) {
      if (!line.startsWith("GlobalRank,TldRank,Domain,")) throw unusable(MAJESTIC, "the file had other columns than this list.");
      return;
    }
    const [rankText, , name] = line.split(",", 3);
    const rank = Number(rankText);
    if (!Number.isInteger(rank) || rank < 1 || !name?.includes(".")) throw unusable(MAJESTIC, `line ${n + 1} was not a rank and a domain.`);
    // Calls come without www., and a few hundred names, www.gov.uk among them, are listed with it.
    const key = name.replace(/^www\./, "");
    table.put(key, better(table.get(key), rank));
  });
  if (rows - 1 < MIN_ROWS) throw unusable(MAJESTIC, `the file held ${rows - 1} rows, and the list has a million.`);
  return { table, asOf: new Date(changed).toISOString().slice(0, 10), rows: rows - 1, readAt: Date.now() };
}

// ─── Keeping the lists ───────────────────────────────────────────────────────

/** One list in memory: read when first asked for, and read again in the background when due. */
class KeptList {
  private held: HeldList | null = null;
  private checkedAt = 0;
  private reading: Promise<HeldList> | null = null;
  private restUntil = 0;

  constructor(
    private readonly label: string,
    private readonly read: (held: HeldList | null) => Promise<HeldList>,
    private readonly refreshMs: number,
    /** Past this, a list whose refreshes keep failing is no longer an answer. */
    private readonly maxMs: number,
  ) {}

  /** Read the list, or join the read under way: never two at a time. */
  private start(): Promise<HeldList> {
    if (this.reading) return this.reading;
    const read = this.read(this.held)
      .then(
        (list) => {
          this.held = list;
          this.checkedAt = Date.now();
          return list;
        },
        (err: unknown) => {
          this.restUntil = Date.now() + REST_AFTER_FAILURE_MS;
          throw fetchUnavailable(this.label, err);
        },
      )
      .finally(() => {
        if (this.reading === read) this.reading = null;
      });
    // Handled here as well: a caller may have stopped waiting, or been answered from the older list.
    read.catch((err: unknown) => logWarn("website-popularity.read-failed", `${this.label} could not be read`, { error: String(err) }));
    this.reading = read;
    return read;
  }

  async get(): Promise<HeldList> {
    const age = Date.now() - this.checkedAt;
    const resting = this.restUntil > Date.now();
    if (this.held && age < this.maxMs) {
      if (age >= this.refreshMs && !resting) void this.start();
      return this.held;
    }
    if (resting && !this.reading) {
      const seconds = Math.ceil((this.restUntil - Date.now()) / 1000);
      throw new UpstreamUnavailableError(this.label, `the last read failed. Try again in ${seconds} seconds.`, { code: "resting", retryable: false, ownBudget: true });
    }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new UpstreamUnavailableError(this.label, "the list is still being read. Try again in 30 seconds.", { code: "list_being_read", retryable: false, ownBudget: true })),
        CALLER_WAIT_MS,
      );
    });
    return Promise.race([this.start(), late]).finally(() => clearTimeout(timer));
  }

  forget(): void {
    this.held = this.reading = null;
    this.checkedAt = this.restUntil = 0;
  }
}

const chrome = new KeptList(CHROME, readChrome, DAY, 7 * DAY);
const majestic = new KeptList(MAJESTIC, readMajestic, 7 * DAY, 30 * DAY);

/** Both lists. One without the other is half the answer that is sold, so it is a failure, and unbilled. */
export async function popularityLists(): Promise<{ chrome: HeldList; majestic: HeldList }> {
  const [c, m] = await Promise.all([chrome.get(), majestic.get()]);
  return { chrome: c, majestic: m };
}

/** Chrome's list alone, for a tool that does not use the other one. */
export const chromeList = (): Promise<HeldList> => chrome.get();

/** Tests only. */
export function forgetListsForTests(): void {
  chrome.forget();
  majestic.forget();
}
