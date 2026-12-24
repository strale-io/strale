import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";

/**
 * Month names without accents, as fold() leaves the text. The full names (with
 * their inflected forms) in English, Swedish, German, French, Spanish, Italian,
 * Portuguese, Dutch, Danish, Norwegian, Polish, Romanian, Latvian, Slovenian,
 * Slovak, Hungarian, Turkish and Indonesian. Short forms that are also common
 * words ("set", "out", "ago") are left out, and so is "listopad", which is
 * November in Polish and October in Croatian.
 */
const MONTHS: string[][] = [
  "january jan januari januar janner janvier janv enero gennaio janeiro styczen stycznia ianuarie janvaris ocak januara",
  "february feb februari februar fevrier fevr fev febrero febbraio fevereiro luty lutego februarie februaris febr subat februara",
  "march mar mars marz maerz mrz marzo marco maart mrt marts marzec marca martie marec mart maret marcius marc",
  "april apr avril avr abril aprile kwiecien kwietnia aprilie aprilis nisan aprila",
  "may maj mai mayo maggio maio mei maja maijs mayis majus",
  "june jun juni juin junio giugno junho czerwiec czerwca iunie junijs junij haziran juna junius",
  "july jul juli juillet juil julio luglio julho lipiec lipca iulie julijs julij temmuz jula julius",
  "august aug augusti aout agosto augustus sierpien sierpnia augusts avgust agustos agustus augusta augusztus",
  "september sep sept septembre septiembre settembre setembro wrzesien wrzesnia septembrie septembris eylul septembra szeptember szept",
  "october oct oktober okt octobre octubre ottobre outubro pazdziernik pazdziernika octombrie oktobris ekim oktobra",
  "november nov novembre noviembre novembro noiembrie novembris kasim novembra",
  "december dec dezember dez decembre diciembre dicembre dezembro desember grudzien grudnia decembrie decembris aralik decembra",
].map((names) => names.split(" "));
const MONTH_OF = new Map(MONTHS.flatMap((names, i) => names.map((name) => [name, i + 1] as const)));

/** Weekday names, Sunday first. Only names that are not also a month or a common word. */
const WEEKDAYS: string[][] = [
  ["sunday", "sun", "sondag", "sonntag", "dimanche"],
  ["monday", "mon", "mandag", "montag", "lundi"],
  ["tuesday", "tue", "tues", "tisdag", "dienstag", "mardi"],
  ["wednesday", "wed", "onsdag", "mittwoch", "mercredi"],
  ["thursday", "thu", "thur", "thurs", "torsdag", "donnerstag", "jeudi"],
  ["friday", "fri", "fredag", "freitag", "vendredi"],
  ["saturday", "sat", "lordag", "samstag", "sonnabend", "samedi"],
];
const WEEKDAY = new RegExp(`(?<![a-z])(?:${WEEKDAYS.flat().sort((a, b) => b.length - a.length).join("|")})(?![a-z])`, "g");
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

