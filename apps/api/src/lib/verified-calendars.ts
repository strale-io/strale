/**
 * The countries and years whose holiday table was compared with an official
 * list, with that list and its source.
 *
 * The bundled table (public-holidays.ts) can lack a closing day, and nothing in
 * it says so. business-day-check therefore answers only for what is listed
 * here, and the two list tools say per answer whether the list was compared.
 *
 * To add a country or a year, put the official dates in
 * verified-calendars.json, taken from the source and never from the table:
 * - regions: null for the whole country, or the region codes the list is for.
 * - closed: weekdays the source has as days off, per year.
 * - open_weekend: weekend days the source makes working days.
 * - regional (whole-country entries): days off in some regions only.
 * - unsettled: days on which sources differ, that no source settles, or that
 *   are a day off in part of the place or for some employers only. The tool
 *   refuses them, whatever the table says.
 * - settled (entries with unsettled days): the holidays its closed days fall on,
 *   by the table's names. List one only after checking that no reason under
 *   unsettled applies to it: if the employer decides on one day and the same
 *   rule covers another, both are unsettled.
 * - state (entries for one district, such as Brisbane): the region whose table
 *   days the district shares. Where the state's own entry has a day unsettled,
 *   the district's entry decides: a day off under local, refused under
 *   unsettled, and otherwise a working day there. So add a district only after
 *   reading the whole official list for its name, and only when the list treats
 *   all of the district alike. If a council or city in another state has the
 *   same name, end it with the state's code: "Central Coast NSW".
 * - local (district entries): its own public holidays, with their names. They
 *   are in closed too.
 * - urls: the page for one year, where url does not hold it.
 * - note: what the source says that the dates do not show. Answers carry it.
 * verified-calendars.test.ts compares every day with the table, so an entry
 * the table does not match fails there.
 */
import { publicHolidays } from "./public-holidays.js";
import data from "./verified-calendars.json" with { type: "json" };

/** Date the sources were read; move it, and "read" in the JSON, when they are read again. */
export const VERIFIED_CALENDARS_AS_OF = "2026-12-23";

type PerYear = Readonly<Record<string, string>>;

export interface VerifiedCalendar {
  country: string;
  regions: readonly string[] | null;
  state?: string;
  from: number;
  to: number;
  /** What the days off are days off for. */
  basis: string;
  source: string;
  url: string;
  urls?: PerYear;
  closed: PerYear;
  open_weekend?: PerYear;
  regional?: PerYear;
  local?: Readonly<Record<string, string>>;
  unsettled?: Readonly<Record<string, string>>;
  settled?: readonly string[];
  note?: string;
}

export const VERIFIED_CALENDARS = data.calendars as unknown as readonly VerifiedCalendar[];
export const VERIFIED_COUNTRIES: readonly string[] = [...new Set(VERIFIED_CALENDARS.map((c) => c.country))].sort();

export const NOT_CHECKED = "we have not checked this country's calendar for that year against an official list";

const entriesFor = (country: string, region?: string) =>
  VERIFIED_CALENDARS.filter((c) => c.country === country && (region ? c.regions?.includes(region) : c.regions === null));

/** The entry that vouches for a year: the region's own, or the whole country's when no region is given. */
export function verifiedCalendar(country: string, year: number, region?: string): VerifiedCalendar | undefined {
  return entriesFor(country, region).find((c) => c.from <= year && year <= c.to);
}

/** Region codes with a checked list of their own, in one year or in any. */
export function verifiedRegions(country: string, year?: number): string[] {
  return VERIFIED_CALENDARS
    .filter((c) => c.country === country && c.regions && !c.state && (year === undefined || (c.from <= year && year <= c.to)))
    .flatMap((c) => c.regions ?? [])
    .filter((r, i, all) => all.indexOf(r) === i)
    .sort();
}

/** Districts with a checked list of their own, such as Brisbane: of one state, or of all. */
export const verifiedDistricts = (country: string, state?: string): string[] =>
  VERIFIED_CALENDARS.filter((c) => c.country === country && c.state && (!state || c.state === state)).flatMap((c) => c.regions ?? []).sort();

const STATE_NAMES: Readonly<Record<string, string>> = { QLD: "Queensland", NSW: "New South Wales" };

/** The districts of a country by state: "Queensland: Brisbane, Cairns; New South Wales: Newcastle, Sydney". */
export const districtsByState = (country: string, districts = verifiedDistricts(country)): string =>
  Object.keys(STATE_NAMES).map((s) => [STATE_NAMES[s], verifiedDistricts(country, s).filter((d) => districts.includes(d))] as const)
    .filter(([, named]) => named.length > 0).map(([state, named]) => `${state}: ${named.join(", ")}`).join("; ");

/**
 * What a district's own list says about a day on which its state's districts
 * differ: the name of its holiday, or "working". Undefined for every other day,
 * which the district shares with the state.
 */
export function districtDay(entry: VerifiedCalendar, date: string): string | undefined {
  if (!entry.state) return undefined;
  if (entry.local?.[date]) return entry.local[date];
  return verifiedCalendar(entry.country, Number(date.slice(0, 4)), entry.state)?.unsettled?.[date] ? "working" : undefined;
}

/** The page that holds an entry's dates for a year. */
export const sourceUrl = (c: VerifiedCalendar, year: number): string => c.urls?.[year] ?? c.url;

