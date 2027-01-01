/**
 * Holds the few sentences a settings file may write itself (name, question,
 * search tags, limitations) to what the source says about the figure.
 *
 * It works on words, so it can refuse a wrong one but cannot tell whether a
 * sentence of allowed words is true. That is what the second reader is for.
 * "Does cover" passes where the source says "does not cover".
 */
import type { ToolSettings } from "./settings.js";
import type { Wording } from "./types.js";

/** Nothing here is live: a figure is as old as the source's last table. */
const FORBIDDEN = /\b(?:live|real[ -]?time|today(?:'s)?|tonight|tomorrow|yesterday|now|currently|current|instant(?:ly)?|up[ -]to[ -]date|spot|forecasts?|predict\w*|guarantee\w*)\b/i;

/**
 * Words that make a claim about the figure, by the claim they make. Each may be
 * used only when the source's own names make the same claim.
 */
const CLAIMS: Record<string, string[]> = {
  // units and sizes of the number
  euro: ["euro", "eur", "euros"], dollar: ["dollar", "usd"], pound: ["pound", "gbp"], krona: ["krona", "kronor", "sek", "krone"],
  percent: ["percent", "percentage", "pct"], point: ["point"], thousand: ["thousand"], million: ["million"], billion: ["billion"], trillion: ["trillion"],
  kwh: ["kwh", "kilowatt"], mwh: ["mwh", "megawatt"], gwh: ["gwh", "gigawatt"], hour: ["hour", "hourly"], index: ["index", "indice"],
  capita: ["capita", "inhabitant"], total: ["total", "overall", "whole", "entire", "sum", "bill"],
  // a change instead of a level
  change: ["change", "growth", "grow", "grew", "increase", "increased", "decrease", "decreased", "rise", "rose", "risen", "fall", "fell", "fallen", "drop", "dropped", "trend"],
  // who is counted
  women: ["women", "woman", "female", "girl"], men: ["men", "man", "male", "boy"],
  young: ["young", "younger", "youth", "teenager", "teen"], child: ["child", "children", "kid", "minor"], old: ["old", "older", "elderly", "senior", "pensioner", "retired"],
  household: ["household", "home", "domestic", "family", "familie", "residential", "private"],
  nonhousehold: ["nonhousehold", "business", "businesse", "company", "firm", "enterprise", "industrial", "commercial", "corporate"],
  worker: ["worker", "employee", "staff"], tourist: ["tourist", "visitor", "guest"],
  graduate: ["graduate", "educated"], foreign: ["foreign", "foreigner", "immigrant", "migrant"],
  small: ["small", "smaller", "sme"], medium: ["medium", "midsize"], large: ["large", "larger", "big"],
};
/** How the money is counted for tax. Only the table's title may bring these in: the description states the rest in the source's words. */
const TAX = ["vat", "tax", "taxe", "taxation", "levy", "gross", "net", "pretax", "duty"];
const PERIODS: Record<string, string[]> = { day: ["day", "daily"], week: ["week", "weekly"], month: ["month", "monthly"], quarter: ["quarter", "quarterly"], "half-year": ["halfyear", "halfyearly", "semester"], year: ["year", "yearly", "annual", "annually"] };
/** What a name or a search tag may always hold: glue, and the places the tool is asked about. */
const PLAIN = new Set(["a", "an", "the", "of", "in", "by", "for", "per", "and", "or", "to", "on", "with", "from", "eu", "europe", "european", "union", "country", "region", "regional", "national", "official", "statistic", "eurostat", "data", "figure", "rate"]);

/** company, companies and Company are one word. */
export const stem = (word: string): string => word.toLowerCase().replace(/ies$/, "y").replace(/(?<=[a-z]{2}[^su])s$/, "");
/** Words and numbers; "non-household" and "half-year" stay whole, and "1 999" is one number. */
const wordsOf = (text: string): string[] => (text.toLowerCase().replace(/%/g, " percent ").replace(/€/g, " euro ")
  .replace(/\b(non|half)-(?=[a-z])/g, "$1").replace(/(\d) (?=\d{3}\b)/g, "$1").match(/[a-z]+|\d+/g) ?? []).map(stem);
/** A full stop that does not end a sentence. */
const ABBREVIATION = /(?:\b(?:e\.g|i\.e|etc|excl|incl|resp|approx|vs|cf|no|nos|art|para|paras|reg|rev|[a-z]))\.$/i;
/**
 * The whole sentences of a saved page. A clipped one can say the opposite:
 * "cover small businesses" out of "does not cover small businesses". For the
 * same reason lists and tables are left out, since an item means little without
 * the line above it, and where a sentence may not have ended it goes on. So a
 * heading, or a line with no full stop, is part of the sentence after it.
 */
export function sentencesOf(html: string): Set<string> {
  let text = html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, " ");
  for (let before = ""; before !== text;) text = (before = text).replace(/<(ul|ol|table)\b(?:(?!<(?:ul|ol|table)\b)[\s\S])*?<\/\1>/gi, " ... ");
  const blocks = text.replace(/\s+/g, " ").replace(/<\/?(?:p|div|h\d|button)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/[^\S\n]+/g, " ")
    .replace(/\s*\n\s*(?=[-–•a-z.])/g, " ").split(/\s*\n\s*/);
  const out = new Set<string>();
  let sentence = "";
  for (const part of blocks.flatMap((block) => block.trim().split(/(?<=[.!?]["')]?) (?=["'(]?[A-Z])/)).filter(Boolean)) {
    sentence = sentence ? `${sentence} ${part}` : part;
    if (ABBREVIATION.test(sentence) || !/[.!?]["')]?$/.test(sentence)) continue;
    out.add(sentence);
    sentence = "";
  }
  return new Set([...out].filter((s) => /[^.][.!?]["')]?$/.test(s)));
}
const claimsIn = (words: string[], claims: Record<string, string[]>) => Object.entries(claims).flatMap(([claim, said]) => words.filter((w) => said.includes(w)).map((word) => ({ claim, word })));

/**
 * One line for each thing the free text says that the source does not.
 * `page` is the table's saved explanatory page, the only place a limitation may quote.
 */
export function freeTextProblems(settings: Pick<ToolSettings, "name" | "question" | "search_tags" | "limitations">, source: Wording, page?: string): string[] {
  const names = [source.title, ...source.labels, source.unit].join(" . ");
  const inTitle = new Set(wordsOf(source.title));
  const perOf = (text: string) => [...text.toLowerCase().matchAll(/\b(?:per|an|each|every) (kwh|mwh|gwh|hour|day|week|month|quarter|year|person|head|capita|employee|worker|room|night|tonne|litre|kilogram)\b/g)].map((m) => m[1]);
  const perUnit = new Set(perOf(names));
  const out: string[] = [];
  /** `quoted` is what the explanatory page adds to the source's names, for this one text. `alone`: read without the question beside it. */
  const check = (where: string, text: string, { quoted = "", alone = true } = {}) => {
    const sourceWords = wordsOf(`${names} . ${quoted}`);
    const supported = new Set(claimsIn(sourceWords, CLAIMS).map((c) => c.claim));
    const periods = new Set([source.period, ...claimsIn(wordsOf(quoted), PERIODS).map((c) => c.claim)]);
    const words = wordsOf(text);
    const fail = (word: string, why: string) => out.push(`${where} says "${word}", ${why}`);
    const forbidden = FORBIDDEN.exec(text);
    if (forbidden) fail(forbidden[0], "and no published statistic is that");
    for (const { claim, word } of claimsIn(words, CLAIMS)) if (!supported.has(claim)) fail(word, "and nothing in the source's own names does");
    for (const word of words) {
      if (TAX.includes(word) && !inTitle.has(word)) fail(word, "and tax treatment is stated in the source's words, not ours");
      if (/^\d/.test(word) && !sourceWords.includes(word)) fail(word, "a number the source's names do not have");
    }
    // "15 to 74 years" is an age, not how often there is a figure.
    for (const { claim, word } of claimsIn(wordsOf(text.replace(/\d+ years?\b/gi, "")), PERIODS)) if (!periods.has(claim)) fail(word, `and there is one figure per ${source.period}`);
    // "Kilowatt-hour" is in the names of an electricity price, and that does not make the price hourly.
    if (words.includes("hourly") && !perUnit.has("hour")) fail("hourly", `and the unit is ${source.unit}`);
    for (const per of perOf(text)) if (per !== source.period && !perUnit.has(per)) fail(`per ${per}`, `and the unit is ${source.unit}`);
    if (!alone) return;
    const known = new Set([...sourceWords, ...wordsOf(settings.question), ...[...supported].flatMap((c) => CLAIMS[c]), ...[...periods].flatMap((p) => PERIODS[p] ?? [])]);
    const strange = words.filter((w) => !known.has(w) && !PLAIN.has(w));
    if (strange.length) out.push(`${where}: "${strange.join('", "')}" is neither in the source's names nor in the question${quoted && ", nor in what it quotes"}`);
  };
  check("name", settings.name);
  check("question", settings.question, { alone: false });
  for (const tag of settings.search_tags) check(`search tag "${tag}"`, tag);
  const sentences = page === undefined ? undefined : sentencesOf(page);
  const notThere = () => (sentences ? "which is not a whole sentence on the table's saved explanatory page, with any heading above it" : "and no explanatory page is saved for this table");
  for (const quote of source.quotes) if (!sentences?.has(quote)) out.push(`the engine quotes "${quote}", ${notThere()}`);
  const phrase = (text: string) => ` ${wordsOf(text).join(" ")} `;
  if (source.quoted && !source.quotes.some((quote) => phrase(quote).includes(phrase(source.quoted!)))) out.push(`the engine says "${source.quoted}", and none of the sentences it quotes does`);
  for (const { title, text, source_says = [] } of settings.limitations ?? []) {
    const where = `limitation "${title}"`;
    const real = source_says.filter((quote) => sentences?.has(quote));
    for (const quote of source_says) if (!real.includes(quote)) out.push(`${where} quotes "${quote}", ${notThere()}`);
    check(where, `${title}. ${text}`, { quoted: real.join(" . ") });
  }
  return [...new Set(out)];
}