registerCapability("date-parse", async (input: CapabilityInput) => {
  const given = input.date_string ?? input.date ?? input.task;
  if (given != null && typeof given !== "string") {
    throw inputRefusal("'date_string' must be text.", "date_string", "Send 'date_string' as text, such as 2026-10-27.");
  }
  const dateString = (given ?? "").trim();
  if (!dateString) throw inputRefusal("'date_string' is required.", "date_string", "Send 'date_string' as a non-empty date string such as 2026-10-27.");

  // The patterns below are for a date with some words around it, not for a document.
  if (dateString.length > 10_000) throw inputRefusal("'date_string' must be at most 10,000 characters.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.");

  return {
    output: parseDate(dateString, orderOf(input.preferred_format)),
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});

type Order = "DMY" | "MDY" | "YMD";
interface Reading { year: number; month: number; day: number; label: string }
/** One date in the text: what it can mean, and what had to be assumed to read it. */
interface Found { index: number; readings: Reading[]; readAs: string; note?: string }

function parseDate(input: string, preferred: Order | null): Record<string, unknown> {
  const folded = fold(input);
  const text = withoutTimes(folded);
  const whole = readWhole(text);
  const found = whole ? [whole] : findDates(text, folded, preferred);
  if (found.length === 0) throw noDate(text);

  const real = found.filter((f) => f.readings.length > 0);
  if (real.length === 0) return notInCalendar(input, found[0].readAs);

  // Two ways of writing the same day settle each other: "03/04/2025 (3 April 2025)".
  const shared = real[0].readings.filter((r) => real.every((f) => f.readings.some((o) => iso(o) === iso(r))));
  const oneDate = shared.length > 0;
  let readings = oneDate ? shared : real[0].readings;
  const notes = [...new Set((oneDate ? real : real.slice(0, 1)).flatMap((f) => f.note ?? []))];

  // "Tue 03/04/2025" can only be the fourth of March.
  const named = oneDate ? [...new Set(text.match(WEEKDAY) ?? [])] : [];
  const weekdays = new Set(named.map((name) => WEEKDAYS.findIndex((names) => names.includes(name))));
  if (weekdays.size === 1) {
    const [weekday] = weekdays;
    const fitting = readings.filter((r) => weekdayOf(r) === weekday);
    if (fitting.length > 0) readings = fitting;
    // "sat" and "wed" are also words, so only a full name is held against the date.
    else if (named.some((name) => name.length > 5)) notes.push(`The text says ${DAY_NAMES[weekday]}, which does not fit the date.`);
  }
  if (preferred && readings[0].label) {
    const asked = readings.filter((r) => r.label === preferred);
    if (asked.length > 0) readings = asked;
    else if (readings.length === 1) notes.push(`Not read as ${preferred}, which does not fit the text; read as ${readings[0].label}.`);
  }

  const others = oneDate ? [] : real.slice(1).flatMap((f) => f.readings);
  const all = new Map<string, string>();
  for (const r of readings) if (!all.has(iso(r))) all.set(iso(r), r.label ? `${iso(r)} (${r.label} interpretation)` : iso(r));
  if (all.size > 1) notes.push(`The order of day and month is not clear; read as ${readings[0].label}. Send preferred_format to choose.`);
  if (others.length > 0) notes.push("The text holds more than one date; the first is given.");
  for (const r of others) if (!all.has(iso(r))) all.set(iso(r), `${iso(r)} (another date in the text)`);

  const chosen = readings[0];
  return {
    input,
    parsed: true,
    iso_date: iso(chosen),
    day: chosen.day,
    month: chosen.month,
    year: chosen.year,
    day_of_week: DAY_NAMES[weekdayOf(chosen)],
    is_ambiguous: all.size > 1,
    possible_interpretations: all.size > 1 ? [...all.values()] : undefined,
    note: notes.length > 0 ? notes.join(" ") : null,
  };
}

/** Lower case, no accents, plain spaces, dashes and apostrophes. */
function fold(input: string): string {
  return input
    .normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ł/g, "l").replace(/ø/g, "o").replace(/ı/g, "i")
    .replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ").trim();
}

const ZONE = String.raw`(?: ?(?:z|utc|gmt|[ecmp][sd]?t|cest|eest|eet|wet|west|bst|ist|jst|kst|msk|a[ecw][sd]t|nz[sd]t|hst|ak[sd]t|sgt|hkt)(?![a-z]))?(?: ?[+-]\d{2}:?\d{2}(?!\d)| ?[+-]\d{2}(?![\d./-]| ?[a-z]))?(?: ?\([^)]{0,60}\))?(?: ?\[[^\]]{0,60}\])?`;
const CLOCK = new RegExp(
  String.raw`(?<!\d)(?:\d{1,2}[:h]\d{2}(?::\d{2}(?:[.,]\d+)?)?(?: ?[ap]\.?m\b\.?)?|\d{1,2}(?:\.\d{2})? ?(?:[ap]\.?m\b\.?|uhr\b)|(?<=\bklo?\.? ?)\d{1,2}(?:\.\d{2})?)(?!\d)${ZONE}`, "g");

/**
 * The text without its times and time zones, which would else be read as a day
 * or a year. The day stays the one that is written: a zone does not move it.
 */
