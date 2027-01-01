/**
 * What a Eurostat tool says about its figure. Every word comes from the names
 * Eurostat gave with the recorded answers, put together by the templates here,
 * so a settings file cannot call a monthly figure yearly, a euro figure
 * dollars, or a price for companies a price for households.
 */
import { checkEurostatMetadata } from "../../capabilities/lib/eurostat.js";
import { stem } from "../free-text.js";
import type { SourceAnswer, Wording } from "../types.js";
import type { Config } from "./engine.js";

/** How each kind of date is asked for, and the name Eurostat must give it. */
export const PERIODS = {
  year: { pattern: "^\\d{4}$", freq: "A", label: "Annual", adverb: "Yearly", word: "year", schema: { type: "integer", minimum: 1960, maximum: 2100 }, text: "Year, such as 2024." },
  half_year: { pattern: "^\\d{4}-S[12]$", freq: "S", label: "Half-yearly, semesterly", adverb: "Half-yearly", word: "half-year", schema: { type: "string", pattern: "^\\d{4}-S[12]$" }, text: "Half-year, such as 2026-S1 for January to June 2026." },
  month: { pattern: "^\\d{4}-(0[1-9]|1[0-2])$", freq: "M", label: "Monthly", adverb: "Monthly", word: "month", schema: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])$" }, text: "Month, such as 2026-08." },
} as const;

/** Dimensions that only change how the same figure is expressed. */
export const UNITS = ["unit", "currency"];
/** How we write a unit code, and the name Eurostat must give it. A code that is not here is refused until it is added. */
const UNIT_TEXT: Record<string, { label: string; text: string; currency?: true }> = {
  PC: { label: "Percentage", text: "percent" },
  EUR: { label: "Euro", text: "EUR", currency: true },
  KWH: { label: "Kilowatt-hour", text: "kWh" },
};

/**
 * What an amount of money is per, where Eurostat says so only on the table's
 * explanatory page. The gate refuses it unless a sentence in EXPLAINED says it.
 */
const MONEY_PER: Record<string, string> = { lc_lci_lev: "hour worked" };

/**
 * Sentences on a table's explanatory page that our wording rests on, word for
 * word, with the heading above it where that has no full stop. The gate looks them up in the copy kept in
 * capabilities/__fixtures__/eurostat, and the card shows them.
 */
const EXPLAINED: Record<string, string[]> = {
  lc_lci_lev: ['The quarterly Labour Cost Index measures short-term trends in "average hourly labour costs", defined as (total) labour costs divided by the corresponding number of hours worked in the quarter in question (see paragraphs 11.26 to 11.31 of Annex A, Chapter 11, to Council Regulation (EC) No 2223/1996 of 25 June 1996 on the European system of national and regional accounts in the Community for the definition of hours worked).'],
  tour_occ_mnor: ["Net occupancy of bedrooms The net occupancy rate of bedrooms in reference period is obtained by dividing the total number of bedrooms used during the reference period (i.e. the sum of the bedrooms in use per day) by the total number of bedrooms available for the reference period (i.e. the sum of bedrooms available per day)."],
};

/**
 * Shorter or plainer words for an exact phrase of Eurostat's, for the 160
 * characters of a description. Each must mean the same: the card shows the
 * second reader both.
 */
const PLAINER: Record<string, string> = {
  "Electricity prices for non-household consumers": "Non-household electricity prices",
  "excluding VAT and other recoverable taxes and levies": "excl. VAT and recoverable taxes",
  "annual energy consumption": "annual use",
  "all ISCED 2011 levels": "all education levels",
  "Labour cost levels": "Labour costs",
  "labour cost for LCI (compensation of employees plus taxes minus subsidies)": "labour cost",
  "economic activity": "activity",
  "industry, construction and services (except public administration, defense, compulsory social security)": "industry, construction and services except public administration",
};
const plainer = (text: string) => PLAINER[text] ?? text;

/** Eurostat's names for everything the settings chose. */
export interface Facts {
  title: string;
  /** Eurostat's own sentence about the table; empty when it has none. */
  about: string;
  /** The address of the table's explanatory page; empty when its answers name none. */
  page: string;
  /** dimension → Eurostat's name for it. */
  dimensions: Record<string, string>;
  /** dimension → code → Eurostat's name for it. */
  labels: Record<string, Record<string, string>>;
}

