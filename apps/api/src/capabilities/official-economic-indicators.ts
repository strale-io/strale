import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";

/**
 * official-economic-indicators — ten headline figures for the UK, Canada and
 * the US, each from one named series of its official publisher.
 *
 * Data rule DEC-20261023-A, preferred lane: official keyless APIs whose terms
 * permit resale (lib/vendor-terms.data.json has the deciding sentences).
 * Conditions that shape this file:
 *   - Canada's statistics agency lets us sell its figures but not use its name
 *     or web address in anything about our product. Its name appears in the
 *     source notice its licence prescribes and in no other output, message or
 *     listing. The request address below is not shown to anyone.
 *   - The Bank of Canada wants buyers told before they pay that the content
 *     comes from its website and is free there: that is in the description.
 *     Exchange rates and bond yields are left out: third parties own them.
 *   - The ONS is credited under the Open Government Licence. We return no
 *     links to its pages.
 *
 * Every series was compared with the publisher's own release on
 * SERIES_VERIFIED_ON. A combination that is not in SERIES is refused, never
 * answered with a near match.
 *
 * Failure rule (lib/upstream-result.ts): a source that does not answer, or
 * answers with another series, throws and is not billed.
 */

export const SERIES_VERIFIED_ON = "2026-12-23";

const TIMEOUT_MS = 15_000;
const DEFAULT_PERIODS = 12;
const MAX_PERIODS = 60;
const DAY_MS = 86_400_000;

type Country = "GB" | "CA" | "US";
type Frequency = "monthly" | "quarterly" | "business daily";

/** One figure. `end` is the last day it covers; `released` is when the publisher put it out, if it says. */
interface Point {
  period: string;
  end: string;
  value: number;
  released: string | null;
}
/** One row of a source. The value is null where the publisher left it blank. */
type Row = Omit<Point, "value"> & { value: number | null };
const hasFigure = (row: Row): row is Point => row.value !== null;
interface Reading {
  rows: Row[];
  dataset: string;
  nextRelease: string | null;
}
interface Window {
  /** Last day to include, YYYY-MM-DD. */
  end: string;
  periods: number;
}

interface Series {
  name: string;
  definition: string;
  unit: string;
  frequency: Frequency;
  seasonal_adjustment: "seasonally adjusted" | "not seasonally adjusted" | "not applicable";
  series_id: string;
  /** Last day of the earliest period the series holds. */
  first: string;
  /** Oldest the newest period can normally be, in days since it ended, with about ten days to spare. */
  max_age_days: number;
  revisions: string;
  /** What a caller must know to read the newest value right. */
  note?: string;
  read: (w: Window) => Promise<Reading>;
  notice: (r: Reading, reference: string) => string;
  source: string;
}

// ─── Dates ───────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** Last day of a month; `month` is 1 to 12 and may run past either end. */
const monthEnd = (year: number, month: number) => isoDay(new Date(Date.UTC(year, month, 0)));
/** "2026-11" for a month that may run past either end of the year. */
const monthKey = (year: number, month: number) => isoDay(new Date(Date.UTC(year, month - 1, 1))).slice(0, 7);
const shiftDays = (day: string, days: number) => isoDay(new Date(Date.parse(day) + days * DAY_MS));

function londonDay(stamp: unknown): string | null {
  const ms = typeof stamp === "string" ? Date.parse(stamp) : NaN;
  if (Number.isNaN(ms)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(ms);
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "20 January 2027" → "2027-01-20". Anything else ("To be announced") → null. */
function writtenDay(text: unknown): string | null {
  const m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/.exec(typeof text === "string" ? text.trim() : "");
  const month = m ? MONTHS.indexOf(m[2].toUpperCase()) + 1 : 0;
  return m && month ? `${m[3]}-${pad(month)}-${pad(Number(m[1]))}` : null;
}

// ─── Requests ────────────────────────────────────────────────────────────────

/** Sources that answered 429, and when they may be asked again. */
const pausedUntil = new Map<string, number>();
export function clearSourcePauses(): void {
  pausedUntil.clear();
}

function retryAfterMs(header: string | null): number {
  const seconds = Number(header);
  const ms = header && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header ?? "") - Date.now();
  // The ONS blocks for up to an hour a caller that ignores its 429.
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, DAY_MS) : 60_000;
}