function withoutTimes(text: string): string {
  return text
    .replace(/(\d)t(?=\d{1,2}(?:[:.]|\d{2}|$|[z+-]))/g, "$1 ")
    .replace(/^(\d{8}|\d{4}-\d{2}-\d{2}) (?:\d{2}|\d{4}|\d{6})(?:[.,]\d+)?(?:z|[+-]\d{2}(?::?\d{2})?)?$/, "$1")
    .replace(CLOCK, " ")
    .replace(/ +/g, " ").trim();
}

/** A text that is nothing but digits, or an ISO week. */
function readWhole(text: string): Found | null {
  const week = text.match(/^(\d{4})-?w(\d{1,2})(?:-?(\d))?$/);
  if (week) {
    const [year, number] = [Number(week[1]), Number(week[2])];
    const weekDay = Number(week[3] ?? 1);
    // Week 1 holds 4 January; a week belongs to the year its Thursday is in.
    const jan4 = utc(year, 1, 4);
    const monday = jan4.getTime() + ((number - 1) * 7 - ((jan4.getUTCDay() + 6) % 7)) * DAY_MS;
    const exists = new Date(monday + 3 * DAY_MS).getUTCFullYear() === year && weekDay >= 1 && weekDay <= 7;
    return {
      index: 0,
      readings: exists ? [readingOf(new Date(monday + (weekDay - 1) * DAY_MS))] : [],
      readAs: text.toUpperCase(),
      note: week[3] ? undefined : "The text gives a week and no day; its Monday is given.",
    };
  }

  const compact = text.match(/^((?:19|20)\d{2})(\d{2})(\d{2})(?:\d{6})?$/);
  if (compact && Number(compact[2]) <= 12) return dated(0, [[Number(compact[1]), Number(compact[2]), Number(compact[3]), ""]]);

  // Unix time from 2001 (ten digits) to 2100: other numbers are more likely something else.
  const unix = text.match(/^@?([1-9]\d{9}|[1-9]\d{12})(?:\.\d+)?$/);
  if (unix) {
    const inMs = unix[1].length > 10;
    const ms = Number(unix[1]) * (inMs ? 1 : 1000);
    if (ms < Date.UTC(2100, 0, 1)) {
      return { index: 0, readings: [readingOf(new Date(ms))], readAs: text, note: `Read as Unix time in ${inMs ? "milliseconds" : "seconds"}; the day is the one in UTC.` };
    }
  }
  return null;
}

const MONTH = `(${[...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join("|")})(?![a-z])`;
const DAY = String.raw`(\d{1,2})(?!\d)(?:(?:st|nd|rd|th|er|ste|de|:?[ea]|o)(?![a-z]))?`;
const GAP = String.raw`[ .,/'-]*(?:(?:of|de|del|di|den|the|gada|g)\b[ .,]*)?`;
const NAMED: [RegExp, string][] = [
  [String.raw`(?<!\d)${DAY}${GAP}${MONTH}${GAP}(\d{4})(?!\d)`, "DMY"],
  [String.raw`(?<![a-z])${MONTH}${GAP}${DAY}${GAP}(\d{4})(?!\d)`, "MDY"],
  [String.raw`(?<!\d)(\d{4})${GAP}${MONTH}${GAP}${DAY}(?!\d)`, "YMD"],
  [String.raw`(?<!\d)(\d{4})${GAP}${DAY}${GAP}${MONTH}`, "YDM"],
  [String.raw`^${MONTH}${GAP}(\d{4})${GAP}${DAY}$`, "MYD"],
  [String.raw`(?<!\d)${DAY}${GAP}${MONTH}${GAP}(\d{2})(?! ?,? ?\d)`, "DMY"],
  [String.raw`(?<![a-z])${MONTH}${GAP}${DAY}${GAP}(\d{2})(?! ?,? ?\d)`, "MDY"],
].map(([source, order]) => [new RegExp(source, "g"), order]);
const DAY_AND_MONTH = new RegExp(String.raw`(?<!\d)${DAY}${GAP}${MONTH}|(?<![a-z])${MONTH}${GAP}${DAY}(?!\d)`);
/** "4-8 March": the first day of a range, left over before a date. */
const RANGE = /(?<![\d./-])\d{1,2}(?:st|nd|rd|th|\.)? ?(?:-|to|and|till|bis|und|och|au|et) ?$/;

