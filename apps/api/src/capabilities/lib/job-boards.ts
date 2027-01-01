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
 * behind, and an email address or phone number typed into a title, team or
 * place is taken out.
 */
import { readJsonWithLimit, ResourceLimitError } from "../../lib/resource-limits.js";
import { discardBody } from "../../lib/safe-fetch.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { resolveCountryAlpha2 } from "./iso-3166.js";
import { countriesIn } from "./job-places.js";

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
export interface Board extends BoardAddress {
  /** The company's name as the board gives it. Ashby gives none. */
  companyName: string | null;
  jobs: Job[];
  /** Share of adverts whose text names the given company. Only for a board that gives no company name. */
  mentions: (name: string) => number;
}

/** Adverts come with their full text, so a board of several hundred jobs is large. */
const MAX_BOARD_BYTES = 24 * 1024 * 1024;
/** One board read; the longest measured took under two seconds. */
const BOARD_TIME_MS = 10_000;

// ─── Addresses ───────────────────────────────────────────────────────────────

const TOKEN = /^[a-z0-9][a-z0-9 ._&+'-]{0,79}$/i;
/** Recruitee's own addresses, which are not companies. */
const RECRUITEE_OWN = new Set(["www", "api", "app", "docs", "support", "help", "careers", "jobs", "static", "assets", "cdn", "blog", "status", "auth", "login", "info", "get", "go", "d", "s", "media"]);

export const boardUrl = ({ system, token }: BoardAddress): string =>
  system === "greenhouse" ? `https://boards.greenhouse.io/${encodeURIComponent(token)}`
  : system === "ashby" ? `https://jobs.ashbyhq.com/${encodeURIComponent(token)}`
  : `https://${token}.recruitee.com`;

const key = (b: BoardAddress) => `${b.system}:${b.token.toLowerCase()}`;
export const uniqueBoards = (boards: BoardAddress[]): BoardAddress[] => [...new Map(boards.map((b) => [key(b), b])).values()];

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

/** The board an address leads to, or null when it is not one of the three systems' board addresses. */
export function parseBoardAddress(address: string): BoardAddress | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  const found = (system: System, segment: string | undefined) => {
    const token = segmentToken(segment);
    return token ? { system, token } : null;
  };
  if (/^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/.test(host)) {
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
];
export const otherSystem = (host: string): string | null => OTHER_SYSTEMS.find(([pattern]) => pattern.test(host))?.[1] ?? null;

/** Board addresses written anywhere in a page's source: links, frames, scripts and the data they hold. */
export function boardsInSource(html: string): BoardAddress[] {
  const source = html.replace(/\\u002f|\\\//gi, "/").replace(/&amp;|\\u0026/gi, "&");
  const found: BoardAddress[] = [];
  const pattern = /\b(?:(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io|boards-api\.greenhouse\.io|jobs\.ashbyhq\.com|api\.ashbyhq\.com|[a-z0-9][a-z0-9-]{0,62}\.recruitee\.com)(?:[/?][^\s"'<>\\)`]{0,300})?/gi;
  for (const [address] of source.matchAll(pattern)) {
    const board = parseBoardAddress(`https://${address}`);
    if (board) found.push(board);
  }
  return uniqueBoards(found);
}

// ─── Reading ─────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
/** A plus sign or ten digits: "2026-2027" and a requisition number stay. */
const PHONE = /(?:\+\d|\b\d)(?:[\s().-]{0,2}\d){9,14}\b|\+\d(?:[\s().-]{0,2}\d){6,8}\b/g;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(EMAIL, "[contact removed]").replace(PHONE, "[contact removed]").replace(/\s+/g, " ").trim();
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
    throw httpUnavailable(label, response.status);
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
      const url = webAddress(row.absolute_url);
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
  return { system: "greenhouse", token, companyName, jobs: complete([...jobs.values()], label), mentions: () => 0 };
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
  const adverts = listed.map((row) => (typeof row.descriptionPlain === "string" ? row.descriptionPlain.toLowerCase() : ""));
  return {
    system: "ashby", token, companyName: null, jobs: complete(jobs, label),
    mentions: (name) => (adverts.length ? adverts.filter((advert) => hasWords(advert, name.toLowerCase())).length / adverts.length : 0),
  };
}

/** `words` in `advert` with no letter or digit against either end. */
function hasWords(advert: string, words: string): boolean {
  for (let at = advert.indexOf(words); at >= 0; at = advert.indexOf(words, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(advert[at - 1] ?? " ") && !/[\p{L}\p{N}]/u.test(advert[at + words.length] ?? " ")) return true;
  }
  return false;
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
    const url = webAddress(row.careers_url);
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
  return { system: "recruitee", token, companyName: text(offers[0]?.company_name), jobs: complete(jobs, label), mentions: () => 0 };
}

const READERS = { greenhouse, ashby, recruitee };

/** The board's open jobs, or null when the system has no board at this address. Any other failure throws. */
export const readBoard = ({ system, token }: BoardAddress, signal: AbortSignal): Promise<Board | null> => READERS[system](token, signal);
