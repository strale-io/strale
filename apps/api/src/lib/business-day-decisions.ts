/**
 * Written decisions on days that are off for some and not for others.
 *
 * The holiday table lists more than public and bank holidays: optional days,
 * days off in government offices, half days, days off for one religious or
 * professional group. business-day-check never passes such a day off as an
 * ordinary business day. Either a row here says what it is, with the source
 * that was read, or the tool refuses the date unbilled and says that sources
 * differ. A new kind of day in a new version of the table is therefore refused
 * until somebody decides it.
 *
 * Looked at and left as refusals on 2026-12-23, because the sources do differ:
 * - Morocco, 1 January and the second days of the Eids and the Prophet's
 *   Birthday: a day off in the administration, but 1 January is not in the
 *   private-sector list of decree 2.04.426 (adala.justice.gov.ma).
 * - Netherlands, Good Friday and 5 May: no law makes them a day off; the
 *   collective agreement or the employer decides (rijksoverheid.nl). The table
 *   has Good Friday as a public holiday, so verified-calendars.json refuses it.
 * - Macao, the public holidays that are not marked obligatory, and the rest days
 *   and afternoons off of public employees: a private employer need not give
 *   them (Law 7/2008, article 44; gov.mo, lists for 2024 to 2027).
 * - United Arab Emirates, days given to federal staff only.
 * - Days on which national public offices close and banks open, or the other
 *   way round, in the US, Japan, Brazil, Poland, Romania, Spain, Germany,
 *   Denmark and Scotland. The dates and reasons are in verified-calendars.json,
 *   which goes before the rows below.
 *
 * A bank holiday that is not also a public holiday is one of these days too:
 * banks close and most businesses may not, or only some banks do. Each country
 * with such days has a row below, or a line in BANK_DAYS_REFUSED.
 *
 * Sources were read on this date; move it when they are read again.
 */
export const BUSINESS_DAY_DECISIONS_AS_OF = "2026-12-23";

export interface DayDecision {
  country: string;
  /** The kind of entry it covers: a holiday type or a category of the table. */
  kind: string;
  /** Only the entries with these names; every entry of the kind when absent. */
  names?: readonly string[];
  /** True: a day off. False: an ordinary business day. */
  off: boolean;
  /** First date the source speaks for; earlier dates are refused. */
  since?: string;
  source: string;
}

const NATIONALBANKEN = "Danmarks Nationalbank, Banklukkedage 2026 and 2027: the days on which it 'and banks in general' are closed (nationalbanken.dk)";
const RIKSBANK = "Riksbank, terms for RIX: every day is a bank day except weekends and a closed list of holidays that these are not in (riksbank.se)";
const CMN_4880 = "Resolução CMN 4.880/2020, in force 2021-03-01 (bcb.gov.br)";
const FEDERAL_US = "5 U.S.C. 6103 lists the federal holidays (opm.gov)";

export const DAY_DECISIONS: readonly DayDecision[] = [
  { country: "BR", kind: "Optional", names: ["Carnival", "Corpus Christi"], off: true, since: "2021-03-01", source: `${CMN_4880}, article 6: not business days for the banking system` },
  { country: "BR", kind: "Optional", names: ["Ash Wednesday", "Christmas Eve", "New Year's Eve", "Public Servant's Day"], off: false, since: "2021-03-01", source: `${CMN_4880}: not among the non-business days of article 6; banks keep special hours on some of them` },
  { country: "CA", kind: "Authorities", off: true, since: "2021-01-01", source: "Bank of Canada holiday schedule, 'National holiday' (bankofcanada.ca): the general holidays of federally regulated employers, banks included" },
  { country: "CN", kind: "half_day", off: false, source: "State Council regulation on public holidays, article 3: half a day for women, young people, children and soldiers only (gov.cn)" },
  { country: "DK", kind: "Optional", names: ["Constitution Day", "Christmas Eve", "New Year's Eve", "Day after Ascension Day"], off: true, since: "2026-01-01", source: NATIONALBANKEN },
  { country: "DK", kind: "Optional", names: ["Workers' Day"], off: false, since: "2026-01-01", source: `${NATIONALBANKEN}; 1 May is not among them` },
  { country: "EE", kind: "half_day", off: false, source: "By the table's own definition: 'workday shortened by 3 hours'" },
  { country: "HK", kind: "Optional", off: true, source: "General holidays under the General Holidays Ordinance: gov.hk, lists for 2024 to 2027" },
  { country: "ID", kind: "Authorities", off: true, since: "2026-01-01", source: "Joint leave days: Bank Indonesia's settlement and clearing systems are closed on them (bi.go.id, press releases of March and December 2026)" },
  { country: "IN", kind: "Optional", off: false, since: "2026-01-01", source: "Department of Personnel and Training, holiday memoranda for 2026 and 2027: restricted holidays, offices stay open and each employee may choose two" },
  { country: "JP", kind: "Bank", off: true, source: "Order for Enforcement of the Banking Act, article 5: bank holidays are the national holidays, 31 December to 3 January and Saturdays (laws.e-gov.go.jp). Government offices also close on 29 and 30 December, which verified-calendars.json refuses" },
  { country: "SE", kind: "Optional", off: false, source: RIKSBANK },
  { country: "SE", kind: "half_day", off: false, source: RIKSBANK },
  { country: "US", kind: "Authorities", names: ["Birthday of Martin Luther King, Jr."], off: true, source: FEDERAL_US },
  {
    country: "US",
    kind: "Authorities",
    names: [
      "Christmas Eve", "Christmas Eve (half-day closing)", "Day After Christmas",
      "National Day of Mourning for former President Ronald Reagan", "National Day of Mourning for former President Gerald R. Ford",
      "National Day of Mourning for former President George H. W. Bush", "National Day of Mourning for former President Jimmy Carter",
    ],
    off: false,
    source: `${FEDERAL_US} and these are not among them: federal offices closed by executive order`,
  },
];

