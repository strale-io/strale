/**
 * Eurostat engine: one figure from one curated Eurostat table, for the place
 * and the date the caller asks about.
 *
 * The settings name the table, the codes that stay fixed and what Eurostat
 * calls each of them. An answer is given only when Eurostat returns exactly
 * that cell under exactly those names: a changed code, another unit, another
 * date or an empty cell is never passed off as the answer. Which tables and
 * places may be resold is decided where eurostat-data decides it.
 */
import { z } from "zod";
import type { CapabilityInput, CapabilityResult } from "../../capabilities/index.js";
import {
  allowedEurostatCountry, checkEurostatMetadata, EUROSTAT_ALLOWED_DATASETS, EUROSTAT_COUNTRY_LABELS,
  EUROSTAT_LICENCE_NOTE, flattenEurostat, type JsonStat,
} from "../../capabilities/eurostat-data.js";
import { EUROSTAT_ALLOWED_REGIONS } from "../../capabilities/lib/eurostat-regions.js";
import { UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { BadInputError, NoFigureError, type FamilyEngine, type JsonSchema, type SourceAnswer } from "../types.js";

const SOURCE = "Eurostat";

/** One Eurostat code with Eurostat's own English name for it. */
const Code = z.record(z.string().min(1)).refine((c) => Object.keys(c).length === 1, "must be one code and its name");
/** Dimensions the tool's input decides, so settings may not. */
const ASKED = ["geo", "time", "freq"];
/** Dimensions that only change how the same figure is expressed. */
const UNITS = ["unit", "currency"];
/**
 * What our wording of the unit must say for each unit code, so a tool cannot
 * call a euro figure dollars, or a percentage a headcount, even when its known
 * answers repeat the mistake. A code that is not here is refused until it is added.
 */
const UNIT_WORDS: Record<string, RegExp> = { PC: /^percent$/, EUR: /^EUR\b/, KWH: /\bper kWh$/ };

const PERIODS = {
  year: { pattern: "^\\d{4}$", example: 2024, freq: "A", schema: { type: "integer", minimum: 1960, maximum: 2100 }, text: "Year, such as 2024." },
  half_year: { pattern: "^\\d{4}-S[12]$", example: "2026-S1", freq: "S", schema: { type: "string", pattern: "^\\d{4}-S[12]$" }, text: "Half-year, such as 2026-S1 for January to June 2026." },
  month: { pattern: "^\\d{4}-(0[1-9]|1[0-2])$", example: "2026-08", freq: "M", schema: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])$" }, text: "Month, such as 2026-08." },
} as const;

export const ConfigSchema = z.object({
  dataset: z.string().refine((d) => EUROSTAT_ALLOWED_DATASETS.includes(d), "is not on the curated Eurostat table list"),
  measure: z.string().min(10).max(200),
  unit: z.string().min(1).max(40),
  place: z.enum(["country", "region"]),
  period: z.enum(["year", "half_year", "month"]),
  fixed: z.record(Code).refine((f) => !Object.keys(f).some((d) => ASKED.includes(d)), "may not fix the place or the date"),
  choice: z.object({
    name: z.string().regex(/^[a-z][a-z_]{2,30}$/),
    dimension: z.string().refine((d) => !ASKED.includes(d) && !UNITS.includes(d), "may not be the place, the date or the unit"),
    description: z.string().min(10),
    default: z.string(),
    options: z.record(Code),
  }).strict().refine((c) => c.default in c.options, "default must be one of the options").optional(),
}).strict().superRefine((c, ctx) => {
  const codes = UNITS.flatMap((d) => Object.keys(c.fixed[d] ?? {}));
  if (!codes.length) ctx.addIssue({ code: "custom", path: ["fixed"], message: "must fix the unit" });
  for (const code of codes) {
    if (!UNIT_WORDS[code]) ctx.addIssue({ code: "custom", path: ["unit"], message: `the engine has no wording for Eurostat's unit ${code} yet` });
    else if (!UNIT_WORDS[code].test(c.unit)) ctx.addIssue({ code: "custom", path: ["unit"], message: `"${c.unit}" is not how we write Eurostat's unit ${code}` });
  }
}).refine((c) => !c.choice || !(c.choice.dimension in c.fixed), "choice and fixed name the same dimension");
type Config = z.infer<typeof ConfigSchema>;

/** Eurostat marks a figure with single letters. */
const FLAGS: Record<string, string> = {
  b: "break in the time series", c: "confidential", d: "definition differs, see Eurostat's metadata", e: "estimated",
  f: "forecast", n: "not significant", p: "provisional", r: "revised", s: "Eurostat estimate", u: "low reliability", z: "not applicable",
};
const note = (flags: unknown): string | null =>
  typeof flags === "string" && flags ? [...flags].map((f) => FLAGS[f] ?? `Eurostat flag ${f}`).join("; ") : null;