async function readJson<T>(label: string, url: string): Promise<T> {
  const paused = pausedUntil.get(label) ?? 0;
  if (paused > Date.now()) {
    const seconds = Math.ceil((paused - Date.now()) / 1000);
    throw new UpstreamUnavailableError(label, `it asked for a pause; retry in ${seconds} seconds.`, {
      code: "HTTP 429",
      retryable: false, laterMayWork: true,
      ownBudget: true,
    });
  }
  try {
    // unguarded-fetch-ok: every caller passes a fixed official host
    const response = await fetch(url, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 429) pausedUntil.set(label, Date.now() + retryAfterMs(response.headers.get("retry-after")));
    if (!response.ok) throw httpUnavailable(label, response.status);
    return await readJsonWithLimit<T>(response);
  } catch (err) {
    throw fetchUnavailable(label, err);
  }
}

/** The source answered, but not with the series we asked for. */
function wrongSeries(label: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(label, "it answered with something other than the requested series.", {
    code: "unexpected_series",
    retryable: false,
  });
}

/** A published figure, or null for a blank. */
function figure(raw: unknown): number | null {
  if (typeof raw !== "number" && (typeof raw !== "string" || raw.trim() === "")) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

// ─── UK Office for National Statistics ───────────────────────────────────────

const ONS = "UK Office for National Statistics";

interface OnsRow {
  date?: string;
  value?: string;
  updateDate?: string;
}
interface OnsReply {
  description?: { cdid?: string; datasetId?: string; releaseDate?: string; nextRelease?: string };
  months?: OnsRow[];
  quarters?: OnsRow[];
}

function onsRow(row: OnsRow, threeMonth: boolean): Row | null {
  const value = figure(row.value);
  const released = londonDay(row.updateDate);
  const quarter = /^(\d{4}) Q([1-4])$/.exec(row.date ?? "");
  if (quarter) {
    return { period: `${quarter[1]}-Q${quarter[2]}`, end: monthEnd(Number(quarter[1]), Number(quarter[2]) * 3), value, released };
  }
  const m = /^(\d{4}) ([A-Z]{3})$/.exec(row.date ?? "");
  const month = m ? MONTHS.indexOf(m[2]) + 1 : 0;
  if (!m || !month) return null;
  const year = Number(m[1]);
  // The labour market series files a three-month average under its middle month.
  return threeMonth
    ? { period: `${monthKey(year, month - 1)}/${monthKey(year, month + 1)}`, end: monthEnd(year, month + 1), value, released }
    : { period: monthKey(year, month), end: monthEnd(year, month), value, released };
}

/**
 * Reads a series from each dataset that carries it and keeps the newest
 * release: quarterly GDP growth is first in one dataset and revised in another.
 */
function ons(cdid: string, topic: string, datasets: string[], rows: "months" | "quarters", threeMonth = false) {
  return async (): Promise<Reading> => {
    const replies = await Promise.all(
      datasets.map(async (dataset) => {
        const uri = `/${topic}/timeseries/${cdid.toLowerCase()}/${dataset.toLowerCase()}`;
        const reply = await readJson<OnsReply>(ONS, `https://api.beta.ons.gov.uk/v1/data?uri=${uri}`);
        const about = reply?.description;
        const released = Date.parse(about?.releaseDate ?? "");
        if (about?.cdid !== cdid || about.datasetId !== dataset || !Array.isArray(reply[rows]) || Number.isNaN(released)) {
          throw wrongSeries(ONS);
        }
        return { reply, dataset, released };
      }),
    );
    const newest = replies.reduce((a, b) => (b.released > a.released ? b : a));
    return {
      rows: newest.reply[rows]!.map((r) => onsRow(r, threeMonth)).filter((r) => r !== null),
      dataset: newest.dataset,
      nextRelease: writtenDay(newest.reply.description!.nextRelease),
    };
  };
}

const onsNotice = () =>
  "Source: Office for National Statistics licensed under the Open Government Licence v.3.0 " +
  "(https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).";

// ─── Canada's statistics agency ──────────────────────────────────────────────

/** How the agency is named in errors: its licence keeps its own name for the notice. */
const CA_STATS = "Canada's national statistics agency";

interface VectorPoint {
  refPer?: string;
  value?: number | null;
  releaseTime?: string;
}
type VectorReply = { status?: string; object?: { vectorId?: number; productId?: number; vectorDataPoint?: VectorPoint[] } }[];

/** "18-10-0004-01" is product 18100004. */
const productOf = (table: string) => Number(table.replace(/-/g, "").slice(0, 8));

function vector(id: number, table: string, title: string, frequency: "monthly" | "quarterly", yearOnYear = false) {
  return async (w: Window): Promise<Reading> => {
    // A year to spare, and one more when each figure is compared with the year before.
    const months = w.periods * (frequency === "quarterly" ? 3 : 1) + 12 + (yearOnYear ? 12 : 0);
    const start = shiftDays(w.end, -months * 31);
    const reply = await readJson<VectorReply>(
      CA_STATS,
      `https://www150.statcan.gc.ca/t1/wds/rest/getDataFromVectorByReferencePeriodRange` +
        `?vectorIds=%22${id}%22&startRefPeriod=${start}&endReferencePeriod=${w.end}`,
    );
    const series = Array.isArray(reply) ? reply[0] : undefined;
    const rows = series?.object?.vectorDataPoint;
    if (series?.status !== "SUCCESS" || series.object?.vectorId !== id || series.object.productId !== productOf(table) || !Array.isArray(rows)) {
      throw wrongSeries(CA_STATS);
    }
    const levels = new Map<string, Row>();
    for (const row of rows) {
      const value = figure(row.value);
      const m = /^(\d{4})-(\d{2})-01$/.exec(row.refPer ?? "");
      if (!m) continue;
      const [year, month] = [Number(m[1]), Number(m[2])];
      const quarterly = frequency === "quarterly";
      const period = quarterly ? `${year}-Q${Math.ceil(month / 3)}` : `${year}-${pad(month)}`;
      const released = /^\d{4}-\d{2}-\d{2}/.exec(row.releaseTime ?? "")?.[0] ?? null;
      levels.set(period, { period, end: monthEnd(year, quarterly ? month + 2 : month), value, released });
    }
    const published = [...levels.values()].sort((a, b) => b.end.localeCompare(a.end));
    if (!yearOnYear) return { rows: published, dataset: `${title}, table ${table}`, nextRelease: null };
    const changes = published.map((row) => changeOnYear(row, levels));
    // The newest index is there but its base month is not: an older change must not pass for the latest.
    const newest = published.findIndex(hasFigure);
    if (newest >= 0 && !hasFigure(changes[newest])) throw wrongSeries(CA_STATS);
    return { rows: changes, dataset: `${title}, table ${table}`, nextRelease: null };
  };
}

/** Percentage change from the same month a year earlier, to one decimal, halves away from zero. Null without both figures. */
function changeOnYear(row: Row, levels: Map<string, Row>): Row {
  const before = levels.get(`${Number(row.period.slice(0, 4)) - 1}${row.period.slice(4)}`)?.value;
  if (row.value === null || !before) return { ...row, value: null };
  const tenths = Number(((row.value / before - 1) * 1000).toFixed(6));
  return { ...row, value: (Math.sign(tenths) * Math.round(Math.abs(tenths))) / 10 };
}

/** The wording the licence prescribes for figures passed on as published. */
const caNotice = (r: Reading, reference: string) =>
  `Source: Statistics Canada, ${r.dataset}, ${reference}. ` +
  `Reproduced and distributed on an "as is" basis with the permission of Statistics Canada.`;
/** The wording it prescribes for figures worked out from its data. */
const caAdaptedNotice = (r: Reading, reference: string) =>
  `Adapted from Statistics Canada, ${r.dataset}, ${reference}. ` +
  `This does not constitute an endorsement by Statistics Canada of this product.`;

// ─── Bank of Canada ──────────────────────────────────────────────────────────

const BOC = "Bank of Canada";
const POLICY_RATE = "V39079";

interface ValetReply {
  seriesDetail?: Record<string, { label?: string }>;
  observations?: ({ d?: string } & Record<string, unknown>)[];
}

async function bankOfCanadaTarget(w: Window): Promise<Reading> {
  // Seven days hold five business days, less holidays.
  const start = shiftDays(w.end, -(w.periods * 2 + 14));
  const reply = await readJson<ValetReply>(
    BOC,
    `https://www.bankofcanada.ca/valet/observations/${POLICY_RATE}/json?start_date=${start}&end_date=${w.end}`,
  );
  const label = reply?.seriesDetail?.[POLICY_RATE]?.label;
  if (!label?.startsWith("Target for the overnight rate") || !Array.isArray(reply.observations)) throw wrongSeries(BOC);
  const rows = reply.observations.flatMap((o) => {
    const value = figure((o[POLICY_RATE] as { v?: unknown } | undefined)?.v);
    return o.d ? [{ period: o.d, end: o.d, value, released: null }] : [];
  });
  return { rows, dataset: label, nextRelease: null };
}

const bocNotice = () =>
  "Source: Bank of Canada. Obtained from bankofcanada.ca, where it is available free of charge. " +
  "Reformatted here; not endorsed by the Bank of Canada.";

// ─── US Treasury Fiscal Data ─────────────────────────────────────────────────

const TREASURY = "US Treasury Fiscal Data";

type FiscalRow = Record<string, string | undefined>;

function fiscalData(table: string, title: string, field: string, monthly: boolean, only?: { field: string; value: string }) {
  return async (w: Window): Promise<Reading> => {
    const filter = [only && `${only.field}:eq:${only.value}`, `record_date:lte:${w.end}`].filter(Boolean).join(",");
    const query = new URLSearchParams({
      fields: ["record_date", field, only?.field].filter(Boolean).join(","),
      filter,
      sort: "-record_date",
      "page[size]": String(w.periods),
    });
    const reply = await readJson<{ data?: FiscalRow[] }>(
      TREASURY,
      `https://api.fiscaldata.treasury.gov/services/api/fiscal_service/${table}?${query}`,
    );
    if (!Array.isArray(reply?.data) || reply.data.some((r) => only && r[only.field] !== only.value)) throw wrongSeries(TREASURY);
    const rows = reply.data.flatMap((r) => {
      const day = r.record_date;
      return day ? [{ period: monthly ? day.slice(0, 7) : day, end: day, value: figure(r[field]), released: null }] : [];
    });
    return { rows, dataset: title, nextRelease: null };
  };
}

const treasuryNotice = (r: Reading) =>
  `Source: U.S. Department of the Treasury, Bureau of the Fiscal Service, Fiscal Data (fiscaldata.treasury.gov), ${r.dataset}. ` +
  "Not endorsed by the Treasury.";

// ─── The fixed list ──────────────────────────────────────────────────────────

const NOT_REVISED = "Past values are normally not revised.";
const REVISED = "The publisher revises past values.";

export const SERIES: Record<Country, Record<string, Series>> = {
  GB: {
    inflation: {
      name: "UK consumer price inflation (CPI), all items",
      definition: "Change in the Consumer Prices Index over 12 months.",
      unit: "percent",
      frequency: "monthly",
      seasonal_adjustment: "not seasonally adjusted",
      series_id: "D7G7",
      first: "1989-01-31",
      max_age_days: 62,
      revisions: NOT_REVISED,
      read: ons("D7G7", "economy/inflationandpriceindices", ["MM23"], "months"),
      notice: onsNotice,
      source: "UK Office for National Statistics time series",
    },
    unemployment: {
      name: "UK unemployment rate, aged 16 and over",
      definition: "Unemployed people as a share of the labour force, averaged over three months. The period names the first and last month.",
      unit: "percent",
      frequency: "monthly",
      seasonal_adjustment: "seasonally adjusted",
      series_id: "MGSX",
      first: "1971-03-31",
      max_age_days: 92,
      revisions: REVISED,
      read: ons("MGSX", "employmentandlabourmarket/peoplenotinwork/unemployment", ["LMS"], "months", true),
      notice: onsNotice,
      source: "UK Office for National Statistics time series",
    },
    gdp_growth: {
      name: "UK GDP growth, quarter on quarter",
      definition: "Change in real GDP (chained volume measure) from the previous quarter. Not annualised.",
      unit: "percent",
      frequency: "quarterly",
      seasonal_adjustment: "seasonally adjusted",
      series_id: "IHYQ",
      first: "1955-06-30",
      max_age_days: 147,
      revisions: REVISED,
      read: ons("IHYQ", "economy/grossdomesticproductgdp", ["QNA", "PN2"], "quarters"),
      notice: onsNotice,
      source: "UK Office for National Statistics time series",
    },
    public_debt: {
      name: "UK public sector net debt, excluding public sector banks",
      definition: "Public sector net debt excluding public sector banks, as a share of GDP.",
      unit: "percent of GDP",
      frequency: "monthly",
      seasonal_adjustment: "not seasonally adjusted",
      series_id: "HF6X",
      first: "1993-03-31",
      max_age_days: 65,
      revisions: REVISED,
      read: ons("HF6X", "economy/governmentpublicsectorandtaxes/publicsectorfinance", ["PUSF"], "months"),
      notice: onsNotice,
      source: "UK Office for National Statistics time series",
    },
  },
  CA: {
    inflation: {
      name: "Canada consumer price inflation (CPI), all items",
      definition: "Change in the all-items Consumer Price Index (2002=100) over 12 months, worked out here from the published index and rounded to one decimal.",
      unit: "percent",
      frequency: "monthly",
      seasonal_adjustment: "not seasonally adjusted",
      series_id: "v41690973",
      first: "1915-01-31",
      max_age_days: 62,
      revisions: NOT_REVISED,
      read: vector(41690973, "18-10-0004-01", "Consumer Price Index, monthly, not seasonally adjusted", "monthly", true),
      notice: caAdaptedNotice,
      source: "Vector v41690973, table 18-10-0004-01; publisher named in source_notice",
    },
    unemployment: {
      name: "Canada unemployment rate, aged 15 and over",
      definition: "Unemployed people as a share of the labour force.",
      unit: "percent",
      frequency: "monthly",
      seasonal_adjustment: "seasonally adjusted",
      series_id: "v2062815",
      first: "1976-01-31",
      max_age_days: 50,
      revisions: REVISED,
      read: vector(2062815, "14-10-0287-01", "Labour force characteristics, monthly, seasonally adjusted and trend-cycle", "monthly"),
      notice: caNotice,
      source: "Vector v2062815, table 14-10-0287-01; publisher named in source_notice",
    },
    gdp_growth: {
      name: "Canada GDP growth, quarter on quarter",
      definition: "Change in real GDP at market prices (chained 2017 dollars) from the previous quarter. Not annualised.",
      unit: "percent",
      frequency: "quarterly",
      seasonal_adjustment: "seasonally adjusted",
      series_id: "v1594571783",
      first: "1961-06-30",
      max_age_days: 165,
      revisions: REVISED,
      read: vector(1594571783, "36-10-0104-01", "Gross domestic product, expenditure-based, Canada, quarterly", "quarterly"),
      notice: caNotice,
      source: "Vector v1594571783, table 36-10-0104-01; publisher named in source_notice",
    },
    policy_rate: {
      name: "Bank of Canada target for the overnight rate",
      definition: "The Bank of Canada's policy interest rate on each business day. A change shows from the business day after it is announced.",
      unit: "percent",
      frequency: "business daily",
      seasonal_adjustment: "not applicable",
      series_id: POLICY_RATE,
      first: "2009-04-21",
      max_age_days: 7,
      revisions: NOT_REVISED,
      note: "A rate change shows here from the business day after the Bank of Canada announces it, and the series runs about a day behind. Check the Bank's own announcement for a decision made in the last two days.",
      read: bankOfCanadaTarget,
      notice: bocNotice,
      source: "Bank of Canada Valet API",
    },
  },
  US: {
    public_debt: {
      name: "US total public debt outstanding",
      definition: "Debt held by the public plus intragovernmental holdings, in dollars at the end of each business day.",
      unit: "US dollars",
      frequency: "business daily",
      seasonal_adjustment: "not applicable",
      series_id: "tot_pub_debt_out_amt",
      first: "1993-04-01",
      max_age_days: 8,
      revisions: NOT_REVISED,
      read: fiscalData("v2/accounting/od/debt_to_penny", "Debt to the Penny", "tot_pub_debt_out_amt", false),
      notice: treasuryNotice,
      source: "US Treasury Fiscal Data API",
    },
    average_debt_interest_rate: {
      name: "US average interest rate on marketable Treasury debt",
      definition: "Average interest rate on all outstanding marketable Treasury securities at the end of the month. Not a market yield or a policy rate.",
      unit: "percent",
      frequency: "monthly",
      seasonal_adjustment: "not applicable",
      series_id: "avg_interest_rate_amt (security_desc: Total Marketable)",
      first: "2001-01-31",
      max_age_days: 50,
      revisions: NOT_REVISED,
      read: fiscalData("v2/accounting/od/avg_interest_rates", "Average Interest Rates on U.S. Treasury Securities", "avg_interest_rate_amt", true, {
        field: "security_desc",
        value: "Total Marketable",
      }),
      notice: treasuryNotice,
      source: "US Treasury Fiscal Data API",
    },
  },
};

// ─── Input ───────────────────────────────────────────────────────────────────

const COUNTRY_NAMES: Record<Country, string[]> = {
  GB: ["GB", "UK", "GBR", "UNITED KINGDOM", "GREAT BRITAIN", "BRITAIN"],
  CA: ["CA", "CAN", "CANADA"],
  US: ["US", "USA", "UNITED STATES", "UNITED STATES OF AMERICA"],
};
const COUNTRIES = new Map(Object.entries(COUNTRY_NAMES).flatMap(([code, names]) => names.map((n) => [n, code as Country] as const)));
const INDICATORS = [...new Set(Object.values(SERIES).flatMap((s) => Object.keys(s)))];
/** Other words for the same figure. A bare "GDP" is not one: it could mean the level. */
const INDICATOR_NAMES = new Map([
  ...INDICATORS.map((i) => [i, i] as const),
  ["cpi", "inflation"],
  ["inflation_rate", "inflation"],
  ["unemployment_rate", "unemployment"],
  ["national_debt", "public_debt"],
]);

/** "U.S.A." → "USA", "united-kingdom" → "UNITED KINGDOM". */
const countryOf = (text: string) => COUNTRIES.get(text.toUpperCase().replace(/\./g, "").replace(/[\s_-]+/g, " ").replace(/^THE /, ""));
/** "GDP growth" and "gdp-growth" → "gdp_growth". */
const indicatorOf = (text: string) => INDICATOR_NAMES.get(text.toLowerCase().replace(/[\s_-]+/g, "_")) ?? "";

/** The first and last day of "2026-11-30", "2026-11" or "2026-Q3"; null when it is not a real date. */
function daysOf(text: string): { start: string; end: string } | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (day) {
    const ms = Date.parse(text);
    return !Number.isNaN(ms) && isoDay(new Date(ms)) === text ? { start: text, end: text } : null;
  }
  const quarter = /^(\d{4})-Q([1-4])$/.exec(text);
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
  if (quarter) return { start: `${monthKey(Number(quarter[1]), Number(quarter[2]) * 3 - 2)}-01`, end: monthEnd(Number(quarter[1]), Number(quarter[2]) * 3) };
  return month ? { start: `${text}-01`, end: monthEnd(Number(month[1]), Number(month[2])) } : null;
}