const span = (c: { from: number; to: number }) => (c.from === c.to ? `${c.from}` : `${c.from}-${c.to}`);

/** The checked years of a country or region, such as "2026-2027"; empty when none is. */
export const verifiedYears = (country: string, region?: string): string => entriesFor(country, region).map(span).join(", ");

/** Every checked country with its years, for descriptions and refusals: "AT, AU (only NSW, WA), BE 2026-2027; GB 2021-2029". */
export function verifiedSummary(): string {
  const groups = new Map<string, string[]>();
  const put = (years: string, name: string) => groups.set(years, [...(groups.get(years) ?? []), name]);
  for (const country of VERIFIED_COUNTRIES) {
    const regions = verifiedRegions(country);
    const own = verifiedYears(country);
    // No list for the whole country: name the regions that have one.
    if (own) put(own, country);
    else put(verifiedYears(country, regions[0]), `${country} (only ${regions.join(", ")})`);
  }
  return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([years, names]) => `${names.join(", ")} ${years}`).join("; ");
}

/** The regions with a checked list of their own, by country: "DE: BE, BW; GB: ENG, SCT". */
export function verifiedRegionSummary(): string {
  return VERIFIED_COUNTRIES
    .filter((country) => verifiedRegions(country).length > 0)
    .map((country) => {
      const usual = verifiedYears(country) || verifiedYears(country, verifiedRegions(country)[0]);
      return `${country}: ${verifiedRegions(country).map((r) => (verifiedYears(country, r) === usual ? r : `${r} (${verifiedYears(country, r)})`)).join(", ")}`;
    })
    .join("; ");
}

export interface OfficialCheck {
  checked: boolean;
  source: string | null;
  source_url: string | null;
  checked_on: string | null;
  /** Dates on which the sources differ, or the table and the source do. */
  unsettled_dates: string[];
  note: string;
}

/** Whether a country's list for a year was compared with an official one, for the tools that return the list. */
export function officialCheck(country: string, year: number): OfficialCheck {
  const entry = verifiedCalendar(country, year);
  const regions = verifiedRegions(country, year);
  if (!entry) {
    return {
      checked: false,
      source: null,
      source_url: null,
      checked_on: null,
      unsettled_dates: [],
      note:
        `This list was not checked against an official list for ${country} ${year}. An unchecked list can be shorter than the official one: ` +
        `a date missing from it is not in our list, which does not show that it is a working day.` +
        (regions.length > 0 ? ` Only the days of these regions were checked: ${regions.join(", ")}.` : ""),
    };
  }
  const unsettled = Object.keys(entry.unsettled ?? {}).filter((d) => d.startsWith(`${year}-`));
  // The list tools return the table as it is; business-day-check also has the
  // written decisions. Where the two part ways the list has to say so.
  const official = entry.closed[year].split(" ").map((d) => `${year}-${d}`);
  const listed = publicHolidays(country, year) ?? [];
  const weekdays = [...new Set(listed.filter((h) => h.global).map((h) => h.date))].filter(
    (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()),
  );
  const missing = official.filter((d) => !weekdays.includes(d));
  const extra = weekdays.filter((d) => !official.includes(d) && !unsettled.includes(d));
  return {
    checked: true,
    source: entry.source,
    source_url: sourceUrl(entry, year),
    checked_on: data.read,
    unsettled_dates: unsettled,
    note:
      `The weekdays of ${country} ${year} were checked against the official list named in source (${entry.basis}).` +
      (unsettled.length > 0 ? " On the dates in unsettled_dates the sources differ, this list differs from the official one, or the day is a day off for some only." : "") +
      (listed.some((h) => !h.global)
        ? ` Days kept in some regions only were ${regions.length > 0 ? `checked for these regions alone: ${regions.join(", ")}` : "not checked"}.`
        : "") +
      (missing.length > 0 ? ` Closed on the official list and missing here: ${missing.join(", ")}.` : "") +
      (extra.length > 0 ? ` Listed here and not on the official list: ${extra.join(", ")}.` : "") +
      " A holiday declared after checked_on can be missing." +
      (entry.note ? ` ${entry.note}` : ""),
  };
}

/** The paragraph on checked countries in the three tools' manifests; scripts/holidays/write-checked-countries.ts writes it there. */
export function checkedCountriesText(slug: string): string {
  const lists =
    `Calendars checked against an official list on ${VERIFIED_CALENDARS_AS_OF}, ${VERIFIED_COUNTRIES.length} countries: ${verifiedSummary()}. ` +
    `Regions checked on their own: ${verifiedRegionSummary()}.`;
  const districts = VERIFIED_COUNTRIES.filter((c) => verifiedDistricts(c).length > 0).map((c) => `in ${c}, ${districtsByState(c)}`).join("; ");
  return slug === "business-day-check"
    ? `Answers only for calendars checked against an official list. Every other country, region and year is refused and not charged, and so is a date whose next or previous business day falls in a year that was not checked. ${lists} Cities and council areas checked on their own: ${districts}.`
    : `Lists holidays for every country it holds, but only some lists were checked, and "official_check" says which. An unchecked list can be shorter than the official one: a date missing from it is not in our list, which does not show that it is a working day. ${lists}`;
}
