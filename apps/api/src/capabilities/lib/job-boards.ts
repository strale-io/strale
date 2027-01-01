/**
 * Public job boards, read through the address each job-board system publishes
 * for this: Greenhouse, Ashby and Recruitee. None needs a key or a login.
 *
 *   Greenhouse  developers.greenhouse.io/job-board.html
 *   Ashby       developers.ashbyhq.com/docs/public-job-posting-api
 *   Recruitee   docs.recruitee.com/reference/offers
 *
 * What each system's terms say is in lib/vendor-terms.data.json. Systems that
 * refuse automated reading, need a key or forbid reuse are not read at all:
 * an address on one of them is refused by name (OTHER_SYSTEMS).
 *
 * Only facts about a job leave this file. The advert text, the application
 * form, the recruiter mailbox Recruitee sends along and every other field stay
 * behind. An email address and most phone numbers typed into a title, team or
 * place are taken out; a person's name typed there is not recognised.
 */
import { readJsonWithLimit, ResourceLimitError } from "../../lib/resource-limits.js";
import { noSecondRun } from "../../lib/retry.js";
import { discardBody } from "../../lib/safe-fetch.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { resolveCountryAlpha2 } from "./iso-3166.js";
import { countriesIn, isPlace } from "./job-places.js";
import { ADVERT_TERMS, ORDINARY_WORDS } from "./ordinary-words.js";

export const SYSTEMS = ["greenhouse", "ashby", "recruitee"] as const;
export type System = (typeof SYSTEMS)[number];
export const SYSTEM_NAMES: Record<System, string> = { greenhouse: "Greenhouse", ashby: "Ashby", recruitee: "Recruitee" };

export interface BoardAddress { system: System; token: string }

export type Workplace = "remote" | "hybrid" | "on_site" | "not_stated";
export interface Salary { min: number | null; max: number | null; currency: string | null; period: string | null }
export interface Job {
  title: string;
  team: string | null;
  sub_team: string | null;
  locations: string[];
  countries: string[];
  workplace: Workplace;
  employment_type: string | null;
  salary: Salary | null;
  published_at: string | null;
  updated_at: string | null;
  url: string;
}
/** `share`: adverts that write the name with its capital. `ordinaryWord`: the name is also a word any advert can use. */
export interface Mentions { share: number; ordinaryWord: boolean }
const NO_MENTIONS: Mentions = { share: 0, ordinaryWord: false };
export interface Board extends BoardAddress {
  /** The company's name as the board gives it. Ashby gives none. */
  companyName: string | null;
  jobs: Job[];
  /** What the adverts say about the given company name. Only for a board that gives no company name. */
  mentions: (name: string) => Mentions;
}

/** Adverts come with their full text, so a board of several hundred jobs is large. */
const MAX_BOARD_BYTES = 24 * 1024 * 1024;
/** One board read; the longest measured took under two seconds. */
const BOARD_TIME_MS = 10_000;

// ─── Addresses ───────────────────────────────────────────────────────────────

