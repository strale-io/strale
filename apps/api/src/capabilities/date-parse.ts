import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";

/**
 * Month names without accents, as fold() leaves the text. The full names (with
 * their inflected forms) in English, Swedish, German, French, Spanish, Italian,
 * Portuguese, Dutch, Danish, Norwegian, Polish, Romanian, Latvian, Slovenian,
 * Slovak, Hungarian, Turkish and Indonesian. Short forms that are also English
 * words between a day and a year ("set", "out") are left out.
 */
const MONTHS: string[][] = [
  "january jan januari januar ene janner janvier janv enero gennaio janeiro styczen stycznia ianuarie janvaris ocak januara",
  "february feb februari februar fevrier fevr fev febrero febbraio fevereiro luty lutego februarie februaris febr subat februara",
  "march mar mars marz maerz mrz marzo marco maart mrt marts marzec marca martie marec mart maret marcius marc",
  "april apr avril avr abril abr aprile kwiecien kwietnia kwi aprilie aprilis nisan aprila",
  "may maj mai mayo maggio maio mei maja maijs mayis majus",
  "june jun juni juin junio giugno junho czerwiec czerwca iunie junijs junij haziran juna junius",
  "july jul juli juillet juil julio luglio julho lipiec lipca iulie julijs julij temmuz jula julius",
  "august aug ago augusti aout agosto augustus sierpien sierpnia augusts avgust agustos agustus augusta augusztus",
  "september sep sept septembre septiembre settembre setembro wrzesien wrzesnia septembrie septembris eylul septembra szeptember szept",
  "october oct oktober okt ott octobre octubre ottobre outubro pazdziernik pazdziernika octombrie oktobris ekim oktobra",
  "november nov novembre noviembre novembro noiembrie novembris kasim listopad listopada novembra",
  "december dec dezember dez dic decembre diciembre dicembre dezembro desember grudzien grudnia decembrie decembris aralik decembra",
].map((names) => names.split(" "));
const MONTH_OF = new Map(MONTHS.flatMap((names, i) => names.map((name) => [name, i + 1] as const)));

/** Polish for November; the same word is October in Croatian. */
const TWO_MONTHS = /^listopada?$/;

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
const WEEKDAY = String.raw`(?<![a-z])(${WEEKDAYS.flat().sort((a, b) => b.length - a.length).join("|")})(?![a-z])`;
const ANY_WEEKDAY = new RegExp(String.raw`\(${WEEKDAY}\.?\)|${WEEKDAY}\.?`, "g");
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
/**
 * One date in the text: what it can mean, and what had to be assumed to read it.
 * `also` holds days the text can mean if something beside the date belongs to it.
 */
interface Found { index: number; end: number; readings: Reading[]; readAs: string; notes: string[]; also: [Reading, string][] }

