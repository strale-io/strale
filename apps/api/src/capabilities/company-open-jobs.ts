import { registerCapability, type CapabilityInput } from "./index.js";
import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { InputShapeError, readBoundedInt } from "../lib/capability-input.js";
import { toBareHost, toFetchUrl } from "../lib/target-input.js";
import { parse } from "tldts";
import { findBoardOnSite, isMainAddress } from "./lib/careers-page.js";
import { resolveCountryOrThrow } from "./lib/iso-3166.js";
import {
  boardUrl, isRateLimit, otherSystem, parseBoardAddress, readBoard, SYSTEM_NAMES, SYSTEMS,
  type Board, type BoardAddress, type Job, type Workplace,
} from "./lib/job-boards.js";

/**
 * company-open-jobs: the jobs one company has open now, read from its own
 * public job board on Greenhouse, Ashby or Recruitee, with totals by team and
 * place.
 *
 * How the board is found:
 *   - a board address is used as it is;
 *   - a domain, or the address of a site's main or careers page (isMainAddress;
 *     any other is refused): the company's own pages are read for boards
 *     (lib/careers-page.ts), and one is used only if the board itself carries
 *     the domain's name (bearsName), and it has open jobs;
 *   - a name: the addresses a board of that name would have are asked. One is
 *     used only if the board itself names that company, and it has open jobs.
 *
 * A board that cannot be found, or that could be either of two, is an error
 * and is not charged. It never reads as "no open jobs". Zero jobs is answered
 * only for a board the caller named by its address.
 */

const TOTAL_TIME_MS = 13_000;
const DEFAULT_RETURNED = 50;
const MAX_RETURNED = 200;
const MAX_GROUPS = 50;
/** Share of a board's adverts that must name the company, where the board itself gives no company name. */
const MIN_MENTIONS = 0.5;

const SUPPORTED = "Greenhouse, Ashby or Recruitee";
const SEND_RIGHT_BOARD = "Send the address of the company's own job board as 'company'.";
const RIGHT_BOARD_OR_DOMAIN = "Send the board's address as 'company' if it is the right one. Otherwise send the company's domain.";
const SEND_ADDRESS = "Send the company's name instead, or its job-board address: open the company's careers page, follow one job, and send that address if it is on greenhouse.io, ashbyhq.com or recruitee.com.";

/**
 * Entries that ask people to leave their details and are not a job: "Join our
 * sales talent pool", "Open application". They are counted apart.
 */
const ROLE = "(?:manager|lead(?:er)?|head|director|specialist|engineer|developer|architect|analyst|scientist|designer|partner|coordinator|recruiter|sourcer|associate|assistant|executive|officer|consultant|strategist|administrator|advisor|adviser|representative|technician|owner|president|expert|intern|marketer|editor|producer|operator|buyer|planner|trainer|nurse|counsel|accountant)s?";
/** "Talent Community Manager" and "General Application Security Engineer" are jobs: a role follows, with no sign or preposition between. */
const NOT_A_ROLE = `(?!(?:\\s+(?!(?:for|in|to|as|at|from|of)\\b)[\\p{L}&/]+){0,3}?\\s+${ROLE}\\b)`;
const LEADS_IT = "(?<!\\b(?:head|director|manager|lead|vp|president) of (?:[\\p{L}&]+ ){0,3})";
const OPEN_APPLICATION = new RegExp(`${LEADS_IT}\\btalent (?:pool|community|network|pipeline)\\b${NOT_A_ROLE}|\\b(?:open|general|spontaneous|unsolicited|speculative) applications?\\b${NOT_A_ROLE}|${/\bexpressions? of interest\b|\binitiativbewerbung\b|\bspontanans[oö]kan\b|\bcandidature spontan[ée]e\b|\bopen sollicitatie\b|\bdon['’]t see (?:a|the|your|what)\b/.source}`, "iu");
const isJob = (job: Job) => !OPEN_APPLICATION.test(job.title);

type FoundBy = "address_given" | "company_website" | "company_name";

function readText(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new InputShapeError(`'${field}' must be a string.`);
  const clean = value.trim();
  if (clean.length > maxLength) throw new InputShapeError(`'${field}' must be at most ${maxLength} characters.`);
  return clean || null;
}

