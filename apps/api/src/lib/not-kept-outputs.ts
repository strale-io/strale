/**
 * Tools whose answer is never written down (DEC-20270101-D).
 *
 * An answer is normally kept: `transactions.output` holds it for 90 days, a
 * repeated Idempotency-Key or x402 payment is answered from it, and a test run
 * or a served call leaves a copy in `test_results`. Posts written by people on
 * open networks may not be kept like that. Their text, the author's name and
 * the handle go to the caller and nowhere else, so a post that its author
 * deletes cannot come out of our records afterwards. The memory of the process
 * counts too: hosted-lost-answers.ts keeps the record of an answer that nobody
 * received, not the answer.
 *
 * The rule: the caller receives the REAL answer; everything that is written
 * down is `outputForPersistence(slug, output)`. For a tool listed here that is
 * a short record: the listed fields, how many items the answer had and a hash
 * of the answer as it was sent. Only fields named in `keep` are kept, so a new
 * field of a tool is left out until somebody has looked at it.
 *
 * What follows from it:
 * - A repeated Idempotency-Key or payment is not charged again and does not get
 *   the answer again. It gets this record, whose `note` says so. Reading live
 *   again for free was the alternative: it would let one payment buy any number
 *   of live reads, and the second answer would not be the one that was paid for.
 * - These tools never run as an async job: the caller collects such a job's
 *   answer from the record (lib/execution-routing.ts).
 * - The integrity hash and the signed receipt are of the record. The receipt
 *   still proves what was sent, through `answer_sha256`.
 *
 * Bundles: a step's answer is stored under the tool's slug, so it is replaced
 * there. What another step WRITES about the posts is not, so a listed tool must
 * not feed a step that quotes its input.
 *
 * Adding a tool here is a code change on purpose, as in never-persist-inputs.ts:
 * the list is a promise, and a promise should be reviewed, not configured.
 */

import { createHash } from "node:crypto";

export interface NotKeptOutput {
  /** The field that holds the posts. The record says how many there were. */
  items: string;
  /** Fields that are ours or are only counts, and that may be kept. */
  keep: readonly string[];
}

/** A Map, not a plain object: the slug can come from the caller (see never-persist-inputs.ts). */
export const NOT_KEPT_OUTPUTS: ReadonlyMap<string, NotKeptOutput> = new Map([
  ["hacker-news-search", { items: "results", keep: ["type", "sort", "total_results"] }],
  ["public-posts-search", { items: "posts", keep: ["network", "hashtag", "account", "left_out", "fetched_at"] }],
]);

export const ANSWER_NOT_KEPT_NOTE =
  "The answer was sent once, with the original call, and is not kept, because it holds posts written by other people. " +
  "If it did not reach you, it cannot be sent again. This is the record of that call. To read the posts, make a new call with a new Idempotency-Key or a new payment, at the normal price.";

export function answerIsNotKept(slug: string | null | undefined): boolean {
  return !!slug && NOT_KEPT_OUTPUTS.has(slug);
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function recordOf(rule: NotKeptOutput, output: unknown): Record<string, unknown> {
  const answer = isObject(output) ? output : {};
  const items = answer[rule.items];
  return {
    answer_not_kept: true,
    note: ANSWER_NOT_KEPT_NOTE,
    items_returned: Array.isArray(items) ? items.length : 0,
    answer_sha256: createHash("sha256").update(JSON.stringify(output)).digest("hex"),
    ...Object.fromEntries(rule.keep.filter((f) => answer[f] !== undefined).map((f) => [f, answer[f]])),
  };
}

/** A step that failed or was skipped holds our own message, not posts. */
const isStepMarker = (v: unknown): boolean =>
  isObject(v) && (typeof v.error === "string" || v.skipped === true || v.unavailable === true);

function stepsForPersistence(steps: Record<string, unknown>): Record<string, unknown> {
  let copy: Record<string, unknown> | null = null;
  for (const [slug, rule] of NOT_KEPT_OUTPUTS) {
    if (!Object.prototype.hasOwnProperty.call(steps, slug)) continue;
    const answer = steps[slug];
    if (answer == null || isStepMarker(answer)) continue;
    copy ??= { ...steps };
    copy[slug] = recordOf(rule, answer);
  }
  return copy ?? steps;
}

/**
 * The form of `output` that may be written down for `slug`: a tool's answer, a
 * bundle's map of steps, or a bundle's `{ steps, errors }`.
 *
 * Returns the SAME object when nothing in it is listed, so every other tool is
 * stored byte for byte as before. The caller's object is never changed.
 */
export function outputForPersistence<T>(slug: string | null | undefined, output: T): T {
  if (output === null || output === undefined) return output;
  const rule = slug ? NOT_KEPT_OUTPUTS.get(slug) : undefined;
  if (rule) return recordOf(rule, output) as T;
  if (!isObject(output)) return output;
  const top = stepsForPersistence(output);
  if (!isObject(top.steps)) return top as T;
  const steps = stepsForPersistence(top.steps);
  return (steps === top.steps ? top : { ...top, steps }) as T;
}
