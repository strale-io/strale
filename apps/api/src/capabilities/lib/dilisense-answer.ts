import { z } from "zod";

/**
 * The parts of Dilisense's answers the screening capabilities read. Fields the
 * code only passes through are checked for their outer type (a list is a list)
 * but not for what is inside it, so a harmless new value never fails a call.
 * What the code depends on (a record list, each record's name, source_type and
 * source_id) must be present.
 */
const looseList = z.array(z.unknown()).nullish();

export const dilisenseRecordSchema = z.object({
  id: z.string().nullish(),
  name: z.string(),
  source_id: z.string(),
  source_type: z.string(),
  pep_type: z.string().nullish(),
  sanction_details: looseList,
  positions: looseList,
  citizenship: looseList,
  last_updated: z.string().nullish(),
}).passthrough();

export const dilisenseScreeningSchema = z.object({
  found_records: z.array(dilisenseRecordSchema),
}).passthrough();

const exposureSchema = z.object({
  hits: z.number(),
  articles: z.array(z.object({
    timestamp: z.string().nullish(),
    language: z.string().nullish(),
    headline: z.string().nullish(),
    source_link: z.string().nullish(),
  }).passthrough()).nullish(),
}).passthrough();

export const dilisenseMediaSchema = z.object({
  total_hits: z.number(),
  news_exposures: z.record(exposureSchema),
}).passthrough();