/** Each dimension with the codes the tool may ask for in it. */
export const chosenCodes = (config: Config): Array<[string, string[]]> => [
  ...Object.entries(config.fixed).map(([d, code]) => [d, [code]] as [string, string[]]),
  ...(config.choice ? [[config.choice.dimension, config.choice.options] as [string, string[]]] : []),
];

interface Body { label?: unknown; extension?: { description?: unknown; annotation?: Array<{ type?: unknown; href?: unknown }> }; dimension?: Record<string, { label?: unknown; category?: { label?: Record<string, unknown> } }> }

export function readFacts(config: Config, answers: ReadonlyArray<Pick<SourceAnswer, "status" | "body">>): Facts {
  const facts: Facts = { title: "", about: "", page: "", dimensions: {}, labels: {} };
  /** Keep a name, and refuse a second, different one for the same thing. */
  const keep = (into: Record<string, string>, key: string, name: unknown, what: string) => {
    if (typeof name !== "string" || !name.trim()) throw new Error(`Eurostat gave no name for ${what}`);
    if ((into[key] ?? name) !== name) throw new Error(`Eurostat's recorded answers name ${what} both "${into[key]}" and "${name}"`);
    into[key] = name;
  };
  const top: Record<string, string> = {};
  for (const { status, body } of answers) {
    if (status !== 200) throw new Error(`Eurostat refused a recorded question (HTTP ${status})`);
    checkEurostatMetadata(body as Parameters<typeof checkEurostatMetadata>[0], config.dataset);
    const { label, extension, dimension = {} } = body as Body;
    keep(top, "title", label, "the table");
    if (typeof extension?.description === "string") facts.about = extension.description;
    const page = extension?.annotation?.find((a) => a.type === "ESMS_HTML")?.href;
    if (typeof page === "string") facts.page = page;
    for (const [d, { label: name, category }] of Object.entries(dimension)) {
      if (d === "geo" || d === "time") continue;
      keep(facts.dimensions, d, name, d);
      facts.labels[d] ??= {};
      for (const [code, text] of Object.entries(category?.label ?? {})) keep(facts.labels[d], code, text, `${d} ${code}`);
    }
  }
  facts.title = top.title ?? "";

  const { freq, label } = PERIODS[config.period];
  const expected: Array<[string, string[]]> = [["freq", [freq]], ...chosenCodes(config)];
  for (const [d, codes] of expected) for (const code of codes) {
    if (!facts.labels[d]?.[code]) throw new Error(`no recorded answer shows a code ${code} in ${d}. Give it a known answer, or correct the code`);
  }
  if (facts.labels.freq[freq] !== label) throw new Error(`Eurostat calls ${freq} "${facts.labels.freq[freq]}", not "${label}"`);
  for (const d of Object.keys(facts.dimensions)) if (!expected.some(([known]) => known === d)) throw new Error(`the table also splits by ${d} ("${facts.dimensions[d]}"): fix a code for it`);
  for (const d of UNITS) {
    const code = config.fixed[d];
    if (!code) continue;
    if (!UNIT_TEXT[code]) throw new Error(`the engine has no wording for Eurostat's unit ${code} ("${facts.labels[d][code]}") yet`);
    if (facts.labels[d][code] !== UNIT_TEXT[code].label) throw new Error(`Eurostat calls ${code} "${facts.labels[d][code]}", not "${UNIT_TEXT[code].label}"`);
  }
  if (config.choice) {
    const named = facts.dimensions[config.choice.dimension];
    const words = named.split(/[^A-Za-z]+/).map(stem);
    if (!config.choice.name.split("_").every((word) => words.includes(stem(word)))) throw new Error(`choice name "${config.choice.name}" is not in Eurostat's name for it, "${named}"`);
  }
  return facts;
}