/** The first of these a caller filled in: agents guess field names. */
const firstValue = (input: CapabilityInput, ...keys: string[]): unknown =>
  keys.map((key) => input[key]).find((value) => value !== undefined && value !== null && value !== "");

registerCapability("company-open-jobs", async (input: CapabilityInput) => {
  const company = readText(firstValue(input, "company", "company_name", "domain", "url", "task"), "company", 2000);
  if (!company) throw inputRefusal("'company' must be a company name, its domain or the address of its job board.", "company", "Send 'company' as a name (Figma), a domain (example.com) or a job-board address.");
  const filters = {
    country: resolveCountryOrThrow(input.country),
    team: readText(input.team, "team", 100),
    keyword: readText(input.keyword, "keyword", 100),
  };
  const limit = readBoundedInt(input.limit, "limit", { min: 1, max: MAX_RETURNED, fallback: DEFAULT_RETURNED });

  const signal = AbortSignal.timeout(TOTAL_TIME_MS);
  const { board, foundBy, foundOn, note } = await findBoard(company, signal);
  const open = board.jobs.filter(isJob);
  const matching = open.filter((job) => matches(job, filters)).sort(newestFirst);
  const jobs = matching.slice(0, limit);
  const fetchedAt = new Date().toISOString();
  const filtered = Object.values(filters).some((f) => f !== null);
  const label = board.companyName ?? board.token;

  return {
    output: {
      company: board.companyName,
      board: { system: SYSTEM_NAMES[board.system], url: boardUrl(board), found_by: foundBy, found_on: foundOn },
      summary: summarise(label, board.system, open.length, matching, filtered),
      filters,
      open_jobs: open.length,
      open_applications: board.jobs.length - open.length,
      matching_jobs: matching.length,
      jobs_returned: jobs.length,
      truncated: matching.length > jobs.length,
      country_unknown_count: open.filter((job) => job.countries.length === 0).length,
      newest_published_at: matching.reduce<string | null>((newest, { published_at: at }) => (at && (!newest || at > newest) ? at : newest), null),
      published_last_30_days: matching.filter(({ published_at: at }) => at && Date.now() - Date.parse(at) <= 30 * 86_400_000).length,
      team_count: distinct(matching.map((job) => [job.team])),
      by_team: count(matching.map((job) => [job.team]), "team"),
      location_count: distinct(matching.map((job) => job.locations)),
      by_location: count(matching.map((job) => (job.locations.length ? job.locations : [null])), "location"),
      by_country: count(matching.map((job) => (job.countries.length ? job.countries : [null])), "country_code"),
      by_workplace: countWorkplaces(matching),
      jobs,
      notes: [...(note ? [note] : []), ...coverageNotes(board, foundBy)],
      attribution: `Jobs published by the company on its own job board, hosted by ${SYSTEM_NAMES[board.system]}. Each job links to the original advert. Strale is not affiliated with either.`,
      read_at: fetchedAt,
    },
    provenance: {
      source: `${SYSTEM_NAMES[board.system]} public job board`,
      source_url: boardUrl(board),
      fetched_at: fetchedAt,
      acquisition_method: "vendor_api",
      upstream_vendor: SYSTEM_NAMES[board.system],
    },
  };
});

// ─── Finding the board ───────────────────────────────────────────────────────

interface Found { board: Board; foundBy: FoundBy; foundOn: string | null; note: string | null }

async function findBoard(company: string, signal: AbortSignal): Promise<Found> {
  const address = webAddressOf(company);
  if (!address) return byName(company, signal);
  const named = parseBoardAddress(address);
  if (named) {
    const board = await readBoard(named, signal);
    if (board) return { board, foundBy: "address_given", foundOn: null, note: null };
    throw notFound(`${SYSTEM_NAMES[named.system]}'s public service has no board called ${named.token}`, "Check the address, or send the company's domain instead.");
  }
  const host = new URL(address).hostname;
  const unread = otherSystem(host);
  if (unread) throw unsupported(unread);
  // The makers' own websites are companies' websites; every other host of theirs is not.
  if (/(?<!^www)\.(?:greenhouse\.io|ashbyhq\.com|recruitee\.com)$/.test(host)) {
    throw notFound("this address does not lead to one company's board", SEND_ADDRESS);
  }
  if (!isMainAddress(address)) {
    throw inputRefusal("'company' must be a company name, the main address of a website or its careers page, or the address of a job board. This address is another page, which on a shared site can be another company's.", "company", "Send the main address of the company's own website, such as https://example.com, or the address of its own job board, as 'company'.");
  }
  return byWebsite(address, signal);
}