function findDates(text: string, folded: string, preferred: Order | null): Found[] {
  let left = text;
  const found: Found[] = [];
  const take = (pattern: RegExp, read: (m: string[], index: number) => Found | null) => {
    left = left.replace(pattern, (match: string, ...rest: unknown[]) => {
      const at = rest.findIndex((x) => typeof x === "number");
      const hit = read([match, ...(rest.slice(0, at) as string[])], rest[at] as number);
      if (!hit) return match;
      found.push(hit);
      return "|".repeat(match.length);
    });
  };

  for (const [pattern, order] of NAMED) {
    take(pattern, (m, index) => {
      const part = (p: string) => m[order.indexOf(p) + 1];
      const [year, note] = yearOf(part("Y"));
      return dated(index, [[year, MONTH_OF.get(part("M"))!, Number(part("D")), ""]], note);
    });
  }
  // Year first: 2025-03-04, also with more behind it.
  take(/(?<!\d|\d[./-])(\d{4}) ?([./ -]) ?(\d{1,2}) ?\2 ?(\d{1,3})(?!\d)/g, (m, index) =>
    dated(index, [[Number(m[1]), Number(m[3]), Number(m[4]), ""]]));
  take(/(?<!\d|\d[./-])(\d{1,2})( ?[./-] ?| )(\d{1,2})( ?[./-] ?| )(\d{4}|\d{2})(?![./-]?\d)/g, (m, index) => {
    const [, a, sep, b, , c] = m;
    // With a two-digit year, "2.10.15" may be a version: only a slash or full pairs of digits make it a date inside other text.
    const alone = !/[a-z\d]/.test(`${text.slice(0, index)} ${text.slice(index + m[0].length)}`.replace(WEEKDAY, " ").replace(/\b(?:date|the|den|on|am|le|at|kl)\b/g, " "));
    if (c.length === 2 && !alone && (sep === " " || (!sep.includes("/") && (a.length < 2 || b.length < 2)) || /(?<![a-z])v(?:er|ersion)?\.? ?$/.test(text.slice(0, index)))) return null;
    const [year, note] = yearOf(c);
    const options: Option[] = [[year, Number(b), Number(a), "DMY"], [year, Number(a), Number(b), "MDY"]];
    // Which reading comes first when both are possible: the day, but the month when a time or other text stands with the date.
    if (!sep.includes(".") && !/^\d+(?: ?[./-] ?\d+){2}\.?$/.test(folded)) options.reverse();
    if (c.length === 2 && a.length === 2) options.push([yearOf(a)[0], Number(b), Number(c), "YMD"]);
    const hit = dated(index, options, note);
    // "31/04/25" is a day that does not exist, not 25 April 2031, unless the caller says that the year comes first.
    if (hit.readings.every((r) => r.label === "YMD") && Number(a) <= 31 && preferred !== "YMD") hit.readings = [];
    return hit.readings.length > 0 || sep !== " " ? hit : null;
  });

  // A day left over without its year ("4 March to 8 March 2025") cannot be ignored.
  const over = left.match(DAY_AND_MONTH);
  if (found.length > 0) {
    const repeats = over && found.some((f) => f.readings.some((r) => r.day === Number(over[1] ?? over[4]) && r.month === MONTH_OF.get(over[2] ?? over[3])));
    if ((over && !repeats) || found.some((f) => RANGE.test(left.slice(0, f.index)))) throw severalDays();
    return found.sort((a, b) => a.index - b.index);
  }
  const month = monthOnly(left);
  if (month) return [month];
  if (over) throw /(?<!\d)\d{4}(?!\d)/.test(left) ? severalDays() : inputRefusal("'date_string' gives no year.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.");
  return [];
}