/**
 * Bank-only days looked at on 2026-12-23 and left without a decision, so that
 * they are refused. A country with such days and neither a line here nor a
 * decision above fails business-day-check.test.ts.
 */
export const BANK_DAYS_REFUSED: Readonly<Record<string, string>> = {
  AR: "Bankers' Day and days without a public holiday; no list of the central bank was compared",
  AT: "Good Friday, 24 and 31 December and the states' patron days: not on the official public holiday lists",
  AU: "The August bank holiday in New South Wales is not a declared public holiday (nsw.gov.au)",
  BE: "Good Friday and the Friday after Ascension: not on the official public holiday lists",
  CL: "31 December; no list of the banking supervisor was compared",
  CY: "Easter Tuesday: not on the official public holiday list",
  KR: "1 May; no official list could be read",
  LA: "No official list was compared",
  LB: "No official list was compared",
  LI: "The table and the official public holiday list differ on several days",
  LK: "No official list was compared",
  LU: "Good Friday and 31 December: not on the official public holiday lists",
  PA: "No official list was compared",
  QA: "No official list was compared; press reports closing days the table lacks",
  SM: "No official list was compared",
  TZ: "Easter Sunday, a weekend day",
  UY: "The state bank BROU opened on days of Tourism Week the table has as bank holidays (brou.com.uy)",
};

export interface RegionDecision {
  /** Regions whose own days do not count for the country; "all" when only the national list does. */
  ignore: readonly string[] | "all";
  /** True when the nationwide days count in every region, also in one that does not keep them itself. */
  nationalEverywhere?: boolean;
  source: string;
}

/**
 * Countries where a request without a region is answered although some regions
 * have days of their own. Everywhere else the tool asks for the region.
 */
export const REGION_DECISIONS: Readonly<Record<string, RegionDecision>> = {
  FI: { ignore: ["01"], source: "Åland's own day; Åland has its own country code, AX" },
  FR: {
    ignore: ["971", "972", "973", "974", "976", "BL", "MF", "NC", "PF", "PM", "TF", "WF"],
    source: "service-public.gouv.fr separates the overseas territories' days from the general case; each has its own country code. Alsace-Moselle's are asked for",
  },
  IT: { ignore: "all", source: "Law 260 of 1949, article 2, is the national list (normattiva.it). The rest are the patron-saint days of provinces and cities" },
  US: { ignore: "all", nationalEverywhere: true, source: `${FEDERAL_US}; they count in every state, and a state's own holidays when its region is sent` },
};

/** Days off for business that the table does not list: the day after a listed one. */
export const DAY_AFTER: Readonly<Record<string, { after: string; name: string }>> = {
  DK: { after: "Ascension Day", name: "Day after Ascension Day" }, // decided above, with the source
};

/** Whether an entry is a day off for business; undefined when nothing here decides it. */
export function decideDay(country: string, entry: { date: string; name: string; kinds: readonly string[] }): boolean | undefined {
  if (entry.kinds.includes("Public")) return true;
  return DAY_DECISIONS.find(
    (d) => d.country === country && entry.kinds.includes(d.kind) && (!d.names || d.names.includes(entry.name)) && entry.date >= (d.since ?? ""),
  )?.off;
}