/** The value as a web address when it is one; null for a name. "Booking.com" is an address, "Node.js" is not. */
function webAddressOf(company: string): string | null {
  if (/\s/.test(company)) return null;
  const { domain, isIcann, isIp } = parse(toBareHost(company));
  const isAddress = /^(?:https?:|\[)/i.test(company) || isIp || (domain !== null && isIcann === true);
  if (!isAddress) return null;
  const address = toFetchUrl(company);
  if (!URL.canParse(address) || !toBareHost(company)) {
    throw inputRefusal("'company' must be a company name, a domain or a web address, and this address cannot be read.", "company", "Send 'company' as a domain such as example.com.");
  }
  return address;
}

/**
 * The names a board must carry to be that of this website's company: the
 * domain with or without its ending, so "example" or "example.com". None for a
 * host such as acme.example.com, which may belong to someone else.
 */
function siteNames(host: string): Set<string> {
  const { domain, domainWithoutSuffix } = parse(host, { allowPrivateDomains: true });
  const ownHost = host.replace(/^(?:www|careers?|jobs?)\./, "") === domain || host === domain;
  return new Set(ownHost ? [domainWithoutSuffix!, domain!].map(compact) : []);
}

/** A name for comparing with a domain: as plainName, and without spaces. */
const compact = (name: string) => plainName(name).replaceAll(" ", "");

/**
 * Whether the board itself says it is this website's: the company name it
 * gives is the domain's name, both compared as plainName writes them. Ashby
 * gives no company name, so there it is the name in the board's address. Where
 * on the website the board is named, and in what words, counts for nothing.
 */
const bearsName = (board: Board, names: Set<string>) => names.has(compact((board.system === "ashby" ? board.token : board.companyName) ?? ""));

async function byWebsite(address: string, signal: AbortSignal): Promise<Found> {
  const host = new URL(address).hostname;
  const names = siteNames(host);
  const isLikely = (board: BoardAddress) => names.has(compact(board.token));
  const { found, otherSystem: unread, pagesRead, failure } = await findBoardOnSite(address, isLikely, signal);
  const likely = found.filter(({ board }) => isLikely(board));
  if (likely.length > 1) throw several(`${host} leads to more than one job board of that name.`, likely.map(({ board }) => board));
  // One board at most is asked who it is. Ashby would not say.
  const candidate = likely[0] ?? (found.length === 1 && found[0]!.board.system !== "ashby" ? found[0]! : null);
  const board = candidate && (await readBoard(candidate.board, signal));
  if (candidate && board && bearsName(board, names)) {
    if (!board.jobs.some(isJob)) {
      throw notFound(`${candidate.page} leads to ${boardUrl(board)}, which lists no open jobs now. The company may publish them elsewhere`, SEND_RIGHT_BOARD);
    }
    return {
      board, foundBy: "company_website", foundOn: candidate.page,
      note: `The board was found on ${candidate.page}, and ${board.system === "ashby" ? "its address" : "the company name it gives"} is the same as the name of ${host}.`,
    };
  }
  // The page that was not read may name the right one.
  if (failure) throw failure;
  if (candidate && !board) throw notFound(`${candidate.page} leads to the job board ${boardUrl(candidate.board)}, which is not public or no longer exists`, SEND_ADDRESS);
  if (found.length) {
    const whose = board?.companyName ? `. That board belongs to ${board.companyName}, which is not the name of ${host}` : `, and nothing on a board there confirms that it is the one of ${host}`;
    throw notFound(`${found[0]!.page} leads to ${found.slice(0, 5).map((f) => boardUrl(f.board)).join(", ")}${whose}`, "If one of these is the company's own job board, send its address as 'company'.");
  }
  if (unread) throw unsupported(unread, host);
  const pages = pagesRead === 0 ? `${host} did not answer with a web page`
    : pagesRead === 1 ? `the one page read at ${host} does not lead to one on ${SUPPORTED}`
    : `none of the ${pagesRead} pages read at ${host} leads to one on ${SUPPORTED}`;
  throw notFound(`${pages}. This does not mean the company has no open jobs`, SEND_ADDRESS);
}

const LEGAL_FORM = /[\s,]+(?:inc|incorporated|corp|corporation|co|company|ltd|limited|llc|llp|plc|gmbh|ag|se|ab|as|asa|a\/s|aps|oy|oyj|bv|nv|sa|sas|sarl|srl|spa|sl|pty|pbc)\.?$/i;

function withoutLegalForm(name: string): string {
  let plain = name.trim();
  // "Tiffany & Co." is "Tiffany", not "Tiffany &".
  const cut = (value: string) => value.replace(LEGAL_FORM, "").replace(/\s*(?:&|\+|\band)$/i, "");
  while (LEGAL_FORM.test(plain) && cut(plain)) plain = cut(plain);
  return plain;
}

/** A company name for comparing: no legal form, accents, case or punctuation. */
export function plainName(name: string): string {
  return withoutLegalForm(name.replace(/\b([a-z])\.(?=[a-z]\b)/gi, "$1")).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

async function byName(name: string, signal: AbortSignal): Promise<Found> {
  const plain = plainName(name);
  const words = plain.split(" ").filter(Boolean);
  const tokens = [...new Set([words.join(""), words.join("-")])].filter((t) => /^[a-z0-9][a-z0-9-]{1,49}$/.test(t));
  if (!tokens.length) throw inputRefusal("'company' must be a company name in Latin letters, a domain or a job-board address.", "company", "Send 'company' as the company's domain, such as example.com.");

  const asked = SYSTEMS.flatMap((system) => tokens.map((token): BoardAddress => ({ system, token })));
  // A system that asks us to slow down ends the whole call: what is still under way is dropped.
  const stop = new AbortController();
  const answers = await Promise.allSettled(asked.map((address) => readBoard(address, AbortSignal.any([signal, stop.signal])).catch((err: unknown) => {
    if (!stop.signal.aborted && isRateLimit(err)) stop.abort(err);
    throw err;
  })));
  if (stop.signal.aborted) throw stop.signal.reason;
  const boards = answers.flatMap((a) => (a.status === "fulfilled" && a.value ? [a.value] : []));
  const failed = answers.flatMap((a, i) => (a.status === "rejected" ? [{ system: asked[i]!.system, reason: a.reason as unknown }] : []));
  const spelled = withoutLegalForm(name);
  const withJobs = boards.filter((b) => b.jobs.some(isJob));
  const evidence = new Map(withJobs.map((b) => [b, b.companyName ? null : b.mentions(spelled)]));
  const named = withJobs.filter((b) => (b.companyName ? plainName(b.companyName) === plain : !evidence.get(b)!.ordinaryWord && evidence.get(b)!.share >= MIN_MENTIONS));
  // Its adverts use the word all the time, whoever's board it is.
  const unclear = withJobs.filter((b) => evidence.get(b)?.ordinaryWord);

  if (unclear.length) {
    if (named.length) throw several(`more than one job board could belong to a company called ${name}.`, [...named, ...unclear]);
    throw notFound(
      `${boardUrl(unclear[0]!)} exists, but ${name} is also a word, place or tool that any company's adverts can name, so its adverts cannot confirm whose board it is`,
      RIGHT_BOARD_OR_DOMAIN,
    );
  }
  if (named.length > 1) throw several(`more than one job board belongs to a company called ${name}.`, named);
  if (named.length === 1) {
    const silent = [...new Set(failed.map((f) => SYSTEM_NAMES[f.system]))];
    return {
      board: named[0]!, foundBy: "company_name", foundOn: null,
      note: silent.length ? `${silent.join(" and ")} did not answer, so a board of another company with this name there would not have been noticed.` : null,
    };
  }
  // A system that did not answer may hold the board, so this is not "not found".
  if (failed.length) throw failed[0]!.reason;
  if (boards.length) {
    const other = boards[0]!;
    throw notFound(
      `nothing confirms a board as that of ${name}. ${boardUrl(other)} exists, but ${!other.jobs.some(isJob) ? "it lists no open jobs, so whose it is could not be checked" : other.companyName ? `it belongs to ${other.companyName}` : "its adverts do not name this company"}`,
      RIGHT_BOARD_OR_DOMAIN,
    );
  }
  throw notFound(
    `no board on ${SUPPORTED} goes by the name ${name}. This does not mean the company has no open jobs: it may use another system, or another name there`,
    "Send the company's domain, such as example.com, or the address of its job board.",
  );
}

// The openings below are the ones lib/capability-refusal.ts knows, so that a failure is read as "no answer
// for this company" and never as a fault, also where only its text is kept.
const notFound = (problem: string, fix: string) => new CapabilityRefusalError(`No confident job board match: ${problem}.`, { field: "company", fix });

const unsupported = (system: string, host?: string) => new CapabilityRefusalError(
  `'company' must be one whose job board is on ${SUPPORTED}. ${host ? `${host} leads to a job board` : "This board is"} on ${system}, which this tool does not read.`,
  { field: "company", fix: "Read the jobs on the company's own careers page." },
);

const several = (problem: string, boards: BoardAddress[]) => new CapabilityRefusalError(
  `Ambiguous company: ${problem} Boards: ${boards.slice(0, 5).map(boardUrl).join(", ")}.`,
  { field: "company", fix: "Send the address of the board you mean as 'company'." },
);

// ─── Filters and totals ──────────────────────────────────────────────────────

const fold = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Every word asked for starts a word of the text. */
function hasAllWords(text: string, asked: string): boolean {
  const words = fold(text).split(/[^\p{L}\p{N}+#]+/u);
  return fold(asked).split(/[^\p{L}\p{N}+#]+/u).filter(Boolean).every((a) => words.some((w) => w.startsWith(a)));
}

function matches(job: Job, { country, team, keyword }: { country: string | null; team: string | null; keyword: string | null }): boolean {
  const teams = [job.team, job.sub_team].filter(Boolean).join(" ");
  return (!country || job.countries.includes(country))
    && (!team || hasAllWords(teams, team))
    && (!keyword || hasAllWords(`${job.title} ${teams}`, keyword));
}

const newestFirst = (a: Job, b: Job) => (b.published_at ?? "").localeCompare(a.published_at ?? "");

/** Jobs per value, most first. A job with several places counts once in each. */
function count<K extends string>(values: Array<Array<string | null>>, name: K): Array<Record<K, string | null> & { jobs: number }> {
  const totals = new Map<string | null, number>();
  for (const value of values.flat()) totals.set(value, (totals.get(value) ?? 0) + 1);
  return [...totals].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, MAX_GROUPS)
    .map(([value, jobs]) => ({ [name]: value, jobs }) as Record<K, string | null> & { jobs: number });
}

const distinct = (values: Array<Array<string | null>>): number => new Set(values.flat().filter((value) => value !== null)).size;

function countWorkplaces(jobs: Job[]): Record<Workplace, number> {
  const totals: Record<Workplace, number> = { remote: 0, hybrid: 0, on_site: 0, not_stated: 0 };
  for (const job of jobs) totals[job.workplace]++;
  return totals;
}

function summarise(label: string, system: Board["system"], open: number, matching: Job[], filtered: boolean): string {
  const jobs = `${open} open ${open === 1 ? "job" : "jobs"}`;
  const where = `on its ${SYSTEM_NAMES[system]} job board`;
  if (!open) return `${label} lists no open jobs ${where} right now.`;
  const teams = count(matching.map((job) => [job.team]), "team").filter((t) => t.team).slice(0, 3).map((t) => `${t.team} (${t.jobs})`);
  const largest = matching.length > 1 && teams.length ? ` Largest teams: ${teams.join(", ")}.` : "";
  return `${filtered ? `${matching.length} of ${jobs} at ${label} ${matching.length === 1 ? "matches" : "match"} the filters` : `${label} lists ${jobs}`} ${where}.${largest}`;
}

function coverageNotes(board: Board, foundBy: FoundBy): string[] {
  const notes = ["Only this job board was read. Jobs the company publishes elsewhere are not included."];
  if (foundBy === "company_name") notes.push("The board was found by company name. Two companies can share a name, so check the board's address, or send the company's domain.");
  if (board.system === "greenhouse") notes.push("Greenhouse does not give the employment type or the salary in its job list, so both are null here. The advert may state them.");
  if (board.system === "ashby") notes.push("Ashby gives the date a job was published, not when it was last changed, so updated_at is null.");
  return notes;
}