export function readRequest(input: CapabilityInput) {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const country = countryOf(text(input.country) || text(input.country_code));
  if (!country) {
    throw inputRefusal("'country' must be GB, CA or US. For other countries use country-economic-indicators.", "country", "Send 'country' as GB, CA or US.");
  }
  const offered = Object.keys(SERIES[country]);
  const indicator = indicatorOf(text(input.indicator));
  if (!offered.includes(indicator)) {
    throw inputRefusal(
      indicator
        ? `'indicator' must be one of these for ${country}: ${offered.join(", ")}. This tool has no ${indicator} series for ${country}. ` +
            "For yearly World Bank figures use country-economic-indicators."
        : `'indicator' must be one of: ${INDICATORS.join(", ")}.`,
      "indicator",
      "Send 'indicator' as inflation, unemployment, gdp_growth or public_debt for GB; inflation, unemployment, gdp_growth or policy_rate for CA; public_debt or average_debt_interest_rate for US.",
    );
  }
  const series = SERIES[country][indicator];

  // Refused, never clamped: the caller would get another span than asked for.
  const asked = input.periods ?? DEFAULT_PERIODS;
  const periods = typeof asked === "number" ? asked : /^\d+$/.test(text(asked)) ? Number(text(asked)) : NaN;
  if (!Number.isInteger(periods) || periods < 1 || periods > MAX_PERIODS) {
    throw inputRefusal(`'periods' must be a whole number from 1 to ${MAX_PERIODS}.`, "periods", "Send 'periods' as a whole number from 1 to 60, or leave it out for 12.");
  }

  const today = isoDay(new Date());
  if (input.up_to === undefined || input.up_to === null || input.up_to === "") {
    return { country, indicator, series, periods, latest: true, end: today };
  }
  const upTo = daysOf(text(input.up_to).toUpperCase());
  if (!upTo) {
    throw inputRefusal("'up_to' must be a month (2026-11), a quarter (2026-Q3) or a day (2026-11-30).", "up_to", "Send 'up_to' as YYYY-MM, YYYY-Qn or YYYY-MM-DD.");
  }
  if (upTo.start > today) {
    throw inputRefusal(`'up_to' must be ${today} or earlier: there are no figures for later periods.`, "up_to", "Send 'up_to' as a period that has begun, or leave it out for the latest figures.");
  }
  if (upTo.end < series.first) {
    throw inputRefusal(`'up_to' must be ${series.first} or later: ${series.name} starts there.`, "up_to", "Send 'up_to' as a later period, or leave it out for the latest figures.");
  }
  // A period that is still running asks for the latest figures too.
  const latest = upTo.end >= today;
  return { country, indicator, series, periods, latest, end: latest ? today : upTo.end };
}