/** A page naming more boards than this is a job directory, not a company's page. */
const MAX_BOARDS_PER_PAGE = 500;
const TOKEN = /^[a-z0-9][a-z0-9 ._&+'-]{0,79}$/i;
/** Recruitee's own addresses, which are not companies. */
const RECRUITEE_OWN = new Set(["www", "api", "app", "docs", "support", "help", "careers", "jobs", "static", "assets", "cdn", "blog", "status", "auth", "login", "info", "get", "go", "d", "s", "media"]);

export const boardUrl = ({ system, token }: BoardAddress): string =>
  system === "greenhouse" ? `https://boards.greenhouse.io/${encodeURIComponent(token)}`
  : system === "ashby" ? `https://jobs.ashbyhq.com/${encodeURIComponent(token)}`
  : `https://${token}.recruitee.com`;

const key = (b: BoardAddress) => `${b.system}:${b.token.toLowerCase()}`;

function segmentToken(segment: string | undefined): string | null {
  if (!segment) return null;
  let token: string;
  try {
    token = decodeURIComponent(segment);
  } catch {
    // degraded-ok: a broken percent sign is not a board address, and the caller is told none was found.
    return null;
  }
  return TOKEN.test(token) ? token : null;
}

/**
 * The board an address leads to, or null when it is not one of the three
 * systems' board addresses. Only the exact hosts that readBoard reads count:
 * the same token on a regional or other host is a different board.
 */
export function parseBoardAddress(address: string): BoardAddress | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.port) return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  const found = (system: System, segment: string | undefined) => {
    const token = segmentToken(segment);
    return token ? { system, token } : null;
  };
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    return path[0] === "embed" ? found("greenhouse", url.searchParams.get("for") ?? undefined) : found("greenhouse", path[0]);
  }
  if (host === "boards-api.greenhouse.io") return path[1] === "boards" ? found("greenhouse", path[2]) : null;
  if (host === "jobs.ashbyhq.com") return path[0] === "api" ? null : found("ashby", path[0]);
  if (host === "api.ashbyhq.com") return path[1] === "job-board" ? found("ashby", path[2]) : null;
  const tenant = /^([a-z0-9][a-z0-9-]{0,62})\.recruitee\.com$/.exec(host)?.[1];
  return tenant && !RECRUITEE_OWN.has(tenant) ? { system: "recruitee", token: tenant } : null;
}

/** Systems this tool does not read, so that an address on one gets a plain answer. */
const OTHER_SYSTEMS: Array<[RegExp, string]> = [
  // Its boards are not in the public service that is read here, and a board there can share its token with another company's.
  [/^(?:boards|job-boards|boards-api)\.(?!cdn\.)[a-z0-9-]+\.greenhouse\.io$/, "Greenhouse's EU or another regional service"],
  [/(^|\.)lever\.co$/, "Lever"],
  [/(^|\.)smartrecruiters\.com$/, "SmartRecruiters"],
  [/(^|\.)teamtailor\.com$/, "Teamtailor"],
  [/\.personio\.(?:de|com)$/, "Personio"],
  [/(^|\.)workable\.com$/, "Workable"],
  [/(^|\.)(?:myworkdayjobs|myworkdaysite|workday)\.com$/, "Workday"],
  [/(^|\.)icims\.com$/, "iCIMS"],
  [/(^|\.)bamboohr\.com$/, "BambooHR"],
  [/(^|\.)jobvite\.com$/, "Jobvite"],
  [/(^|\.)successfactors\.(?:com|eu)$/, "SuccessFactors"],
  [/(^|\.)taleo\.net$/, "Taleo"],
  // A customer's own address on these; the makers' own websites are not job boards.
  [/^ats\.rippling\.com$/, "Rippling"],
  [/^jobs\.gem\.com$/, "Gem"],
  [/^recruiting\.paylocity\.com$/, "Paylocity"],
  [/^recruiting\d*\.ultipro\.com$/, "UKG"],
  [/^(?!www\.)[^.]+\.breezy\.hr$/, "Breezy"],
  [/^(?!www\.)[^.]+\.applytojob\.com$/, "JazzHR"],
  [/^(?!www\.)[^.]+\.pinpointhq\.com$/, "Pinpoint"],
  [/^(?!www\.)[^.]+\.softgarden\.io$/, "softgarden"],
  [/^(?!www\.)[^.]+\.homerun\.co$/, "Homerun"],
];
export const otherSystem = (host: string): string | null => OTHER_SYSTEMS.find(([pattern]) => pattern.test(host))?.[1] ?? null;

/** The three systems' own job-board hosts, also where an address on them names no board. */
export const isBoardHost = (host: string): boolean => /^(?:(?:boards|job-boards|boards-api)\.greenhouse\.io|(?:jobs|api)\.ashbyhq\.com)$/.test(host);