const severalDays = () =>
  inputRefusal("'date_string' holds more than one day, and not each has its own month and year.", "date_string", "Send 'date_string' with one date, such as 2026-10-27.");

const noDate = (text: string) => /^\d{1,2} ?[/.-] ?\d{1,2}$/.test(text.replace(WEEKDAY, "").replace(/^[ ,.]+/, ""))
  ? inputRefusal("'date_string' gives no year.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.")
  : inputRefusal("'date_string' holds no date that can be read.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.");

const YEAR_AND_MONTH = new RegExp(String.raw`(?<![a-z])${MONTH}${GAP}(\d{4})(?! ?\d)|(?<!\d)(\d{4})${GAP}${MONTH}(?! ?\d)`);
/** Without an apostrophe, only a number that cannot be a day is a year: "Mar 99", not "Feb 30". */
const SHORT_YEAR_MONTH = new RegExp(String.raw`^${MONTH}[ ./-]*('\d{2}|3[2-9]|[4-9]\d)$`);

/** "March 2025", "2025-03": the first of the month, with a note that says so. */
function monthOnly(text: string): Found | null {
  const m = text.match(YEAR_AND_MONTH);
  const short = text.match(SHORT_YEAR_MONTH);
  const digits = text.match(/^(?:(\d{4})[/-](\d{1,2})|(\d{1,2})[/-](\d{4}))$/);
  let year: string, month: number;
  if (m) [year, month] = [m[2] ?? m[3], MONTH_OF.get(m[1] ?? m[4])!];
  else if (short) [year, month] = [short[2].replace("'", ""), MONTH_OF.get(short[1])!];
  else if (digits) [year, month] = [digits[1] ?? digits[4], Number(digits[2] ?? digits[3])];
  else return null;
  const [fullYear, note] = yearOf(year);
  const found = dated(0, [[fullYear, month, 1, ""]], ["The text gives no day; the first day of the month is given.", note].filter(Boolean).join(" "));
  return found.readings.length > 0 ? found : null;
}

type Option = [year: number, month: number, day: number, label: string];

function dated(index: number, options: Option[], note?: string): Found {
  const [year, month, day] = options.find((o) => o[1] >= 1 && o[1] <= 12) ?? options[0];
  return {
    index,
    readings: options.filter(([y, m, d]) => isRealDay(y, m, d)).map(([y, m, d, label]) => ({ year: y, month: m, day: d, label })),
    readAs: iso({ year, month, day }),
    note,
  };
}

function yearOf(written: string): [number, string?] {
  const year = Number(written);
  if (written.length > 2) return [year];
  return [year > 50 ? 1900 + year : 2000 + year, "The year has two digits: 00 to 50 is read as 2000 to 2050, 51 to 99 as 1951 to 1999."];
}

/** The answer for a text that reads as a date, on a day (or in a week) that does not exist. */
function notInCalendar(input: string, readAs: string): Record<string, unknown> {
  return {
    input,
    parsed: false,
    iso_date: null,
    day: null,
    month: null,
    year: null,
    day_of_week: null,
    is_ambiguous: null,
    note: null,
    error: `Read as ${readAs}, which does not exist in the calendar.`,
  };
}

/** "MDY", also written "MM/DD/YYYY". Anything else chooses no order. */
function orderOf(given: unknown): Order | null {
  const order = String(given ?? "").toUpperCase().replace(/[^A-Z]/g, "").replace(/(.)\1+/g, "$1");
  return order === "DMY" || order === "MDY" || order === "YMD" ? order : null;
}

const DAY_MS = 86_400_000;

function utc(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day); // Date.UTC would move the years 0 to 99 to 1900.
  return date;
}

function isRealDay(year: number, month: number, day: number): boolean {
  const date = utc(year, month, day);
  return year >= 1 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const readingOf = (date: Date): Reading => ({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), label: "" });
const weekdayOf = (r: Reading): number => utc(r.year, r.month, r.day).getUTCDay();
const iso = (r: { year: number; month: number; day: number }): string => `${String(r.year).padStart(4, "0")}-${pad(r.month)}-${pad(r.day)}`;
const pad = (n: number): string => String(n).padStart(2, "0");
