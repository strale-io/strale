/**
 * A client that stops waiting for a paid call never sees its answer or its
 * idempotency_key. When it asks again, the same call would run and be charged
 * a second time. This hands it the answer of the first call instead.
 *
 * It works inside one process that serves one account (server.ts). The hosted
 * servers handle each request on its own, so they do not use it.
 */
import type { ToolResult } from "./tools.js";

export type LostAnswers = (
  id: string,
  signal: AbortSignal | undefined,
  run: () => Promise<ToolResult>,
) => Promise<ToolResult>;

const KEEP_MS = 10 * 60_000;
/** Unseen answers kept at most. A running call is never dropped. */
const MAX_KEPT = 500;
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
  const calls = new Map<string, Promise<ToolResult>>();
  const kept = new Set<string>();
  const forget = (id: string, call: Promise<ToolResult> | undefined) => {
    if (calls.get(id) !== call) return;
    calls.delete(id);
    kept.delete(id);
  };

  return async (id, signal, run) => {
    for (let earlier = calls.get(id); earlier; earlier = calls.get(id)) {
      const result = await earlier.catch(() => null);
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

    const call = run();
    calls.set(id, call);
    let keep = false;
    try {
      const result = await call;
      keep = signal?.aborted === true && !chargedNothing(result);
      return result;
    } finally {
      if (keep) {
        kept.add(id);
        const [oldest] = kept;
        if (kept.size > MAX_KEPT) forget(oldest, calls.get(oldest));
        setTimeout(forget, KEEP_MS, id, call).unref();
      } else {
        forget(id, call);
      }
    }
  };
}