/** A page's source with the addresses in scripts and in other addresses ("?u=https%3A%2F%2F…") written plainly. */
const plainSource = (html: string) => html.replace(/\\u002f|\\\//gi, "/").replace(/&amp;|\\u0026/gi, "&")
  .replace(/https?%(?:25)?3A%(?:25)?2F%(?:25)?2F[\w.%~-]{0,1000}/gi, (encoded) => ` ${encoded.replace(/%25/g, "%").replace(/%3A/gi, ":").replace(/%2F/gi, "/").replace(/%3F/gi, "?").replace(/%3D/gi, "=").replace(/%26/g, "&")} `);

/** A system this tool does not read, named in a page's source by an address of a customer's board ("jobs.lever.co"). */
export function otherSystemInSource(html: string): string | null {
  for (const [, found] of plainSource(html).matchAll(/\/\/([a-z0-9.-]{1,254})/gi)) {
    const host = found!.toLowerCase();
    // The makers' own websites ("lever.co", "www.lever.co") are no job boards. No host is longer than 253.
    if (host.length > 253 || host.startsWith("www.") || host.split(".").length < 3) continue;
    const system = otherSystem(host);
    if (system) return system;
  }
  return null;
}

/** Board addresses written anywhere in a page's source: links, frames, scripts and the data they hold. */
export function boardsInSource(html: string): BoardAddress[] {
  const source = plainSource(html);
  const found = new Map<string, BoardAddress>();
  // A whole host, not the end or the start of a longer one, and not a part of another address's path.
  const pattern = /(?<![\w%.-]|[^/]\/)(?:(?:boards|job-boards|boards-api)\.greenhouse\.io|(?:jobs|api)\.ashbyhq\.com|[a-z0-9][a-z0-9-]{0,62}\.recruitee\.com)(?!\.?[\w:-])(?:[/?][^\s"'<>\\)`]{0,300})?/gi;
  for (const [address] of source.matchAll(pattern)) {
    const board = parseBoardAddress(`https://${address}`);
    if (board && !found.has(key(board))) found.set(key(board), board);
    if (found.size === MAX_BOARDS_PER_PAGE) break;
  }
  return [...found.values()];
}

// ─── Reading ─────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
/** A plus sign or ten digits: "2026-2027" and a requisition number stay. */
const PHONE = /(?:\+\d|\b\d)(?:[\s().-]{0,2}\d){9,14}\b|\+\d(?:[\s().-]{0,2}\d){6,8}\b/g;

/** Dates, months and pay ranges, kept apart so that "01.09.2026-31.08.2027" and "50000-60000" are not read as phone numbers. */
const DAY = "(?:0?[1-9]|[12]\\d|3[01])", MONTH = "(?:0?[1-9]|1[0-2])", YEAR = "(?:19|20)\\d{2}";
const SHORT_DATE = `${DAY}[./]${MONTH}[./]\\d{2}`;
const ROUND = "[1-9](?:\\d{0,2}(?:[ .,']\\d{3})+|\\d{3,6})(?<=00)";
const NOT_A_PHONE = new RegExp(`((?<!\\d)(?:${[
  `${DAY}[./-]${MONTH}[./-]${YEAR}`, `${YEAR}[./-]${MONTH}(?:[./-]${DAY})?`, `${MONTH}[./-]${YEAR}`, `${SHORT_DATE}\\s?[-–]\\s?${SHORT_DATE}`,
].join("|")})(?!\\d)|(?<![+\\d]|\\d[\\s().-])${ROUND}\\s?[-–]\\s?${ROUND}(?![\\s().-]?\\d))`);

const withoutContacts = (value: string): string =>
  value.replace(EMAIL, "[contact removed]").split(NOT_A_PHONE).map((part, i) => (i % 2 ? part : part.replace(PHONE, "[contact removed]"))).join("");
const holdsContact = (value: unknown): boolean => typeof value === "string" && withoutContacts(value) !== value;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = withoutContacts(value).replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, 300) : null;
}

function webAddress(value: unknown): string | null {
  return typeof value === "string" && /^https?:\/\//i.test(value) && URL.canParse(value) ? value : null;
}

function moment(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  // Recruitee writes "2026-12-21 19:12:04 UTC".
  const time = new Date(value.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/, "$1T$2Z"));
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

const amount = (value: unknown): number | null => {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
};

/** A board as the system sends it, or null when the system says it has no such board. */
async function readJson(url: string, label: string, signal: AbortSignal): Promise<Row | null> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT }, redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(BOARD_TIME_MS)]) });
  } catch (err) {
    throw fetchUnavailable(label, err);
  }
  if (response.status === 404) {
    await discardBody(response, "company-open-jobs: no such board");
    return null;
  }
  if (!response.ok) {
    await discardBody(response, "company-open-jobs: board not served");
    const failure = httpUnavailable(label, response.status);
    // Asked to slow down: the rail does not run the tool again either.
    throw isRateLimit(failure) ? noSecondRun(failure) : failure;
  }
  try {
    const body = await readJsonWithLimit<unknown>(response, MAX_BOARD_BYTES, "company", "a company whose job board is");
    if (isRow(body)) return body;
  } catch (err) {
    if (err instanceof ResourceLimitError) throw err;
    throw err instanceof SyntaxError ? unreadable(label) : fetchUnavailable(label, err);
  }
  throw unreadable(label);
}