/** The unit in our words: "percent", "EUR per kWh", or "EUR per hour worked" when the indicator's own name says so. */
export function unitText(config: Config, facts: Facts): string {
  const units = UNITS.flatMap((d) => (config.fixed[d] ? [UNIT_TEXT[config.fixed[d]]] : []));
  const money = units.find((u) => u.currency);
  const amount = units.find((u) => !u.currency);
  if (!money) return amount!.text;
  if (amount) return `${money.text} per ${amount.text}`;
  const per = new Set(chosenCodes(config).filter(([d]) => !UNITS.includes(d)).flatMap(([d, codes]) => codes.map((code) => /\bper ([a-z ]+)$/i.exec(facts.labels[d][code])?.[0] ?? "")).filter(Boolean));
  if (MONEY_PER[config.dataset]) per.add(`per ${MONEY_PER[config.dataset]}`);
  if (per.size > 1) throw new Error(`its codes are measured ${[...per].join(" and ")}: make them separate tools`);
  if (!per.size) throw new Error(`Eurostat's names give ${money.text} without saying per what. Read the table's explanatory page and add it to the engine's list`);
  return [money.text, ...per].join(" ");
}

/** Everyone, every size, every level: a code that leaves nothing out. */
const WHOLE = /^(?:total|all)\b|\ball bands\b/i;
/** The title without the kind of table and the classification it follows. */
export const plainTitle = (title: string) => title.replace(/ - [a-z-]+ data$/i, "").replace(/\s*\([^()]*\)/g, "").trim();
const inSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);

/** What the figure leaves out, in Eurostat's words: an age group, a tax treatment, one kind of room. */
export function narrowedTo(config: Config, facts: Facts): string[] {
  const title = facts.title.toLowerCase();
  return Object.entries(config.fixed).filter(([d]) => !UNITS.includes(d)).map(([d, code]) => facts.labels[d][code])
    // "Electricity" adds nothing to a title that starts with it. "Bedrooms" narrows "bed-places and bedrooms".
    .filter((label) => !WHOLE.test(label) && !title.startsWith(label.toLowerCase()));
}

/** Everything the figure is, in full: the official title, then each split under its official name. */
export function measureText(config: Config, facts: Facts, codes: ReadonlyArray<readonly [string, string]> = Object.entries(config.fixed)): string {
  const splits = codes.filter(([d]) => !UNITS.includes(d)).map(([d, code]) => `${facts.dimensions[d]}: ${facts.labels[d][code]}`);
  return [facts.title, ...splits].join(". ");
}

/** What the caller chooses by. "Annual" when Eurostat says so of the table, so that nobody reads a yearly band as a half-year's use. */
export function choiceName(choice: NonNullable<Config["choice"]>, facts: Facts): string {
  const name = choice.name.replaceAll("_", " ");
  return new RegExp(`\\bannual ${name.split(" ").at(-1)}\\b`, "i").test(facts.about) ? `annual ${name}` : name;
}
/** "Consumption from 500 MWh to 1 999 MWh - band IC" as "500-1999 MWh". Any other name stays whole. */
function rangeText(label: string): string {
  const [, from, unit, to] = /^[a-z ]*\bfrom (\d[\d ]*) (\w+) to (\d[\d ]*) \2(?: - band \w+)?$/i.exec(label) ?? [];
  return unit ? `${from}-${to} ${unit}`.replace(/(\d) (?=\d)/g, "$1") : inSentence(label);
}

const GENERIC = new Set(["and", "the", "for", "level", "type", "class", "classification", "group", "main", "standard", "statistical", "international"]);
/** Do a split named in a title and a dimension's name share a word, such as "educational attainment level" and "Classification of Education"? */
function sameSplit(split: string, dimension: string): boolean {
  const [a, b] = [split, dimension].map((text) => text.split(/[^A-Za-z]+/).filter(Boolean).map(stem).filter((w) => w.length > 2 && !GENERIC.has(w)));
  return a.some((x) => b.some((y) => x === y || (Math.min(x.length, y.length) >= 6 && (x.startsWith(y) || y.startsWith(x)))));
}

/**
 * The title without the splits that are stated elsewhere: what the caller can
 * choose is named after the unit, and what the settings fixed is named as what
 * the figure covers.
 */
function titleSplits(config: Config, facts: Facts): { title: string; fixed: Map<string, string> } {
  const [, subject, list] = /^(.*?) by (.*)$/.exec(plainTitle(facts.title)) ?? [undefined, plainTitle(facts.title), ""];
  const fixed = new Map<string, string>();
  const kept = list.split(/, | and /).filter((split) => {
    if (!split) return false;
    if (/^(?:NUTS \d )?(?:regions?|countr(?:y|ies))$/i.test(split)) return /region/i.test(split) === (config.place === "region");
    if (config.choice && sameSplit(split, facts.dimensions[config.choice.dimension])) return false;
    const dimension = Object.keys(config.fixed).find((d) => !UNITS.includes(d) && sameSplit(split, facts.dimensions[d]));
    if (!dimension) throw new Error(`Eurostat's title says the table is split by ${split}, and the settings neither offer nor fix that`);
    fixed.set(dimension, split);
    return false;
  });
  return { title: [subject, kept.join(" and ")].filter(Boolean).join(" by "), fixed };
}

