/** The two kinds of settings file: a source, and a tool. Both refuse keys they do not know. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { prohibitedHostsIn } from "../lib/vendor-terms.js";

/** Settings and recordings are read from the source tree, which the image carries, because the compiler copies no YAML. Works from src/ and dist/. */
export const FAMILIES_DIR = resolve(import.meta.dirname, "..", "..", "src", "families");

const httpsUrl = z.string().regex(/^https:\/\/[^\s]+$/, "must be an https address");
const scalar = z.union([z.string(), z.number(), z.boolean()]);

export const SourceSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(2),
  base_url: httpsUrl.refine((u) => u.endsWith("/"), "must end with a slash"),
  hosts: z.array(z.string().regex(/^[a-z0-9.-]+$/)).min(1),
  seen_at_prefixes: z.array(httpsUrl).min(1),
  terms_record: z.string().min(1),
  timeout_ms: z.number().int().min(1000).max(30_000),
  max_bytes: z.number().int().min(1000).max(5_000_000),
  rate_limit: z.object({ window_seconds: z.number().int().positive(), max: z.number().int().positive() }).strict(),
  breaker: z.object({ failures: z.number().int().positive(), pause_seconds: z.number().int().positive() }).strict(),
  /** Manifest fields that are the same for every tool of the source. */
  manifest: z.object({ external_cost_cents: z.number().min(0), limitations: z.array(z.record(z.unknown())).min(1) }).passthrough(),
}).strict().refine((s) => s.hosts.includes(new URL(s.base_url).hostname), "base_url must be on one of the hosts")
  .refine((s) => !prohibitedHostsIn(s.base_url).length, "base_url is a host whose terms forbid our use");
export type FamilySource = z.infer<typeof SourceSchema>;

const Question = z.record(scalar).refine((q) => Object.keys(q).length > 0, "must ask something");

/** Catches a slipped digit, such as 300 for 3. Not a pricing rule: a tool worth more raises it in a reviewed change. */
const PRICE_TYPO_CENTS = 100;

/**
 * What a tool measures, in which unit, for whom and how often is not in here:
 * the engine takes it from the source's own recorded names. `name`, `question`,
 * `search_tags` and `limitations` are the only free text, and free-text.ts
 * holds them to those names. A limitation may say more when it quotes the
 * table's saved explanatory page in `source_says`, in whole sentences.
 */
export const ToolSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  /** The engine and the version these settings were proven on, such as eurostat@2. */
  engine: z.string().regex(/^[a-z0-9-]+@[0-9]+$/),
  name: z.string().min(1).max(60),
  question: z.string().min(10).max(160).endsWith("?"),
  price_cents: z.number().int().min(2).max(PRICE_TYPO_CENTS, `is over ${PRICE_TYPO_CENTS}: is a digit wrong?`),
  search_tags: z.array(z.string().min(3)).min(3),
  config: z.record(z.unknown()),
  known_answers: z.array(z.object({
    input: Question,
    /** All of it read from the publisher, the remark on the figure included: null when there is none. */
    expect: z.object({ value: z.number(), unit: z.string().min(1), period: z.string().min(4), place_name: z.string().min(1), note: z.string().min(1).nullable() }).strict(),
    seen_at: httpsUrl,
  }).strict()).min(3, "needs at least three known answers"),
  not_found: z.object({ input: Question }).strict(),
  limitations: z.array(z.object({ title: z.string(), text: z.string(), category: z.string(), severity: z.string(), source_says: z.array(z.string().min(20)).min(1).optional() }).strict()).optional(),
}).strict().refine(({ known_answers: _, ...rest }) => !JSON.stringify(rest).includes("://"), "only seen_at may hold a web address");
export type ToolSettings = z.infer<typeof ToolSchema>;

/** Identifies exact texts: the settings and recording a manifest was written from, or what a second reader read. */
export function fingerprint(...texts: string[]): string {
  return createHash("sha256").update(JSON.stringify(texts.map((t) => t.replace(/\r\n/g, "\n")))).digest("hex").slice(0, 16);
}

/** What is wrong, in one line per problem. */
export function problems(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("; ");
}