const only = (code: Record<string, string>): [string, string] => Object.entries(code)[0];

/** SE, Sweden or sweden; GR and EL for Greece; EU for the 27 members. */
function countryCode(raw: string): string | undefined {
  const text = raw.trim();
  const upper = text.toUpperCase();
  if (upper === "EU" || upper === "EU27_2020") return "EU27_2020";
  const code = upper === "GR" ? "EL" : upper in EUROSTAT_COUNTRY_LABELS ? upper
    : Object.keys(EUROSTAT_COUNTRY_LABELS).find((c) => EUROSTAT_COUNTRY_LABELS[c].toLowerCase() === text.toLowerCase());
  return code && allowedEurostatCountry(code) ? code : undefined;
}

function readPlace(config: Config, input: CapabilityInput): string {
  const raw = input[config.place];
  if (typeof raw !== "string" || !raw.trim()) throw new BadInputError(`'${config.place}' is required.`);
  const shown = raw.trim().slice(0, 40);
  if (config.place === "country") {
    const code = countryCode(raw);
    if (!code) throw new BadInputError(`'country' ${JSON.stringify(shown)} is not covered. Use an EU or EFTA country or an official candidate country, such as SE, or EU for the average.`);
    return code;
  }
  const code = raw.trim().toUpperCase();
  if (code.length > 4 || !EUROSTAT_ALLOWED_REGIONS.has(code)) throw new BadInputError(`'region' ${JSON.stringify(shown)} is not a region code we know. Use a NUTS 1 or NUTS 2 code, such as SE11 for Stockholm.`);
  return code;
}

function readPeriod(config: Config, input: CapabilityInput): string | undefined {
  const raw = input[config.period];
  if (raw === undefined || raw === null || raw === "") return undefined;
  const { pattern, text } = PERIODS[config.period];
  const value = String(raw).trim();
  if (!new RegExp(pattern).test(value)) throw new BadInputError(`'${config.period}' must be a ${text[0].toLowerCase()}${text.slice(1)}`);
  return value;
}

function readChoice(config: Config, input: CapabilityInput): { picked: string; code: Record<string, string> } | undefined {
  if (!config.choice) return undefined;
  const { name, options } = config.choice;
  const picked = input[name] ?? config.choice.default;
  if (typeof picked !== "string" || !Object.hasOwn(options, picked)) throw new BadInputError(`'${name}' must be one of: ${Object.keys(options).join(", ")}.`);
  return { picked, code: options[picked] };
}

/** Eurostat answered, but not with something we can stand behind. A retry would not help. */
const unusable = (detail: string, cause?: unknown) => new UpstreamUnavailableError(SOURCE, detail, { code: "answer_not_usable", retryable: false, cause });

/** The one cell we asked for, or a throw. `codes` maps each dimension to the code and name it must have. */
function readCell(config: Config, answer: SourceAnswer, place: string, asked: string | undefined, codes: Map<string, [string, string]>) {
  const body = answer.body as Record<string, unknown> | null;
  const where = asked ? `in ${asked}` : "in its latest periods";
  const nothing = () => new NoFigureError(`Eurostat has no figure for ${place} ${where} (${config.measure}).`);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw unusable("its answer was not a table.");
  if (answer.status !== 200 || body.error) throw unusable(`it refused the question (HTTP ${answer.status}).`);
  if ((body.extension as { id?: unknown } | undefined)?.id !== config.dataset.toUpperCase()) throw unusable("it answered from another table.");
  let flat: ReturnType<typeof flattenEurostat>;
  try {
    checkEurostatMetadata(body, config.dataset);
    flat = flattenEurostat(body as unknown as JsonStat);
  } catch (err) {
    throw unusable("its answer was not in a form we can use.", err);
  }
  for (const { id, categories } of flat.dimensions) {
    if (ASKED.includes(id)) continue;
    const expected = codes.get(id);
    if (!expected) throw unusable(`the table now also splits by '${id}'.`);
    if (categories.some((c) => c.code !== expected[0] || c.label !== expected[1])) throw unusable(`the table's '${id}' codes have changed.`);
  }
  if ([...codes.keys()].some((id) => !flat.dimensions.some((d) => d.id === id))) throw unusable("the table no longer has every split we ask for.");

  const figures = flat.observations
    .filter((o) => o.geo === place && typeof o.value === "number" && (asked === undefined || o.period === asked))
    .sort((a, b) => String(b.period).localeCompare(String(a.period)));
  if (!figures.length) throw nothing();
  const { period, value, status } = figures[0];
  if (!new RegExp(PERIODS[config.period].pattern).test(String(period))) throw unusable("the table's dates have another form.");
  const placeName = flat.dimensions.find((d) => d.id === "geo")?.categories.find((c) => c.code === place)?.label ?? place;
  return { value: value as number, period: String(period), note: note(status), placeName, updated: typeof body.updated === "string" ? body.updated : null };
}

