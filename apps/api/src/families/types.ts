/**
 * Tool families: one reviewed engine in code, many tools as settings files.
 *
 * An engine knows how to ask one kind of source and how to read its answer. A
 * tool is a settings file under `<family>/tools/` that says which figure to
 * ask for. A settings file holds no code, no web address the engine would call
 * and no pattern; its `seen_at` addresses are only for people. Nor does it say
 * what the figure is: that comes from the names the source gave when the
 * tool's known answers were recorded.
 */
import type { z } from "zod";
import type { CapabilityInput, CapabilityResult } from "../capabilities/index.js";

export type JsonSchema = Record<string, unknown>;

/** One GET to the tool's own source. The engine names the table and the filters, never an address. */
export type SourceFetch = (table: string, filters: ReadonlyArray<readonly [string, string]>) => Promise<SourceAnswer>;

/** What the source answered. A source that is down never gets this far: the fetch throws UpstreamUnavailableError. */
export interface SourceAnswer {
  status: number;
  body: unknown;
  /** The full address that was requested. */
  url: string;
}

/** What the source itself says about the figure, and the customer text made from that alone. */
export interface Wording {
  /** The source's own title of the table. */
  title: string;
  /** The source's own name for everything the tool chose, such as "Taxes: Excluding VAT". */
  labels: string[];
  unit: string;
  /** How often there is a figure: year, half-year or month. */
  period: string;
  description: string;
  /** For the second reader only: what the lines above do not show, such as the option a caller gets without choosing. */
  notes: string[];
  /** The address of the source's explanatory page for this table, when its answers name one. */
  page?: string;
  /** Whole sentences from that page that our wording rests on, for the reader and for the gate to look up. */
  quotes: string[];
  /** Words we use that are not in the names, such as "hour worked". One of the quotes must hold them. */
  quoted?: string;
}

/** C: the tool's settings for this engine. F: what the source calls everything those settings chose. */
export interface FamilyEngine<C, F> {
  id: string;
  /** Raise it when the same settings would give a different answer. Settings name the version they were proven on. */
  version: number;
  /** Must refuse keys it does not know, and must hold codes and choices only, never wording. */
  config: z.ZodType<C, z.ZodTypeDef, unknown>;
  /** The one request that answers a question. Throws BadInputError. */
  ask(config: C, input: CapabilityInput): { table: string; filters: ReadonlyArray<readonly [string, string]> };
  /** Read from the source's recorded answers. Throws when they do not name every code the settings use. */
  facts(config: C, answers: ReadonlyArray<Pick<SourceAnswer, "status" | "body">>): F;
  wording(config: C, facts: F): Wording;
  /** What the tool measures, without the place, the date and the unit, by code and by meaning. Two tools that share one are the same tool. */
  measures(config: C, facts: F): string[];
  inputSchema(config: C, facts: F): JsonSchema;
  outputSchema(config: C, facts: F): JsonSchema;
  /** Output fields that every successful answer carries. */
  guaranteed(config: C): string[];
  /** Throws NoFigureError, BadInputError or UpstreamUnavailableError. None of them is charged. */
  run(config: C, facts: F, input: CapabilityInput, ctx: { fetch: SourceFetch }): Promise<CapabilityResult>;
}

/** The source answered, and has no figure for this question. Never an empty or zero answer. */
export class NoFigureError extends Error {
  constructor(detail: string) {
    super(`Not found: ${detail}`);
    this.name = "NoFigureError";
  }
}

/** The question cannot be asked as it stands. */
export class BadInputError extends Error {
  constructor(detail: string) {
    super(`Invalid input: ${detail}`);
    this.name = "BadInputError";
  }
}
