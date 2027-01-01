/**
 * Tool families: one reviewed engine in code, many tools as settings files.
 *
 * An engine knows how to ask one kind of source and how to read its answer. A
 * tool is a settings file under `<family>/tools/` that says which figure to
 * ask for. A settings file holds no code, no web address the engine would call
 * and no pattern; its `seen_at` addresses are only for people.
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

export interface FamilyEngine<C> {
  id: string;
  /** Raise it when the same settings would give a different answer. Settings name the version they were proven on. */
  version: number;
  /** Must refuse keys it does not know. */
  config: z.ZodType<C, z.ZodTypeDef, unknown>;
  /** What the tool measures, without the place, the date and the unit. Two tools that share one are the same tool. */
  measures(config: C): string[];
  inputSchema(config: C): JsonSchema;
  outputSchema(config: C): JsonSchema;
  /** Output fields that every successful answer carries. */
  guaranteed(config: C): string[];
  /** Throws NoFigureError, BadInputError or UpstreamUnavailableError. None of them is charged. */
  run(config: C, input: CapabilityInput, ctx: { fetch: SourceFetch }): Promise<CapabilityResult>;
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