// ─── Execution ───────────────────────────────────────────────────────────────

registerCapability("official-economic-indicators", async (input: CapabilityInput) => {
  const { country, indicator, series, periods, latest: wantsLatest, end } = readRequest(input);
  const reading = await series.read({ end, periods });

  // Only periods that had ended by `end`, newest first.
  const rows = reading.rows.filter((r) => r.end <= end).sort((a, b) => b.end.localeCompare(a.end));
  const observations = rows.filter(hasFigure).slice(0, periods);
  const latest = observations[0];
  if (!latest) {
    throw new UpstreamUnavailableError(series.source, "it returned no figures for the requested periods.", { code: "no_figures", retryable: false });
  }

  const daysSincePeriodEnd = Math.round((Date.parse(isoDay(new Date())) - Date.parse(latest.end)) / DAY_MS);
  // A source this far behind has stopped. Its last figure is not the latest one, so it is not sold as that.
  if (wantsLatest && daysSincePeriodEnd > 2 * series.max_age_days) {
    throw new UpstreamUnavailableError(series.source, `its newest figure is for ${latest.period}, ${daysSincePeriodEnd} days old, so it seems to have stopped publishing.`, {
      code: "stale_data",
      retryable: false,
    });
  }

  // The publisher lists a newer period but left its figure blank.
  const blankPeriod = hasFigure(rows[0]) ? null : rows[0].period;
  const notes = [
    blankPeriod && `The publisher lists ${blankPeriod} without a figure, so value is for ${latest.period}.`,
    series.note,
  ].filter(Boolean);
  const oldest = observations[observations.length - 1];
  const reference = oldest === latest ? latest.period : `${oldest.period} to ${latest.period}`;
  const sourceNotice = series.notice(reading, reference);

  return {
    output: {
      country,
      indicator,
      name: series.name,
      definition: series.definition,
      value: latest.value,
      unit: series.unit,
      period: latest.period,
      period_end: latest.end,
      frequency: series.frequency,
      seasonal_adjustment: series.seasonal_adjustment,
      series_id: series.series_id,
      dataset: reading.dataset,
      released_on: latest.released,
      next_release_on: wantsLatest ? reading.nextRelease : null,
      days_since_period_end: daysSincePeriodEnd,
      older_than_expected: wantsLatest ? daysSincePeriodEnd > series.max_age_days : null,
      newer_period_without_figure: blankPeriod,
      note: notes.join(" ") || null,
      observations: observations.map((p) => ({ period: p.period, period_end: p.end, value: p.value, released_on: p.released })),
      revisions: series.revisions,
      source_notice: sourceNotice,
    },
    provenance: {
      source: series.source,
      fetched_at: new Date().toISOString(),
      attribution: sourceNotice,
      acquisition_method: "direct_api",
      data_access_lane: "preferred",
      primary_source_reference: `${series.series_id} (${reading.dataset})`,
    },
  };
});