/**
 * Two things Eurostat puts in one title. Listed, because a program cannot tell
 * that "motor vehicles and trailers" is not "motor" followed by a pair.
 */
const PAIRS = ["bed-places and bedrooms"];

/**
 * A title with one of those pairs, for a tool that fixed one of the two: only
 * that one. Any other title stays, with the fixed one named after it. Gives
 * undefined when there is nothing to shorten.
 */
function onlyOne(title: string, label: string): string | undefined {
  const pair = PAIRS.find((p) => p.split(" and ").includes(label.toLowerCase()));
  // Not when the pair is the end or the start of a longer list.
  const alone = new RegExp(`(?<![\\w-]|, | and )${pair}(?![\\w-]|,| and )`, "i");
  return pair && alone.test(title) ? title.replace(alone, inSentence(label)) : undefined;
}

export function wording(config: Config, facts: Facts): Wording {
  const unit = unitText(config, facts);
  const { adverb, word } = PERIODS[config.period];
  const splits = titleSplits(config, facts);
  const leavesOut = new Set(narrowedTo(config, facts));
  const narrowed = Object.entries(config.fixed).filter(([d]) => !UNITS.includes(d)).flatMap(([d, code]) => {
    const label = facts.labels[d][code];
    const title = onlyOne(splits.title, label);
    if (title) {
      splits.title = title;
      return [];
    }
    if (leavesOut.has(label)) return [inSentence(label)];
    // Everyone or everything, which needs saying only when the title speaks of the parts.
    return splits.fixed.has(d) ? [/^total$/i.test(label) ? `every ${splits.fixed.get(d)}` : inSentence(label)] : [];
  }).map(plainer).filter((label) => !facts.title.toLowerCase().startsWith(label.toLowerCase()));
  const compose = (labels: string[], choice: string) => `${plainer(splits.title)}${labels.length ? `: ${labels.join(", ")}` : ""}. ${adverb}, ${unit}, by ${config.place}${choice}. Source: Eurostat.`;
  // When all of it does not fit, an explanation in brackets goes, never one that says what is left out; the full names are in the output.
  const short = narrowed.map((label) => label.replace(/\s*\((?!except|excl|without|not )[^()]*\)/gi, ""));
  let choice = "";
  if (config.choice) {
    // The choice is always named, and so is what a caller gets without choosing, unless that is everything.
    const usual = facts.labels[config.choice.dimension][config.choice.default];
    choice = ` and ${plainer(choiceName(config.choice, facts))}${WHOLE.test(usual) ? "" : ` (default ${plainer(rangeText(usual))})`}`;
  }
  const all = [compose(narrowed, choice), compose(short, choice)];
  const description = all.find((text) => text.length <= 160);
  if (!description) throw new Error(`Eurostat's names make a description of ${all.at(-1)!.length} characters, and 160 fit: "${all.at(-1)}". The engine needs a shorter template before this table can be sold`);
  return {
    title: facts.title,
    labels: chosenCodes(config).flatMap(([d, codes]) => codes.map((code) => `${facts.dimensions[d]}: ${facts.labels[d][code]} [${code}]`)),
    unit, period: word, description,
    notes: [
      ...(config.choice ? [`When the caller does not choose: ${facts.labels[config.choice.dimension][config.choice.default]}`] : []),
      ...(config.choice && choiceName(config.choice, facts).startsWith("annual ") ? [`"annual" comes from Eurostat's sentence about the table: ${facts.about}`] : []),
      ...(MONEY_PER[config.dataset] ? [`"per ${MONEY_PER[config.dataset]}" is not in these names. It comes from the explanatory page quoted below`] : []),
    ],
    page: facts.page || undefined,
    quotes: EXPLAINED[config.dataset] ?? [],
    quoted: MONEY_PER[config.dataset],
  };
}
