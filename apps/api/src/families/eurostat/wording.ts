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
 * explanatory page. Read there, and kept with the table audit in
 * capabilities/__fixtures__/eurostat (README.md quotes the sentence).
 */
const MONEY_PER: Record<string, string> = { lc_lci_lev: "hour worked" };

/** Eurostat's names for everything the settings chose. */
export interface Facts {
  title: string;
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

interface Body { label?: unknown; dimension?: Record<string, { label?: unknown; category?: { label?: Record<string, unknown> } }> }

export function readFacts(config: Config, answers: ReadonlyArray<Pick<SourceAnswer, "status" | "body">>): Facts {
  const facts: Facts = { title: "", dimensions: {}, labels: {} };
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
    const { label, dimension = {} } = body as Body;
    keep(top, "title", label, "the table");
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

export function wording(config: Config, facts: Facts): Wording {
  const unit = unitText(config, facts);
  const { adverb, word } = PERIODS[config.period];
  const narrowed = narrowedTo(config, facts).map(inSentence);
  const compose = (labels: string[], choice: string) => `${plainTitle(facts.title)}${labels.length ? `: ${labels.join(", ")}` : ""}. ${adverb}, ${unit}, by ${config.place}${choice}. Source: Eurostat.`;
  // When all of it does not fit, an explanation in brackets goes, never one that says what is left out; the full names are in the output.
  const short = narrowed.map((label) => label.replace(/\s*\((?!except|excl|without|not )[^()]*\)/gi, ""));
  const choice = config.choice ? ` and ${config.choice.name.replaceAll("_", " ")}` : "";
  const all = [compose(narrowed, choice), compose(short, choice), compose(short, "")];
  const description = all.find((text) => text.length <= 160);
  if (!description) throw new Error(`Eurostat's names make a description of ${all[2].length} characters, and 160 fit: "${all[2]}". The engine needs a shorter template before this table can be sold`);
  return {
    title: facts.title,
    labels: chosenCodes(config).flatMap(([d, codes]) => codes.map((code) => `${facts.dimensions[d]}: ${facts.labels[d][code]} [${code}]`)),
    unit, period: word, description,
    notes: [
      ...(config.choice ? [`When the caller does not choose: ${facts.labels[config.choice.dimension][config.choice.default]}`] : []),
      ...(MONEY_PER[config.dataset] ? [`"per ${MONEY_PER[config.dataset]}" is not in these names. It comes from the table's explanatory page, saved as apps/api/src/capabilities/__fixtures__/eurostat/${config.dataset}_esms.htm`] : []),
    ],
  };
}