function inputSchema(config: Config): JsonSchema {
  const { schema, text } = PERIODS[config.period];
  const { choice } = config;
  return {
    type: "object",
    required: [config.place],
    properties: {
      [config.place]: config.place === "country"
        ? { type: "string", description: "Country code or English name, such as SE or Sweden. EU and EFTA countries and official candidates; EU for the EU average." }
        : { type: "string", description: "NUTS 1 or NUTS 2 region code, such as SE11 for Stockholm or ITC4 for Lombardy." },
      ...(choice ? { [choice.name]: { type: "string", enum: Object.keys(choice.options), default: choice.default, description: choice.description } } : {}),
      [config.period]: { ...schema, description: `${text} Leave out for the latest figure.` },
    },
  };
}

const text = (description: string): JsonSchema => ({ type: "string", description });

function outputSchema(config: Config): JsonSchema {
  return {
    type: "object",
    properties: {
      value: { type: "number", description: `${config.measure}, in ${config.unit}.` },
      unit: text("What value is measured in."),
      measure: text("What the figure measures."),
      place: text("Eurostat's code for the place."),
      place_name: text("Eurostat's name for the place."),
      period: text("The period the figure is for."),
      ...(config.choice ? { [config.choice.name]: text(config.choice.description) } : {}),
      definition: { type: "object", additionalProperties: { type: "string" }, description: "Eurostat's own name for each split behind the figure." },
      note: { type: ["string", "null"], description: "Eurostat's remark on this figure, such as provisional; null when there is none." },
      dataset: text("Eurostat's table code."),
      dataset_doi: text("The table's DOI."),
      updated: { type: ["string", "null"], description: "When Eurostat last changed the table." },
      source: text("Who publishes the figure."),
      source_url: text("The address the figure was read from."),
      licence_note: text("Terms of reuse and attribution."),
      as_of: text("When we read it."),
    },
  };
}

async function run(config: Config, input: CapabilityInput, ctx: Parameters<FamilyEngine<Config>["run"]>[2]): Promise<CapabilityResult> {
  const place = readPlace(config, input);
  const asked = readPeriod(config, input);
  const choice = readChoice(config, input);
  const codes = new Map(Object.entries(config.fixed).map(([d, c]) => [d, only(c)]));
  if (choice) codes.set(config.choice!.dimension, only(choice.code));

  const answer = await ctx.fetch(config.dataset, [
    ["lang", "EN"], ["freq", PERIODS[config.period].freq], ["geo", place],
    ...[...codes].map(([d, [code]]) => [d, code] as const),
    // Without a date, the last four periods: the newest one is often still empty for some places.
    ...(asked ? [["sinceTimePeriod", asked], ["untilTimePeriod", asked]] as const : [["lastTimePeriod", "4"]] as const),
  ]);
  const cell = readCell(config, answer, place, asked, codes);
  const as_of = new Date().toISOString();
  return {
    output: {
      value: cell.value, unit: config.unit, measure: config.measure, place, place_name: cell.placeName, period: cell.period,
      ...(choice ? { [config.choice!.name]: choice.picked } : {}),
      definition: Object.fromEntries([...codes].map(([d, [, label]]) => [d, label])),
      note: cell.note, dataset: config.dataset, dataset_doi: `10.2908/${config.dataset.toUpperCase()}`, updated: cell.updated,
      source: SOURCE, source_url: answer.url, licence_note: EUROSTAT_LICENCE_NOTE, as_of,
    },
    provenance: { source: SOURCE, fetched_at: as_of, upstream_vendor: SOURCE, acquisition_method: "direct_api", source_url: answer.url },
  };
}

export const eurostatEngine: FamilyEngine<Config> = {
  id: "eurostat",
  version: 1,
  config: ConfigSchema,
  measures: (config) => {
    const codes = Object.entries(config.fixed).filter(([d]) => !UNITS.includes(d)).map(([d, c]) => [d, [only(c)[0]]] as [string, string[]]);
    if (config.choice) codes.push([config.choice.dimension, Object.values(config.choice.options).map((o) => only(o)[0])]);
    // Every combination of codes the tool can answer for, so a choice covers a tool that fixes one of its options.
    return codes.sort(([a], [b]) => a.localeCompare(b)).reduce<string[]>(
      (all, [d, values]) => all.flatMap((head) => values.map((v) => `${head} ${d}=${v}`)), [config.dataset]);
  },
  inputSchema,
  outputSchema,
  guaranteed: (config) => ["value", "unit", "measure", "place", "place_name", "period", ...(config.choice ? [config.choice.name] : []),
    "definition", "dataset", "dataset_doi", "source", "source_url", "licence_note", "as_of"],
  run,
};