export const isRateLimit = (err: unknown): boolean => err instanceof UpstreamUnavailableError && err.code === "HTTP 429";

const unreadable = (label: string) =>
  new UpstreamUnavailableError(label, "the answer had an unexpected shape, so no jobs were read from it.", { code: "unexpected shape", retryable: false });

/** Rows that lack a title or an address are a changed source, not a shorter list. */
function complete(jobs: Array<Job | null>, label: string): Job[] {
  if (jobs.some((job) => job === null)) throw unreadable(label);
  return jobs as Job[];
}

function places(published: Array<{ text: string | null; country?: string | null }>): Pick<Job, "locations" | "countries"> {
  const locations = new Set<string>();
  const countries = new Set<string>();
  for (const place of published) {
    if (place.text) locations.add(place.text);
    if (place.country) countries.add(place.country);
    else if (place.text) for (const country of countriesIn(place.text)) countries.add(country);
  }
  return { locations: [...locations], countries: [...countries].sort() };
}

const country = (value: unknown): string | null => (typeof value === "string" ? resolveCountryAlpha2(value) : null);

async function greenhouse(token: string, signal: AbortSignal): Promise<Board | null> {
  // One request: every job once, under its department. The plain job list leaves the department out.
  const label = "Greenhouse job board";
  const body = await readJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/departments`, label, signal);
  if (!body) return null;
  if (!Array.isArray(body.departments)) throw unreadable(label);
  let companyName: string | null = null;
  const jobs = new Map<unknown, Job | null>();
  for (const department of rows(body.departments)) {
    // Department 0 is Greenhouse's own "No Department".
    const team = department.id === 0 ? null : text(department.name);
    for (const row of rows(department.jobs)) {
      if (jobs.has(row.id)) continue;
      companyName ??= text(row.company_name);
      const title = text(row.title);
      // A link can repeat the title. When that held a contact, the board's own address of the job is used: it has only the number.
      const url = holdsContact(row.title) && /^\d+$/.test(String(row.id)) ? `${boardUrl({ system: "greenhouse", token })}/jobs/${row.id}` : webAddress(row.absolute_url);
      const place = isRow(row.location) ? text(row.location.name) : null;
      jobs.set(row.id, title && url ? {
        title, team, sub_team: null,
        ...places((place ?? "").split(/\s*[•;|]\s*/).map((part) => ({ text: part || null }))),
        workplace: /\bhybrid\b/i.test(place ?? "") ? "hybrid" : /\bremote\b/i.test(place ?? "") ? "remote" : "not_stated",
        employment_type: null, salary: null,
        published_at: moment(row.first_published), updated_at: moment(row.updated_at), url,
      } : null);
    }
  }
  return { system: "greenhouse", token, companyName, jobs: complete([...jobs.values()], label), mentions: () => NO_MENTIONS };
}

const ASHBY_TYPES: Record<string, string> = { FullTime: "full_time", PartTime: "part_time", Intern: "internship", Contract: "contract", Temporary: "temporary" };
const ASHBY_WORKPLACES: Record<string, Workplace> = { Remote: "remote", Hybrid: "hybrid", OnSite: "on_site" };

/** The published salary, when one range covers it. Several ranges in one currency become their outer bounds. */
function ashbySalary(row: Row): Salary | null {
  if (row.shouldDisplayCompensationOnJobPostings !== true || !isRow(row.compensation)) return null;
  const parts = rows(row.compensation.summaryComponents).filter((c) => c.compensationType === "Salary");
  const currency = text(parts[0]?.currencyCode);
  const interval = text(parts[0]?.interval);
  if (!parts.length || parts.some((c) => c.currencyCode !== parts[0]!.currencyCode || c.interval !== parts[0]!.interval)) return null;
  const min = parts.map((c) => amount(c.minValue)), max = parts.map((c) => amount(c.maxValue));
  const low = min.includes(null) ? null : Math.min(...(min as number[]));
  const high = max.includes(null) ? null : Math.max(...(max as number[]));
  if (low === null && high === null) return null;
  return { min: low, max: high, currency, period: /^1 (YEAR|MONTH|WEEK|DAY|HOUR)$/.exec(interval ?? "")?.[1]?.toLowerCase() ?? null };
}

async function ashby(token: string, signal: AbortSignal): Promise<Board | null> {
  const label = "Ashby job board";
  const body = await readJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`, label, signal);
  if (!body) return null;
  if (!Array.isArray(body.jobs)) throw unreadable(label);
  // An unlisted job "should only be available via direct link", so it is left out.
  const listed = rows(body.jobs).filter((row) => row.isListed !== false);
  const place = (row: Row) => {
    const address = isRow(row.address) && isRow(row.address.postalAddress) ? row.address.postalAddress : {};
    return { text: text(row.location), country: country(address.addressCountry) };
  };
  const jobs = listed.map((row): Job | null => {
    const title = text(row.title);
    const url = webAddress(row.jobUrl);
    if (!title || !url) return null;
    const department = text(row.department), team = text(row.team);
    return {
      title, team: department ?? team, sub_team: department && team !== department ? team : null,
      ...places([place(row), ...rows(row.secondaryLocations).map(place)]),
      workplace: ASHBY_WORKPLACES[String(row.workplaceType)] ?? (row.isRemote === true ? "remote" : "not_stated"),
      employment_type: row.employmentType ? ASHBY_TYPES[String(row.employmentType)] ?? "other" : null,
      salary: ashbySalary(row),
      published_at: moment(row.publishedAt), updated_at: null, url,
    };
  });
  const adverts = listed.map((row) => (typeof row.descriptionPlain === "string" ? row.descriptionPlain : ""));
  return {
    system: "ashby", token, companyName: null, jobs: complete(jobs, label),
    mentions: (name) => mentionsIn(adverts, name, jobs.flatMap((job) => (job ? [job] : []))),
  };
}

