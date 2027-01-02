/**
 * The CPSC recall register, read whole and searched here.
 *
 * The CPSC's API can only be asked one field at a time, with SQL `LIKE` and no
 * word boundaries, and a question it has not had lately takes it 2 to 25
 * seconds. Company names need five fields and several spellings, so a remote
 * search was slow and still missed names. The register is small: 10,144 recalls
 * on 2026-12-23, 28 MB, or 6 MB on the wire. So one copy is held per process, from
 * the first call or health check on and not from boot, and shared by all calls.
 * Only the fields that are matched on or returned are kept.
 *
 * A deploy empties that memory, and the CPSC has bad moments. So each good reading
 * is also saved in our database (lib/source-copies.ts), and a process without a
 * usable copy takes that one up first, with the date it was read and under the
 * same checks and the same 48 hours.
 *
 * A copy that is incomplete, garbled or too old is never searched: the call
 * fails uncharged. The register changes about weekly.
 */
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { dbErrorMessage } from "../../lib/db-error.js";
import { log, logWarn } from "../../lib/log.js";
import { readJsonWithLimit, ResourceLimitError } from "../../lib/resource-limits.js";
import { noteFewer, readSourceCopy, saveSourceCopy, type Fewer } from "../../lib/source-copies.js";
import { UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { isDescriptive, otherNames, plainText, readCompany, titleCompanies, type CompanyName } from "./cpsc-names.js";

const API = "https://www.saferproducts.gov/RestWebServices/Recall";
const SOURCE = "CPSC Recalls API";
/** Four parts, side by side: 2 to 6 seconds each when the source has not answered them lately, against 10 or more for the whole. */
const PARTS: ReadonlyArray<readonly [from: string, to: string]> = [
  ["1900-01-01", "1999-12-31"], ["2000-01-01", "2009-12-31"], ["2010-01-01", "2016-12-31"], ["2017-01-01", ""],
];
const MAX_PART_BYTES = 48 * 1024 * 1024;
const LOAD_MS = 60_000;
/** What a caller waits for a first copy. The reading goes on, so a later call finds it. A paid synchronous call has 15 seconds in all. */
const WAIT_MS = 11_000;
/** When the database has sent nothing after this, the CPSC is asked too, while there is time for it to answer. */
const SAVED_WAIT_MS = 3_000;
/** After this the saved copy is given up for this time, and the next call that needs one asks again. */
const SAVED_LATEST_MS = 20_000;
const SAVED_AS = "cpsc-register";
/** Goes up when `savedLine` changes. */
const FORMAT = 1;
const HOUR = 3_600_000;
const REFRESH_AFTER_MS = 12 * HOUR;
const RETRY_AFTER_MS = 10 * 60_000;
const TOO_OLD_MS = 48 * HOUR;
/**
 * 10,144 recalls on 2026-12-23, and it only grows. Raised from 10,000 on 2026-12-24: a first copy has none before it to
 * be compared with, and one without the newest 100 recalls would have been taken for whole.
 */
const FEWEST = 10_100;
/** The CPSC publishes every week. */
const NEWEST_WITHIN_DAYS = 45;
/** A register this much shorter than the copy is taken for a cut one, unless the source holds to it for a day. */
const MOST_LOST = 50;
const SHORTER_AFTER_MS = 24 * HOUR;

export type Role = "manufacturer" | "importer" | "distributor" | "seller";
export interface Party {
  role: Role;
  name: string;
  company: CompanyName;
  /** The company's names in plain words. */
  text: string;
  /** The other companies the entry names, in plain words: its owner, or a name in brackets. */
  others: string;
}
export interface Recall {
  id: number;
  number: string | null;
  date: string | null;
  title: string;
  description: string | null;
  hazard: string | null;
  url: string | null;
  products: Array<{ name: string | null; model: string | null; units: string | null }>;
  parties: Party[];
  /** The title in plain words. */
  titleText: string;
  /** Companies the title names as recalling or making the product. */
  titleNames: CompanyName[];
  /** Companies the title names as where it was sold. */
  titleSellers: CompanyName[];
  /** "Target stores nationwide from May 2024 ..." in plain words. */
  sales: string;
}
export interface Register { recalls: Recall[]; readAt: number; newest: string }

const bad = (detail: string, cause?: unknown) => new UpstreamUnavailableError(SOURCE, detail, { cause });

/** V8 keeps the whole string alive for a cut one, so a cut text is copied. */
const cut = (text: string, max: number) => (text.length > max ? Buffer.from(text.slice(0, max)).toString() : text);
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const names = (value: unknown): string[] =>
  (Array.isArray(value) ? value : []).map((v) => str((v as { Name?: unknown } | null)?.Name)).filter((n): n is string => n !== null);
const companies = (list: string[]): CompanyName[] => list.map(readCompany).map(({ full, shorter, possessive }) => ({ full, shorter, possessive })).filter((c) => c.full.some((n) => !isDescriptive(n)));

/** `Retailers` holds sales text and, since late 2026, the company itself. */
const isSalesText = (entry: string) =>
  /^sold\b|\b(?:stores?|online|nationwide|dealers?|retailers?|websites?|catalogs?)\b|\bfrom \w+ (?:\d{1,2}, )?\d{4}|\bfor (?:about|between|up to)\b|\$\d/i.test(entry)
  || !/,\s*of\s+\p{Lu}|\b(?:dba|d\/b\/a|inc|llc|ltd|corp|co)\b/iu.test(entry);

export function readRecall(raw: Record<string, unknown>): Recall {
  const title = str(raw.Title);
  if (!Number.isInteger(raw.RecallID) || (raw.RecallID as number) <= 0 || !title) {
    throw bad("a record came without its number or title", new Error(`RecallID ${JSON.stringify(raw.RecallID)}, Title ${JSON.stringify(raw.Title)?.slice(0, 200)}`));
  }
  const sellers = names(raw.Retailers);
  const party = (role: Role) => (name: string): Party => {
    const read = readCompany(name);
    const text = [...read.shown.values()].map(plainText).join("|");
    return { role, name, company: { full: read.full, shorter: read.shorter, possessive: read.possessive }, text, others: otherNames(name).filter((o) => !text.includes(o)).join("|") };
  };
  const date = str(raw.RecallDate);
  const description = str(raw.Description);
  const [hazard] = names(raw.Hazards);
  return {
    id: raw.RecallID as number,
    number: str(raw.RecallNumber),
    date: date && /^\d{4}-\d{2}-\d{2}/.test(date) ? date : null,
    title,
    description: description && cut(description, 500),
    hazard: hazard ? cut(hazard, 300) : null,
    url: str(raw.URL),
    products: (Array.isArray(raw.Products) ? raw.Products : []).map((p: Record<string, unknown> | null) => ({ name: str(p?.Name), model: str(p?.Model), units: str(p?.NumberOfUnits) })),
    parties: [
      ...names(raw.Manufacturers).map(party("manufacturer")),
      ...names(raw.Importers).map(party("importer")),
      ...names(raw.Distributors).map(party("distributor")),
      ...sellers.filter((s) => !isSalesText(s)).map(party("seller")),
    ],
    titleText: plainText(title),
    titleNames: companies(titleCompanies(title).by),
    titleSellers: companies(titleCompanies(title).soldBy),
    sales: sellers.filter(isSalesText).map(plainText).join("|"),
  };
}

/** What `readRecall` needs to give the same recall again, apart from a space at the end of a text that was cut. One line of the saved copy. */
function savedLine(raw: Record<string, unknown>, recall: Recall): string {
  const named = (value: unknown) => names(value).map((Name) => ({ Name }));
  return JSON.stringify({
    RecallID: recall.id, RecallNumber: recall.number, RecallDate: recall.date, LastPublishDate: str(raw.LastPublishDate), Title: recall.title,
    Description: recall.description, URL: recall.url, Hazards: recall.hazard ? [{ Name: recall.hazard }] : [],
    Products: recall.products.map((p) => ({ Name: p.name, Model: p.model, NumberOfUnits: p.units })),
    Manufacturers: named(raw.Manufacturers), Importers: named(raw.Importers), Distributors: named(raw.Distributors), Retailers: named(raw.Retailers),
  });
}

interface Part { recalls: Recall[]; published: string; lines: Buffer[] }

async function readPart([from, to]: readonly [string, string], deadline: AbortSignal): Promise<Part> {
  const query = new URLSearchParams({ format: "json", RecallDateStart: from, ...(to ? { RecallDateEnd: to } : {}) });
  const response = await fetch(`${API}?${query}`, {
    headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
    signal: deadline,
  });
  if (!response.ok) throw new UpstreamUnavailableError(SOURCE, `HTTP ${response.status}`, { code: `HTTP ${response.status}` });
  const data = await readJsonWithLimit<unknown>(response, MAX_PART_BYTES);
  if (!Array.isArray(data)) throw bad("the reply was not a list of recalls");
  // The CPSC's own failures arrive as HTTP 200 with a record: RecallID 0 and the error text as the title. Not asked again
  // here: a failed call is tried once more a second later (lib/do), and a copy in use has 36 hours left for it.
  const failure = data.find((r) => (r as { RecallID?: unknown } | null)?.RecallID === 0) as { Title?: unknown } | undefined;
  if (failure) throw bad("its own database gave an error", new Error(str(failure.Title) ?? "no text"));
  return readRows(data.length, (i) => {
    const raw = (data[i] ?? {}) as Record<string, unknown>;
    data[i] = null;
    return raw;
  }, true);
}

async function readRows(count: number, row: (i: number) => Record<string, unknown>, keepLines: boolean): Promise<Part> {
  const recalls: Recall[] = [], lines: Buffer[] = [];
  let published = "", text = "";
  for (let i = 0; i < count; i++) {
    const raw = row(i), recall = readRecall(raw);
    recalls.push(recall);
    const day = (str(raw.LastPublishDate) ?? "").slice(0, 10);
    if (day > published) published = day;
    if (keepLines) text += `${savedLine(raw, recall)}\n`;
    if (i % 200 === 199 || i === count - 1) {
      if (text) lines.push(Buffer.from(text));
      text = "";
      // Other calls are served by this process too.
      await new Promise((next) => setImmediate(next));
    }
  }
  return { recalls, published, lines };
}

/** Whether this can be the whole register, so that a name that is not in it can be called not found. */
export function checkRegister(recalls: Recall[], newest: string, now: number, previous: number): void {
  if (new Set(recalls.map((r) => r.id)).size !== recalls.length) throw bad("the same recall came twice");
  if (recalls.length < Math.max(FEWEST, previous - MOST_LOST)) throw bad(`only ${recalls.length} recalls came, fewer than the register holds`);
  const age = (now - Date.parse(newest)) / (24 * HOUR);
  if (!(age <= NEWEST_WITHIN_DAYS)) throw bad(`its newest entry is dated ${newest || "nothing"}`);
  // A renamed or emptied field would turn every company search into "none found".
  const share = (has: (r: Recall) => boolean) => recalls.filter(has).length / recalls.length;
  if (
    share((r) => r.parties.some((p) => p.role !== "seller")) < 0.9 || share((r) => r.titleNames.length > 0) < 0.7
    || share((r) => r.sales !== "") < 0.6 || share((r) => r.date !== null) < 0.99
  ) {
    throw bad("its records came without the names of companies, or without dates");
  }
}

let register: Register | null = null;
let loading: Promise<Register> | null = null;
let triedAt = 0;
/** The last reading failed, so a caller who has to wait is no longer waiting for a first one. */
let failed = false;
/** How many recalls the newest whole copy holds, in use here or only saved. A reading is compared with it. */
let held = 0;
/** The source has sent this many since then, fewer than that copy. */
let shorter: Fewer | null = null;
/** Goes up with every reset, so that a reading from before it is not taken over. */
let resets = 0;

const inDate = (copy: Register | null): copy is Register => copy !== null && Date.now() - copy.readAt < TOO_OLD_MS;

async function load(): Promise<{ fresh: Register; lines: Buffer[]; takenOver: boolean }> {
  const stop = new AbortController(), deadline = AbortSignal.any([AbortSignal.timeout(LOAD_MS), stop.signal]);
  try {
    const parts = await Promise.all(PARTS.map((part) => readPart(part, deadline)));
    const recalls = parts.flatMap((p) => p.recalls);
    const newest = parts.map((p) => p.published).sort()[parts.length - 1];
    const now = Date.now();
    checkRegister(recalls, newest, now, 0);
    if (recalls.length >= held - MOST_LOST) shorter = null;
    // Counted again from the start when still more is missing. The copy in use is given up at 48 hours, so there is time for this.
    else if (!shorter || recalls.length < shorter.records - MOST_LOST) {
      shorter = { records: recalls.length, since: now };
      noteFewer(SAVED_AS, shorter).catch((err) => { logWarn("cpsc-register-not-saved", "Since when the CPSC sends fewer recalls could not be saved; a deploy begins that day again", { err: inWords(err) }); });
    }
    const takenOver = shorter !== null && now - shorter.since >= SHORTER_AFTER_MS;
    if (takenOver) {
      logWarn("cpsc-register-shorter", "The CPSC has sent a shorter register for a day; it is taken over", { recalls: recalls.length, before: held });
      shorter = null;
    } else checkRegister(recalls, newest, now, held);
    log.info({ label: "cpsc-register-read", recalls: recalls.length, newest_entry: newest, first: !register }, "The CPSC register was read");
    return { fresh: { recalls, readAt: now, newest }, lines: parts.flatMap((p) => p.lines), takenOver };
  } catch (err) {
    // One part failed, so the others are not needed either.
    stop.abort();
    if (err instanceof UpstreamUnavailableError) throw err;
    if (err instanceof SyntaxError) throw bad("the reply was not JSON", err);
    if (err instanceof ResourceLimitError) throw bad("a reply was larger than the whole register", err);
    throw bad((err as Error | null)?.name === "TimeoutError" ? "timeout" : "the register could not be read", err);
  }
}

/** For the log. A failed query arrives wrapped in its own text; what the database said is inside. */
const inWords = (err: unknown) => dbErrorMessage(err).slice(0, 300);

async function save({ recalls, readAt }: Register, lines: Buffer[], takenOver: boolean): Promise<void> {
  const begunIn = resets;
  try {
    const data = await promisify(gzip)(Buffer.concat(lines));
    if (begunIn !== resets) return;
    // The saved copy could not be read in time, so this reading was never compared with it: then the fuller one stays, and is taken up.
    const kept = await saveSourceCopy(SAVED_AS, { format: FORMAT, readAt, records: recalls.length, data }, takenOver ? null : MOST_LOST);
    if (!kept && begunIn === resets) await takeSavedOnce();
  } catch (err) {
    logWarn("cpsc-register-not-saved", "The copy of the CPSC register could not be saved; the one in memory is used", { err: inWords(err) });
  }
}

const notBetter = (saved: { readAt: number; records: number }) =>
  register !== null && saved.readAt <= register.readAt && saved.records - MOST_LOST <= register.recalls.length;

/** Takes up the saved copy if it is newer or clearly fuller than the one here, and not too old. It is checked like a reading. */
async function takeSaved(): Promise<void> {
  const begunIn = resets;
  try {
    let timer: NodeJS.Timeout | undefined;
    // A connection that hangs without an error would otherwise keep every later call waiting for it.
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer from the database in ${SAVED_LATEST_MS / 1000} seconds`)), SAVED_LATEST_MS); });
    const saved = await Promise.race([readSourceCopy(SAVED_AS), late]).finally(() => clearTimeout(timer));
    if (begunIn !== resets || !saved || notBetter(saved)) return;
    held = saved.records;
    shorter = saved.fewer;
    if (saved.format !== FORMAT || Date.now() - saved.readAt >= TOO_OLD_MS) return;
    unpacking = true;
    const text = await promisify(gunzip)(saved.data, { maxOutputLength: MAX_PART_BYTES });
    let from = 0;
    const { recalls, published: newest } = await readRows(saved.records, () => {
      const end = text.indexOf(10, from), line = text.toString("utf8", from, end);
      from = end + 1;
      return JSON.parse(line) as Record<string, unknown>;
    }, false);
    if (from !== text.length) throw new Error("it holds more than its number of recalls");
    checkRegister(recalls, newest, Date.now(), 0);
    if (begunIn !== resets || notBetter(saved)) return;
    register = { recalls, readAt: saved.readAt, newest };
    log.info({ label: "cpsc-register-saved-copy-used", recalls: recalls.length, newest_entry: newest, read_at: new Date(saved.readAt).toISOString() }, "The saved copy of the CPSC register was taken up");
  } catch (err) {
    logWarn("cpsc-register-saved-copy-unusable", "The saved copy of the CPSC register could not be used; the register is read from the CPSC", { err: inWords(err) });
  }
}

let taking: Promise<void> | null = null;
/** The saved copy has come and is being unpacked. Reading the register beside that would only slow both. */
let unpacking = false;
const takeSavedOnce = () => (taking ??= takeSaved().finally(() => { taking = null; unpacking = false; }));

/** One reading at a time, shared by every call that needs it. A failure is logged here, because the callers may have stopped waiting. */
function reload(): Promise<Register> {
  if (!loading) {
    const begunIn = resets;
    loading = load()
      .then(({ fresh, lines, takenOver }) => {
        if (begunIn === resets) {
          failed = false;
          register = fresh;
          held = fresh.recalls.length;
          void save(fresh, lines, takenOver);
        }
        return fresh;
      })
      .finally(() => { if (begunIn === resets) loading = null; });
    loading.catch((err) => {
      failed ||= begunIn === resets;
      logWarn("cpsc-register-read-failed", "The CPSC register could not be read; a copy in use stays until it is 48 hours old", {
        err: err instanceof Error ? err.message : String(err), copy_in_use: register && new Date(register.readAt).toISOString(),
        // What the source sent or the network said, for us and not for the caller.
        ...(err instanceof Error && err.cause ? { cause: inWords(err.cause) } : {}),
      });
    });
  }
  return loading;
}

function refreshIfDue(): void {
  const now = Date.now();
  if (register && now - register.readAt > REFRESH_AFTER_MS && now - triedAt > RETRY_AFTER_MS) {
    triedAt = now;
    void reload();
  }
}

/** With no copy here: the saved one, and without that a reading. Shared by the calls that arrive together. */
async function firstCopy(): Promise<Register> {
  const saved = takeSavedOnce();
  let timer: NodeJS.Timeout | undefined;
  if (!loading) await Promise.race([saved, new Promise<void>((go) => { timer = setTimeout(go, SAVED_WAIT_MS); })]).finally(() => clearTimeout(timer));
  if (unpacking) await saved;
  if (inDate(register)) return register;
  const reading = reload();
  // The saved copy can still come, and it counts above all when the CPSC fails.
  return Promise.any([reading, saved.then(() => (inDate(register) ? register : reading))]).catch(() => {
    // degraded-ok: nothing is swallowed: both failed, and the reading's own error is thrown instead of a list of two.
    return reading;
  });
}

export async function getRegister(): Promise<Register> {
  if (inDate(register)) {
    refreshIfDue();
    return register;
  }
  let timer: NodeJS.Timeout | undefined;
  const patience = new Promise<never>((_, reject) => {
    // Not retried within the call: a second wait would not fit in its time. The first wording does not count against the
    // tool (PLATFORM_REFUSAL_PATTERNS in lib/circuit-breaker.ts), the second does: then the source may be down.
    const wait = failed ? "could not be read in time" : "is still being read";
    timer = setTimeout(() => reject(new UpstreamUnavailableError(SOURCE, `its register ${wait}; send the call again in a minute`, { retryable: false })), WAIT_MS);
  });
  const copy = await Promise.race([firstCopy(), patience]).finally(() => clearTimeout(timer));
  refreshIfDue();
  return copy;
}

/** For tests: forget the copy. */
export function resetRegister(): void {
  register = null;
  loading = null;
  triedAt = 0;
  failed = false;
  held = 0;
  shorter = null;
  taking = null;
  resets++;
}
