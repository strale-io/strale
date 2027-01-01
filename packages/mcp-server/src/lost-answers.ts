/**
 * A client that stops waiting for a paid call never sees its answer or its
 * idempotency_key. When it asks again, the same call would run and be charged
 * a second time. This hands it the answer of the first call instead.
 *
 * One store serves one account (server.ts). The hosted endpoints share a store
 * between accounts and put the account in each id
 * (apps/api/src/lib/hosted-lost-answers.ts).
 */
import type { ToolResult } from "./tools.js";

export type LostAnswers = (
  id: string,
  signal: AbortSignal | undefined,
  run: () => Promise<ToolResult>,
  requestId?: string | number,
  /** What may stay in memory of an answer that nobody received. The whole answer, unless this says otherwise. */
  toKeep?: (result: ToolResult) => ToolResult,
) => Promise<ToolResult>;

const KEEP_MS = 10 * 60_000;
/** Unseen answers kept at most. A running call is never dropped. */
const MAX_KEPT = 500;
/** Their total length at most, in characters: a screenshot can be megabytes. */
const MAX_KEPT_LENGTH = 32_000_000;
const NOTHING_CHARGED_AGAIN =
  "This is the answer to an identical call that was still running or whose answer was not received. Nothing was charged again. For a fresh result, make the same call once more: that is a new, charged call.";

/** Two calls for the same work, whatever the order of their inputs. */
export function callId(tool: string, slug: string, inputs: unknown): string {
  return JSON.stringify([tool, slug, inputs], (_name, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]]))
      : value,
  );
}

const givesKey = (result: ToolResult) => {
  try {
    return JSON.parse(result.content[0].text).idempotency_key != null;
  } catch {
    return false;
  }
};
// An error for a call that can have been charged always gives its key (postCharged).
const chargedNothing = (result: ToolResult) => result.isError === true && !givesKey(result);

/** `signal` is the request's own: it is aborted when the client stops waiting. */
export function createLostAnswers(): LostAnswers {
  /** Running calls, and those whose answer nobody received. */
  const calls = new Map<string, { answer: Promise<ToolResult> }>();
  const kept = new Map<string, { length: number; timer: ReturnType<typeof setTimeout> }>();
  let keptLength = 0;
  const forget = (id: string, call: { answer: Promise<ToolResult> } | undefined) => {
    if (calls.get(id) !== call) return;
    calls.delete(id);
    const entry = kept.get(id);
    if (!entry) return;
    kept.delete(id);
    keptLength -= entry.length;
    clearTimeout(entry.timer); // the timer holds the answer in memory
  };
  const keep = (id: string, call: { answer: Promise<ToolResult> }, result: ToolResult) => {
    call.answer = Promise.resolve(result);
    const length = result.content.reduce((sum, part) => sum + part.text.length, 0);
    const timer = setTimeout(forget, KEEP_MS, id, call);
    timer.unref();
    kept.set(id, { length, timer });
    keptLength += length;
    for (const oldest of kept.keys()) {
      if (kept.size <= MAX_KEPT && keptLength <= MAX_KEPT_LENGTH) break;
      forget(oldest, calls.get(oldest));
    }
  };

  return async (id, signal, run, _requestId, toKeep = (result) => result) => {
    for (let earlier = calls.get(id); earlier; earlier = calls.get(id)) {
      const result = await earlier.answer.catch(() => null);
      if (result && !chargedNothing(result)) {
        if (!signal?.aborted) forget(id, earlier);
        // A result with a key says itself what to do next.
        return givesKey(result)
          ? result
          : { ...result, content: [...result.content, { type: "text", text: NOTHING_CHARGED_AGAIN }] };
      }
      forget(id, earlier);
    }

    // The client left while it waited for the earlier call: start nothing it would pay for.
    if (signal?.aborted) {
      return { content: [{ type: "text", text: "The call was cancelled before it started. Nothing was charged." }], isError: true };
    }

    const call = { answer: run() };
    calls.set(id, call);
    let unseen: ToolResult | undefined;
    try {
      const result = await call.answer;
      if (signal?.aborted && !chargedNothing(result)) unseen = toKeep(result);
      return result;
    } finally {
      if (unseen) keep(id, call, unseen);
      else forget(id, call);
    }
  };
}