/** What follows a tool or language in a title: "Python Developer", "SAP Solutions Consultant". */
const WORKS_WITH = /^(?:\S+ )?(?:developer|engineer|programmer|consultant|administrator|admin|architect|specialist|expert|analyst)s?\b/;

/** A word starts with a capital, or holds one or a digit, as "iRobot" and "n8n" do. */
const isNameLike = (word: string) => /[\p{Lu}\p{N}]/u.test(word);

/**
 * How adverts write a name. Ashby gives no company name, so this is the only
 * evidence, and "Scale", "Remote" or "Ramp" is in many companies' adverts. A
 * name counts where its first and last word look like a name. It proves nothing
 * when it is an ordinary word, by the list or because these adverts also write
 * it without a capital, when it is a place ("Berlin"), or when it is something
 * people work with ("Python"), by the list or because a title here says so.
 */
export function mentionsIn(adverts: string[], name: string, jobs: Array<Pick<Job, "title" | "locations">> = []): Mentions {
  const words = name.split(/\s+/).filter(Boolean);
  if (!adverts.length || !words.length) return NO_MENTIONS;
  // Not inside a longer word, an address or a handle: "figma" in www.figma.com is no lower-case use.
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}@/_.-])${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")}(?![\\p{L}\\p{N}@/_]|[.-][\\p{L}\\p{N}])`, "giu");
  let named = 0, lowerCase = false;
  for (const advert of adverts) {
    let inThis = false;
    for (const [written] of advert.matchAll(pattern)) {
      const parts = written.split(/\s+/);
      if (isNameLike(parts[0]!) && isNameLike(parts.at(-1)!)) inThis = true;
      else if (parts.every((part) => !isNameLike(part))) lowerCase = true;
    }
    if (inThis) named++;
  }
  const plain = words.join(" ").toLowerCase();
  const wordsIn = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu, " ").trim()} `;
  const asked = wordsIn(name).trim();
  const inWork = jobs.some((job) => job.locations.some((place) => wordsIn(place).includes(` ${asked} `))
    || wordsIn(job.title).split(` ${asked} `).slice(1).some((after) => WORKS_WITH.test(after)));
  return { share: named / adverts.length, ordinaryWord: lowerCase || inWork || ORDINARY_WORDS.has(plain) || ADVERT_TERMS.has(plain) || isPlace(name) };
}

function recruiteeType(code: unknown): string | null {
  if (typeof code !== "string" || !code) return null;
  if (/intern|trainee/.test(code)) return "internship";
  if (/fixed_term|temporary/.test(code)) return "temporary";
  if (/freelance|contract/.test(code)) return "contract";
  if (/^full_?time/.test(code)) return "full_time";
  return /^part_?time/.test(code) ? "part_time" : "other";
}

function recruiteeSalary(value: unknown): Salary | null {
  if (!isRow(value)) return null;
  const min = amount(value.min), max = amount(value.max);
  return min === null && max === null ? null : { min, max, currency: text(value.currency), period: text(value.period) };
}

/** The advert's address repeats its title. Where that holds a contact, the link opens the company's careers site instead. */
function recruiteeLink(row: Row): string | null {
  const url = webAddress(row.careers_url);
  if (!url) return null;
  const { origin, pathname } = new URL(url);
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // degraded-ok: a broken percent sign; the path is checked as it is written.
  }
  return holdsContact(row.title) || holdsContact(path) ? origin : url;
}

async function recruitee(token: string, signal: AbortSignal): Promise<Board | null> {
  // The token is part of the host name here.
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/i.test(token)) return null;
  const label = "Recruitee careers site";
  const body = await readJson(`https://${token}.recruitee.com/api/offers/`, label, signal);
  if (!body) return null;
  if (!Array.isArray(body.offers)) throw unreadable(label);
  const offers = rows(body.offers);
  const jobs = offers.map((row): Job | null => {
    const title = text(row.title);
    const url = recruiteeLink(row);
    if (!title || !url) return null;
    const sites = rows(row.locations).length ? rows(row.locations) : [row];
    return {
      title, team: text(row.department), sub_team: null,
      ...places(sites.map((site) => {
        const parts = [text(site.city), text(site.country)].filter((part): part is string => part !== null);
        return { text: [...new Set(parts)].join(", ") || null, country: country(site.country_code) ?? country(site.country) };
      })),
      workplace: row.remote === true ? "remote" : row.hybrid === true ? "hybrid" : row.on_site === true ? "on_site" : "not_stated",
      employment_type: recruiteeType(row.employment_type_code),
      salary: recruiteeSalary(row.salary),
      published_at: moment(row.published_at), updated_at: moment(row.updated_at), url,
    };
  });
  return { system: "recruitee", token, companyName: text(offers[0]?.company_name), jobs: complete(jobs, label), mentions: () => NO_MENTIONS };
}

const READERS = { greenhouse, ashby, recruitee };

/** The board's open jobs, or null when the system has no board at this address. Any other failure throws. */
export const readBoard = ({ system, token }: BoardAddress, signal: AbortSignal): Promise<Board | null> => READERS[system](token, signal);