function parseDate(input: string, preferred: Order | null): Record<string, unknown> {
  const folded = fold(input);
  if (BEFORE_YEAR_ONE.test(folded)) throw beforeYearOne();
  const text = withoutTimes(folded);
  const whole = readWhole(text);
  const found = whole ? [whole] : findDates(text.replace(ANY_WEEKDAY, " ").replace(/ +/g, " ").trim(), folded, preferred);
  if (found.length === 0) throw noDate(text);

  const real = found.filter((f) => f.readings.length > 0);
  if (real.length === 0) {
    if (/^0000/.test(found[0].readAs)) throw beforeYearOne();
    return notInCalendar(input, found[0].readAs);
  }

  // Two ways of writing the same day settle each other: "03/04/2025 (3 April 2025)". Two dates in digits have the same order.
  const same = (a: Reading, b: Reading) => iso(a) === iso(b) && (a.label === b.label || !a.label || !b.label);
  const shared = real[0].readings.filter((r) => real.every((f) => f.readings.some((o) => same(o, r))));
  const oneDate = shared.length > 0;
  let readings = oneDate ? shared : real[0].readings;
  const used = oneDate ? real : real.slice(0, 1);
  const notes = [...new Set(used.flatMap((f) => f.notes))];

  // "Tue 03/04/2025" can only be the fourth of March.
  const named = oneDate ? [...new Set([...text.matchAll(ANY_WEEKDAY)].map((m) => m[1] ?? m[2]))] : [];
  const weekdays = new Set(named.map((name) => WEEKDAYS.findIndex((names) => names.includes(name))));
  if (weekdays.size === 1) {
    const [weekday] = weekdays;
    const fitting = readings.filter((r) => weekdayOf(r) === weekday);
    if (fitting.length > 0) readings = fitting;
    // "sat" and "wed" are also words, so a short name is held against the date only when it stands beside it.
    else if (named.some((name) => name.length > 5 || besideDate(text, name))) notes.push(`The text says ${DAY_NAMES[weekday]}, which does not fit the date.`);
  }
  const asked = (of: Reading[]) => {
    const fitting = of.filter((r) => r.label === preferred);
    return fitting.length > 0 ? fitting : of;
  };
  if (preferred) {
    readings = asked(readings);
    if (readings[0].label && readings[0].label !== preferred) {
      notes.push(`Not read as ${preferred}, which does not fit the text${readings.length === 1 ? `; read as ${readings[0].label}` : ""}.`);
    }
  }

  const all = new Map<string, string>();
  const list = (r: Reading, why: string) => { if (!all.has(iso(r))) all.set(iso(r), why ? `${iso(r)} (${why})` : iso(r)); };
  for (const r of readings) list(r, r.label && `${r.label} interpretation`);
  if (all.size > 1) notes.push(`The order of day and month is not clear; read as ${readings[0].label}.${preferred ? "" : " Send preferred_format to choose."}`);
  for (const f of used) for (const [r, why] of f.also) if (!r.label || readings.some((x) => x.label === r.label)) list(r, why);
  if (!oneDate) {
    notes.push("The text holds more than one date; the first is given.");
    for (const f of real.slice(1)) for (const r of asked(f.readings)) list(r, "another date in the text");
  }
  const missing = [...new Set(found.filter((f) => f.readings.length === 0).map((f) => f.readAs))];
  if (missing.length > 0) notes.push(`The text also holds ${missing.join(", ")}, which ${missing.length === 1 ? "does" : "do"} not exist in the calendar.`);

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

const besideDate = (text: string, name: string): boolean =>
  new RegExp(String.raw`(?<![a-z])${name}[ .,()]*(?:\d|${MONTH})|(?:\d|${MONTH})[ .,()]*${name}(?![a-z])`).test(text);

/** "44 BC", "500 BCE", "44 f.Kr.", "44 v. Chr.", "44 av. J.-C.", "-0043-03-15"; not "2025 BC Hydro" or "2025 av J. Svensson". */
const BEFORE_YEAR_ONE = /(?<!(?:19|20)\d)\d ?(?:bce?|b\. ?c\.(?: ?e\.)?|f\.? ?kr|v\.? ?chr|av\.? ?j|a\. ?c\.)(?![a-z])|^-\d{4}-\d{2}/;
const beforeYearOne = () =>
  inputRefusal("'date_string' holds a date before year 1, which is not supported.", "date_string", "Send 'date_string' with a date from year 1 on, such as 2026-10-27.");

/** Lower case, no accents, plain spaces, dashes and apostrophes. */
function fold(input: string): string {
  return input
    .normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ø/g, "o").replace(/ı/g, "i")
    .replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u2018\u2019`]/g, "'")
    .replace(/\s+/g, " ").trim();
}

/** Nearly every short name of a time zone ends in "t": CET, EST, AKDT, SAST. */
const ZONE = String.raw`(?: ?(?:z|utc|gmt|msk|wib|wita|(?!(?:sat|oct|okt|ott|sept|aout)(?![a-z]))[a-z]{2,3}t)(?![a-z]))?(?: ?[+-]\d{2}:?\d{2}(?!\d)| ?[+-]\d{2}(?![\d./-]| ?[a-z]))?(?: ?\((?!${WEEKDAY})[^()\d]{0,60}(?:[+-]\d{1,2}(?::?\d{2})?)?\))?(?: ?\[[^\]\d]{0,60}(?:[+-]\d{1,2}(?::?\d{2})?)?\])?`;
const CLOCK = new RegExp(
  String.raw`(?:(?<![a-z])at |@ ?)?(?<!\d)(?:\d{1,2}[:h]\d{2}(?::\d{2}(?:[.,]\d+)?)?(?: ?[ap]\.?m\b\.?)?|\d{1,2}\.\d{2}\.\d{2}\.\d{3,}(?: ?[ap]m\b)?|(?<=\d )\d{1,2}\.\d{2}\.\d{2} ?[ap]m\b|\d{1,2}(?:\.\d{2})? ?(?:[ap]\.?m\b\.?|uhr\b)|(?<=\bklo?\.? ?)\d{1,2}(?:\.\d{2})?)(?!\d)${ZONE}`, "g");

/**
 * The text without its times and time zones, which would else be read as a day
 * or a year. The day stays the one that is written: a zone does not move it.
 */
function withoutTimes(text: string): string {
  return text
    .replace(/(\d)t(?=\d{1,2}(?:[:.]|\d{2}|$|[z+-]))/g, "$1 ")
    .replace(/^(\d{8}|\d{4}-\d{2}-\d{2}) (?:\d{2}|\d{4}|\d{6})(?:[.,]\d+)?(?:z|[+-]\d{2}(?::?\d{2})?)?$/, "$1")
    .replace(/(\d{4}-\d{2}-\d{2})[ _-](?:[01]\d|2[0-3])-[0-5]\d-[0-5]\d(?![\d-])/g, "$1 ") // "2025-03-04_10-30-00", in a file name
    .replace(CLOCK, " ")
    .replace(/^\+0{0,2}(?=\d{4}-\d{2}-\d{2})/, "") // "+002025-04-03", ISO 8601 with a longer year
    .replace(/ +/g, " ").replace(OUTER, "");
}

/** Quotes, brackets and punctuation around the whole text. An apostrophe in front can belong to a year. */
const OUTER = /^[^\p{L}\d'@+-]+|(?<![^\p{L}\d°])[^\p{L}\d°]+$/gu;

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
      ...NOWHERE,
      readings: exists ? [readingOf(new Date(monday + (weekDay - 1) * DAY_MS))] : [],
      readAs: text.toUpperCase(),
      notes: week[3] ? [] : ["The text gives a week and no day; its Monday is given."],
    };
  }

  // Unix time from 2001 (ten digits) to 2100: other numbers are more likely something else.
  let unix: Found | null = null;
  const seconds = text.match(/^@?([1-9]\d{9}|[1-9]\d{12})(?:\.\d+)?$/);
  if (seconds) {
    const inMs = seconds[1].length > 10;
    const ms = Number(seconds[1]) * (inMs ? 1 : 1000);
    if (ms < Date.UTC(2100, 0, 1)) {
      unix = { ...NOWHERE, readings: [readingOf(new Date(ms))], readAs: text, notes: [`Read as Unix time in ${inMs ? "milliseconds" : "seconds"}; the day is the one in UTC.`] };
    }
  }

  // 20250304, also with an hour, minutes and seconds behind it.
  const compact = text.match(/^((?:19|20)\d{2})(\d{2})(\d{2})(?:([01]\d|2[0-3])(?:[0-5]\d(?:[0-5]\d)?)?)?$/);
  if (compact && Number(compact[2]) <= 12) {
    const date = dated(0, 0, [[Number(compact[1]), Number(compact[2]), Number(compact[3]), ""]]);
    if (!unix) return date;
    if (date.readings.length > 0) return { ...date, notes: ["Read as a date and an hour; the number can also be Unix time in seconds."], also: [[unix.readings[0], "as Unix time in seconds"]] };
  }
  return unix;
}
const NOWHERE = { index: 0, end: 0, also: [] };

const MONTH = `(${[...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join("|")})(?![a-z])`;
const DAY = String.raw`(\d{1,2})(?!\d)(?:(?:°| ?:?(?:st|nd|rd|th)|er|ste|de|:?[ea]|o)(?![a-z]))?`;
/** What can stand between a day and a month: "3rd day of the month of April". */
const GAP = String.raw`[ .,/'_-]*(?:(?:of|day|month|de|del|di|den|the|gada|g)(?![a-z])[ .,]*)*`;
/** And beside a year, also: "3 April (2025)", "3 April, in 2025", "den 3 april år 2025". */
const YEAR_GAP = String.raw`[ .,/'()_-]*(?:(?:of|day|month|de|del|di|den|the|gada|g|in|year|ar|ano|anno|roku|l|an|ad|des|jahre?s?)(?![a-z])[ .,()']*)*`;
/** Behind a year of two digits: not "12th", "10h", "50%" or another number. */
const NO_MORE = String.raw`(?![a-z]| ?[%°]| ?[,./-]? ?\d)`;
const NAMED: [RegExp, string][] = [
  [String.raw`(?<!\d)${DAY}${GAP}${MONTH}${YEAR_GAP}(\d{4})(?!\d)`, "DMY"],
  [String.raw`(?<![a-z])${MONTH}${GAP}${DAY}${YEAR_GAP}(\d{4})(?!\d)`, "MDY"],
  [String.raw`(?<!\d)(\d{4})${YEAR_GAP}${MONTH}${GAP}${DAY}(?!\d)`, "YMD"],
  [String.raw`(?<!\d)(\d{4})${YEAR_GAP}${DAY}${GAP}${MONTH}`, "YDM"],
  [String.raw`^${MONTH}${YEAR_GAP}(\d{4})${YEAR_GAP}${DAY}$`, "MYD"],
  [String.raw`(?<!\d)${DAY}${GAP}${MONTH}${GAP}(\d{2})${NO_MORE}`, "DMY"],
  [String.raw`(?<![a-z]|\d[ .]{1,2}(?=[a-z.]+ ?\d+[./-]\d))${MONTH}${GAP}${DAY}${GAP}(\d{2})${NO_MORE}`, "MDY"],
].map(([source, order]) => [new RegExp(source, "g"), order]);
const DAY_AND_MONTH = new RegExp(String.raw`(?<!\d)${DAY}${GAP}${MONTH}|(?<![a-z])${MONTH}${GAP}${DAY}(?!\d)`);

/** A number that can be a day, and does not belong to a longer number, a name ("A4") or a label ("no. 4"). */
const LABEL = String.raw`(?:#|(?<![a-z])(?:no|nr|number|invoice|order|item|room|page|chapter|section|article|part|version|ref|id|at|um|kl|week|vecka|v)\.? ?)`;
const LOOSE = String.raw`(?<![a-z\d|]|\d[.,:/-]|${LABEL})(0?[1-9]|[12]\d|3[01])(?!\d|:(?![ea](?![a-z]))|[./,-]\d)(?: ?(?:st|nd|rd|th)(?![a-z])|°|:?[a-z]{1,2}(?![a-z]))?`;
/** Signs and words that join two days: "4-8 March", "4 and 8 March"; UNTIL adds "24 -> 31", "24 t.o.m. 31" and "den 24 - den 31". */
const JOIN = String.raw` ?(?:[-/&+~]|\.{2,}|(?<![a-z])(?:to|and|or|till|bis|und|och|au|et)(?![a-z])) ?`;
const UNTIL = String.raw`(?:${JOIN}| ?(?:->?|t\.o\.m\.) ?(?:(?:den|the|le|el) )?)`;
const RANGE = new RegExp(String.raw`${LOOSE}\.?${UNTIL}$`);
/** The same for a day and a month in digits: "03.03. bis 25.03.2025", "3/3 al 25/3/2025". */
const SHORT_RANGE = new RegExp(String.raw`(?<![\d./-]|${LABEL})(?:(?:0?[1-9]|[12]\d|3[01]) ?[./-] ?(?:0?[1-9]|1[0-2])|(?:0?[1-9]|1[0-2]) ?[./-] ?(?:0?[1-9]|[12]\d|3[01]))\.?(?:${UNTIL}| (?:al?|tot|til|do|ate|t/m) )(?:(?:zum|den|the|le|el|il) )?$`);
/** Or any one word that does not begin a date: "3 tot 5 april" and "del 3 al 5 de abril", not "2 days before" or "12 due". */
const BEFORE = new RegExp(String.raw`${LOOSE}[ .,;*=→>]*(?:(?<![a-z])(?!(?:on|due|by|am|den|le|from|dated|before|after|since|h|hours?|days?|weeks?|months?|years?)(?![a-z]))[a-z/]{1,10}[ .,]+(?:(?:el|the|le|den|de|il|zum)[ .]+)?)?$`);
const AFTER = new RegExp(String.raw`^(?:-(?=\d)| - |[ ,]+| ?/ ?|${JOIN.replace("[-/&+~]", "[/&~]")})${LOOSE.replace("[a-z\\d|]", "[a-z\\d]")}(?! ?[a-z%])`);
/** "3 April 2024/2025". */
const OTHER_YEAR = /^ ?[/-] ?((?:19|20)\d{2})(?![\d./-])/;
/** "April-May 2025", "April to May 2025": another month before this one. */
const MONTH_BEFORE = new RegExp(String.raw`(?<![a-z])${MONTH}[ .]*(?:\d{4})?(?:${JOIN}|[ .,]+(?!be )[a-z]{1,5} )$`);
/** "On the third of April 2025": a day in words, which is not read. */
const DAY_IN_WORDS = /(?:first|second|third|(?<!mon)th)(?: day)? of (?:the month of )?$/;

function findDates(text: string, folded: string, preferred: Order | null): Found[] {
  let left = text;
  const found: Found[] = [];
  const take = (pattern: RegExp, read: (m: string[], index: number, end: number) => Found | null) => {
    left = left.replace(pattern, (match: string, ...rest: unknown[]) => {
      const at = rest.findIndex((x) => typeof x === "number");
      const index = rest[at] as number;
      const hit = read([match, ...(rest.slice(0, at) as string[])], index, index + match.length);
      if (!hit) return match;
      found.push(hit);
      return "|".repeat(match.length);
    });
  };

  // Again while a date was found, for what stood against the last one ("2025-04-03/2025-04-05"); a long list is known to be one by then.
  for (let pass = 0, before = -1; pass < 5 && before < found.length; pass++) {
    before = found.length;
    for (const [pattern, order] of NAMED) {
      take(pattern, (m, index, end) => {
        const part = (p: string) => m[order.indexOf(p) + 1];
        const [year, note] = yearOf(part("Y"));
        return inMonth(part("M"), dated(index, end, [[year, MONTH_OF.get(part("M"))!, Number(part("D")), ""]], note));
      });
    }
    // Year first: 2025-03-04, also with more behind it.
    take(/(?<!\d|\d[./-])(\d{4}) ?([./ -]) ?(\d{1,2}) ?\2 ?(\d{1,3})(?!\d)/g, (m, index, end) =>
      dated(index, end, [[Number(m[1]), Number(m[3]), Number(m[4]), ""]]));
    take(/(?<!\d|\d[./-])(\d{1,2})( ?[./-] ?| )(\d{1,2})( ?[./-] ?| )(\d{4}|\d{2})(?![./-]?\d(?!\d?([./-])\d{1,2}\6\d{2}))/g, (m, index, end) => {
      const [, a, sep, b, , c] = m;
      const [before, behind] = [text.slice(0, index), text.slice(end)];
      // Inside other text three short numbers are a date only with signs between them, and "version 2.10.15" is none.
      if (c.length === 2 && ((sep === " " && /[a-z\d]/.test((before + behind).replace(DATE_WORDS, ""))) || /(?<![a-z])(?:v|ver|version|release|rev|build)\.? ?$/.test(before))) return null;
      const [year, note] = yearOf(c);
      const options: Option[] = [[year, Number(b), Number(a), "DMY"], [year, Number(a), Number(b), "MDY"]];
      // Which reading comes first when both are possible: the day, but the month when a time or other words stand with the date.
      if (!sep.includes(".") && !/^\d+(?:(?: ?[./-] ?| )\d+){2}$/.test(folded.replace(OUTER, ""))) options.reverse();
      if (c.length === 2 && a.length === 2) options.push([yearOf(a)[0], Number(b), Number(c), "YMD"]);
      const hit = dated(index, end, options, note);
      // "31/04/25" is a day that does not exist, not 25 April 2031, unless the caller says that the year comes first.
      if (hit.readings.every((r) => r.label === "YMD") && Number(a) >= 1 && Number(a) <= 31 && preferred !== "YMD") hit.readings = [];
      return hit.readings.length > 0 || sep !== " " ? hit : null;
    });
  }

  // A day left over without its year ("4 March to 8 March 2025") cannot be ignored.
  const over = left.match(DAY_AND_MONTH);
  if (found.length > 0) {
    const repeats = over && found.some((f) => f.readings.some((r) => r.day === Number(over[1] ?? over[4]) && r.month === MONTH_OF.get(over[2] ?? over[3])));
    if ((over && !repeats) || found.some((f) => [RANGE, SHORT_RANGE].some((range) => range.test(left.slice(Math.max(0, f.index - 60), f.index))))) throw severalDays();
    for (const f of found) addNeighbours(f, left);
    return found.sort((a, b) => a.index - b.index);
  }
  const month = monthOnly(left);
  if (month) return [month];
  if (over && !/(?<!\d)\d{4}(?!\d)/.test(left)) throw noYear();
  if (over) {
    throw new RegExp(LOOSE).test(left.replace(over[0], "|")) ? severalDays()
      : inputRefusal("'date_string' has other text between the day and the year.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.");
  }
  return [];
}
/** Words that go with a date in digits and do not make it part of a sentence. */
const DATE_WORDS = /(?<![a-z])(?:date|the|den|on|am|le|at|kl)(?![a-z])/g;

/** A number or a year that stands against the date may belong to it: list what the text then means. */
function addNeighbours(f: Found, left: string): void {
  const [before, behind] = [left.slice(Math.max(0, f.index - 60), f.index), left.slice(f.end, f.end + 60)];
  const number = before.match(BEFORE)?.[1] ?? behind.match(AFTER)?.[1];
  const otherYear = behind.match(OTHER_YEAR)?.[1];
  const add = (change: Partial<Reading>, why: string, note: string) => {
    const days = f.readings.map((r) => ({ ...r, ...change })).filter((r) => isRealDay(r.year, r.month, r.day) && !f.readings.some((o) => iso(o) === iso(r)));
    if (days.length === 0) return;
    f.also.push(...days.map((r): [Reading, string] => [r, why]));
    f.notes.push(note);
  };
  if (number) add({ day: Number(number) }, `if ${number} is a day too`, `The number ${number} beside the date may be another day.`);
  if (otherYear) add({ year: Number(otherYear) }, `with the year ${otherYear}`, `The text gives a second year, ${otherYear}.`);
}

/** Adds the other month when the name means two. */
function inMonth(name: string, found: Found): Found {
  if (!TWO_MONTHS.test(name) || found.readings.length === 0) return found;
  found.also.push(...found.readings.map((r): [Reading, string] => [{ ...r, month: 10 }, "if the month is Croatian"]));
  found.notes.push(`'${name}' is read as Polish, November; in Croatian it is October.`);
  return found;
}

const severalDays = () =>
  inputRefusal("'date_string' holds more than one day, and not each has its own month and year.", "date_string", "Send 'date_string' with one date, such as 2026-10-27.");
const noYear = () =>
  inputRefusal("'date_string' gives no year.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.");

const noDate = (text: string) => /^\d{1,2} ?[/.-] ?\d{1,2}$/.test(text.replace(ANY_WEEKDAY, "").replace(/^[ ,.]+/, ""))
  ? noYear()
  : inputRefusal("'date_string' holds no date that can be read.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.");

const YEAR_AND_MONTH = new RegExp(String.raw`(?<![a-z])${MONTH}${YEAR_GAP}(\d{4})(?!\d)|(?<!\d)(\d{4})${YEAR_GAP}${MONTH}`, "g");
/** Without an apostrophe, only a number that cannot be a day is a year: "Mar 99", not "Feb 30". */
const SHORT_YEAR_MONTH = new RegExp(String.raw`^${MONTH}[ ./-]*('\d{2}|3[2-9]|[4-9]\d)$`);
/** Inside other text only with a sign between them and a year of our time, and not "Q3/2025" or "week 10/2025". */
const MONTH_IN_DIGITS = /^(\d{4})[ ./-](\d{1,2})$|^(\d{1,2})[ ./-](\d{4})$|(?<![a-z\d./-]|(?<![a-z])(?:weeks?|wk|vecka|uke|uge|woche|semaine|semana|kw|v|w|q|quarter)[.:]? )(?:((?:19|20)\d{2})[./-](\d{1,2})|(\d{1,2})[./-]((?:19|20)\d{2}))(?![./-]?\d)/;

/** "March 2025", "2025-03": the first of the month, with a note that says so. */
function monthOnly(text: string): Found | null {
  const [m, second] = text.matchAll(YEAR_AND_MONTH);
  const short = text.match(SHORT_YEAR_MONTH);
  const digits = text.match(MONTH_IN_DIGITS);
  let hit: RegExpMatchArray, name = "", year: string, month: number;
  if (m) [hit, name, year] = [m, m[1] ?? m[4], m[2] ?? m[3]];
  else if (short) [hit, name, year] = [short, short[1], short[2].replace("'", "")];
  else if (digits) [hit, year] = [digits, digits[1] ?? digits[4] ?? digits[5] ?? digits[8]];
  else return null;
  month = MONTH_OF.get(name) ?? Number(digits![2] ?? digits![3] ?? digits![6] ?? digits![7]);
  if (second || MONTH_BEFORE.test(text.slice(0, hit.index))) {
    throw inputRefusal("'date_string' holds more than one month and no day.", "date_string", "Send 'date_string' with one date, such as 2026-10-27.");
  }
  if (new RegExp(LOOSE).test(text.replace(hit[0], "|")) || DAY_IN_WORDS.test(text.slice(0, hit.index))) {
    throw inputRefusal("'date_string' holds a month and a year, and something that may be the day but cannot be read as one.", "date_string", "Send 'date_string' with a day, month and year, such as 2026-10-27.");
  }
  const [fullYear, note] = yearOf(year);
  const found = dated(0, 0, [[fullYear, month, 1, ""]], "The text gives no day; the first day of the month is given.", note);
  return found.readings.length > 0 ? inMonth(name, found) : null;
}

type Option = [year: number, month: number, day: number, label: string];

function dated(index: number, end: number, options: Option[], ...notes: (string | undefined)[]): Found {
  const [year, month, day] = options.find((o) => o[1] >= 1 && o[1] <= 12) ?? options[0];
  return {
    index,
    end,
    readings: options.filter(([y, m, d]) => isRealDay(y, m, d)).map(([y, m, d, label]) => ({ year: y, month: m, day: d, label })),
    readAs: iso({ year, month, day }),
    notes: notes.filter((note) => note !== undefined),
    also: [],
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

/** "MDY", also written "MM/DD/YYYY". */
function orderOf(given: unknown): Order | null {
  if (given == null || given === "") return null;
  const order = String(given).toUpperCase().replace(/[ ./-]/g, "").replace(/(.)\1+/g, "$1");
  if (order === "DMY" || order === "MDY" || order === "YMD") return order;
  throw inputRefusal("'preferred_format' must be DMY, MDY or YMD.", "preferred_format", "Send 'preferred_format' as DMY, MDY or YMD, or leave it out.");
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
