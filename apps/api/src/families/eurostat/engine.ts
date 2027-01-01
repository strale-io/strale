/**
 * Eurostat engine: one figure from one curated Eurostat table, for the place
 * and the date the caller asks about.
 *
 * The settings name the table and the codes. What those codes mean is read from
 * Eurostat's recorded answers (wording.ts), never from the settings. An answer
 * is given only when Eurostat returns exactly that cell under exactly those
 * names: a changed code, another unit, another date or an empty cell is never
 * passed off as the answer. Which tables and places may be resold is decided
 * where eurostat-data decides it.
 */
import { z } from "zod";
import type { CapabilityInput, CapabilityResult } from "../../capabilities/index.js";
import {
  allowedEurostatCountry, checkEurostatMetadata, EUROSTAT_ALLOWED_DATASETS, EUROSTAT_COUNTRY_LABELS,
  EUROSTAT_LICENCE_NOTE, flattenEurostat, type JsonStat,
} from "../../capabilities/lib/eurostat.js";
import { EUROSTAT_ALLOWED_REGIONS } from "../../capabilities/lib/eurostat-regions.js";
import { UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { BadInputError, NoFigureError, type FamilyEngine, type JsonSchema, type SourceAnswer, type SourceFetch } from "../types.js";
import { choiceName, chosenCodes, measureText, narrowedTo, PERIODS, plainTitle, readFacts, UNITS, unitText, wording, type Facts } from "./wording.js";

const SOURCE = "Eurostat";

/** Dimensions the tool's input decides, so settings may not. */
const ASKED = ["geo", "time", "freq"];
const Code = z.string().regex(/^[A-Za-z0-9_.-]+$/, "must be a Eurostat code");

export const ConfigSchema = z.object({
  dataset: z.string().refine((d) => EUROSTAT_ALLOWED_DATASETS.includes(d), "is not on the curated Eurostat table list"),
  place: z.enum(["country", "region"]),
  period: z.enum(["year", "half_year", "month"]),
  /** dimension → the one code the tool keeps. */
  fixed: z.record(Code).refine((f) => !Object.keys(f).some((d) => ASKED.includes(d)), "may not fix the place or the date")
    .refine((f) => UNITS.some((d) => f[d]), "must fix the unit"),
  /** One split the caller may choose, by Eurostat's own codes. */
  choice: z.object({
    name: z.string().regex(/^[a-z][a-z_]{2,30}$/),
    dimension: z.string().refine((d) => !ASKED.includes(d) && !UNITS.includes(d), "may not be the place, the date or the unit"),
    default: Code,
    options: z.array(Code).min(2).refine((o) => new Set(o).size === o.length, "names a code twice"),
  }).strict().refine((c) => c.options.includes(c.default), "default must be one of the options").optional(),
}).strict().refine((c) => !c.choice || !(c.choice.dimension in c.fixed), "choice and fixed name the same dimension");
export type Config = z.infer<typeof ConfigSchema>;

/** Condition (a) of the terms record, in the words eurostat-data uses: which rights statements were looked at. */
const rightsChecked = (sourceFound: boolean) => (sourceFound
  ? "Source declarations checked in the returned JSON-stat metadata; separately linked ESMS documents and catalogue rights notices are not inspected."
  : "No source declaration exposed in the returned JSON-stat metadata. Third-party restrictions may be unexposed; separately linked ESMS documents and catalogue rights notices are not inspected. Explicit dataset-prefix and trade-theme refusals still apply.");

/** Eurostat marks a figure with single letters. */
const FLAGS: Record<string, string> = {
  b: "break in the time series", c: "confidential", d: "definition differs, see Eurostat's metadata", e: "estimated",
  f: "forecast", n: "not significant", p: "provisional", r: "revised", s: "Eurostat estimate", u: "low reliability", z: "not applicable",
};
const note = (flags: unknown): string | null =>
  typeof flags === "string" && flags ? [...flags].map((f) => FLAGS[f] ?? `Eurostat flag ${f}`).join("; ") : null;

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

/** Every dimension with the one code this question is about. */
function readCodes(config: Config, input: CapabilityInput): Array<[string, string]> {
  const codes = Object.entries(config.fixed);
  if (!config.choice) return codes;
  const { name, dimension, options } = config.choice;
  const picked = input[name] ?? config.choice.default;
  if (typeof picked !== "string" || !options.includes(picked)) throw new BadInputError(`'${name}' must be one of: ${options.join(", ")}.`);
  return [...codes, [dimension, picked]];
}

/** Eurostat answered, but not with something we can stand behind. A retry would not help. */
const unusable = (detail: string, cause?: unknown) => new UpstreamUnavailableError(SOURCE, detail, { code: "answer_not_usable", retryable: false, cause });

/** The one cell we asked for, or a throw. */
function readCell(config: Config, facts: Facts, answer: SourceAnswer, place: string, asked: string | undefined, codes: Map<string, string>) {
  const body = answer.body as Record<string, unknown> | null;
  const where = asked ? `in ${asked}` : "in its latest periods";
  const nothing = () => new NoFigureError(`Eurostat has no figure for ${place} ${where} (${plainTitle(facts.title)}).`);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw unusable("its answer was not a table.");
  if (answer.status !== 200 || body.error) throw unusable(`it refused the question (HTTP ${answer.status}).`);
  if ((body.extension as { id?: unknown } | undefined)?.id !== config.dataset.toUpperCase()) throw unusable("it answered from another table.");
  let flat: ReturnType<typeof flattenEurostat>;
  let sourceFound: boolean;
  try {
    sourceFound = checkEurostatMetadata(body, config.dataset);
    flat = flattenEurostat(body as unknown as JsonStat);
  } catch (err) {
    throw unusable("its answer was not in a form we can use.", err);
  }
  for (const { id, categories } of flat.dimensions) {
    if (ASKED.includes(id)) continue;
    const expected = codes.get(id);
    if (!expected) throw unusable(`the table now also splits by '${id}'.`);
    if (categories.some((c) => c.code !== expected || c.label !== facts.labels[id][expected])) throw unusable(`the table's '${id}' codes have changed.`);
  }
  if ([...codes.keys()].some((id) => !flat.dimensions.some((d) => d.id === id))) throw unusable("the table no longer has every split we ask for.");

  const figures = flat.observations
    .filter((o) => o.geo === place && typeof o.value === "number" && (asked === undefined || o.period === asked))
    .sort((a, b) => String(b.period).localeCompare(String(a.period)));
  if (!figures.length) throw nothing();
  const { period, value, status } = figures[0];
  if (!new RegExp(PERIODS[config.period].pattern).test(String(period))) throw unusable("the table's dates have another form.");
  const placeName = flat.dimensions.find((d) => d.id === "geo")?.categories.find((c) => c.code === place)?.label ?? place;
  return { value: value as number, period: String(period), note: note(status), placeName, sourceFound, updated: typeof body.updated === "string" ? body.updated : null };
}

function inputSchema(config: Config, facts: Facts): JsonSchema {
  const { schema, text } = PERIODS[config.period];
  const { choice } = config;
  return {
    type: "object",
    required: [config.place],
    properties: {
      [config.place]: config.place === "country"
        ? { type: "string", description: "Country code or English name, such as SE or Sweden. EU and EFTA countries and official candidates; EU for the EU average." }
        : { type: "string", description: "NUTS 1 or NUTS 2 region code, such as SE11 for Stockholm or ITC4 for Lombardy." },
      ...(choice ? { [choice.name]: { type: "string", enum: choice.options, default: choice.default, description: choiceText(choice, facts) } } : {}),
      [config.period]: { ...schema, description: `${text} Leave out for the latest figure.` },
    },
  };
}

/** Eurostat's name for the split, and for each code in it. */
const choiceText = (choice: NonNullable<Config["choice"]>, facts: Facts) => {
  const { dimension, options } = choice;
  const annual = choiceName(choice, facts).startsWith("annual ") ? " in a year" : "";
  return `${facts.dimensions[dimension]}${annual}. ${options.map((code) => `${code}: ${facts.labels[dimension][code]}`).join(". ")}.`;
};

const text = (description: string): JsonSchema => ({ type: "string", description });

function outputSchema(config: Config, facts: Facts): JsonSchema {
  return {
    type: "object",
    properties: {
      value: { type: "number", description: `${measureText(config, facts)}. In ${unitText(config, facts)}.` },
      unit: text("What value is measured in."),
      measure: text("What the figure measures, in Eurostat's words."),
      place: text("Eurostat's code for the place."),
      place_name: text("Eurostat's name for the place."),
      period: text("The period the figure is for."),
      ...(config.choice ? { [config.choice.name]: text(`Eurostat's code for the ${facts.dimensions[config.choice.dimension].toLowerCase()} the figure is for${choiceName(config.choice, facts).startsWith("annual ") ? ", counted over a year" : ""}.`) } : {}),
      definition: { type: "object", additionalProperties: { type: "string" }, description: "Eurostat's own name for each split behind the figure." },
      note: { type: ["string", "null"], description: "Eurostat's remark on this figure, such as provisional; null when there is none." },
      dataset: text("Eurostat's table code."),
      dataset_doi: text("The table's DOI."),
      updated: { type: ["string", "null"], description: "When Eurostat last changed the table." },
      source: text("Who publishes the figure."),
      source_url: text("The address the figure was read from."),
      licence_note: text("Terms of reuse and attribution."),
      metadata_limitations: text("Which rights statements were checked for this answer, and which were not."),
      as_of: text("When we read it."),
    },
  };
}

function ask(config: Config, input: CapabilityInput) {
  const place = readPlace(config, input);
  const asked = readPeriod(config, input);
  const codes = readCodes(config, input);
  const filters: Array<readonly [string, string]> = [
    ["lang", "EN"], ["freq", PERIODS[config.period].freq], ["geo", place], ...codes,
    // Without a date, the last four periods: the newest one is often still empty for some places.
    ...(asked ? [["sinceTimePeriod", asked], ["untilTimePeriod", asked]] as const : [["lastTimePeriod", "4"]] as const),
  ];
  return { table: config.dataset, filters, place, asked, codes };
}

async function run(config: Config, facts: Facts, input: CapabilityInput, ctx: { fetch: SourceFetch }): Promise<CapabilityResult> {
  const { table, filters, place, asked, codes } = ask(config, input);
  const answer = await ctx.fetch(table, filters);
  const cell = readCell(config, facts, answer, place, asked, new Map(codes));
  const as_of = new Date().toISOString();
  return {
    output: {
      value: cell.value, unit: unitText(config, facts), measure: measureText(config, facts, codes), place, place_name: cell.placeName, period: cell.period,
      ...(config.choice ? { [config.choice.name]: new Map(codes).get(config.choice.dimension) } : {}),
      definition: Object.fromEntries(codes.map(([d, code]) => [d, facts.labels[d][code]])),
      note: cell.note, dataset: config.dataset, dataset_doi: `10.2908/${config.dataset.toUpperCase()}`, updated: cell.updated,
      source: SOURCE, source_url: answer.url, licence_note: EUROSTAT_LICENCE_NOTE, metadata_limitations: rightsChecked(cell.sourceFound), as_of,
    },
    provenance: { source: SOURCE, fetched_at: as_of, upstream_vendor: SOURCE, acquisition_method: "direct_api", source_url: answer.url },
  };
}

/** Every combination of the values, so a choice covers a tool that fixes one of its options. */
const combinations = (head: string, parts: string[][]): string[] =>
  parts.reduce((all, values) => all.flatMap((start) => values.map((v) => `${start} | ${v}`)), [head]);

export const eurostatEngine: FamilyEngine<Config, Facts> = {
  id: "eurostat",
  version: 2,
  config: ConfigSchema,
  ask,
  facts: readFacts,
  wording,
  measures: (config, facts) => {
    const codes = chosenCodes(config).filter(([d]) => !UNITS.includes(d)).sort(([a], [b]) => a.localeCompare(b));
    // Eurostat often has the same figures in a second table, split by size or region: same subject, same narrowing, same tool.
    const subject = plainTitle(facts.title).toLowerCase().replace(/ by .*$/, "");
    const choices = config.choice ? [config.choice.options.map((code) => facts.labels[config.choice!.dimension][code].toLowerCase())] : [];
    return [
      ...combinations(config.dataset, codes.map(([d, values]) => values.map((v) => `${d}=${v}`))),
      ...combinations(subject, [...narrowedTo(config, facts).map((l) => [l.toLowerCase()]).sort(), ...choices]),
    ];
  },
  inputSchema,
  outputSchema,
  guaranteed: (config) => ["value", "unit", "measure", "place", "place_name", "period", ...(config.choice ? [config.choice.name] : []),
    "definition", "dataset", "dataset_doi", "source", "source_url", "licence_note", "metadata_limitations", "as_of"],
  run,
};
