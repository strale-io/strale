/**
 * Keeps a client of the hosted MCP endpoints from paying twice for one call
 * when it stops waiting and asks again. strale-mcp/lost-answers holds the
 * rules. This adds what the hosted endpoints need because they answer every
 * POST on its own and serve every account from one process:
 *
 * - An answer is found only with the credential and at the endpoint of the
 *   call it belongs to.
 * - A client can say that it stopped waiting in a second POST
 *   (notifications/cancelled). That is matched to the running call here. A
 *   closed connection reaches the call by itself: mcp.ts closes the transport.
 * - An answer that holds other people's posts is not kept here either
 *   (not-kept-outputs.ts). A repeat gets the record of the call, uncharged.
 *
 * It is kept in memory, so a deploy or restart clears it. With more than one
 * replica, a repeat could reach a replica that does not know the call.
 */
import { createHash } from "node:crypto";
import { createLostAnswers, type LostAnswers } from "strale-mcp/lost-answers";
import { logError } from "./log.js";
import { authenticateBearer } from "./middleware.js";
import { outputForPersistence } from "./not-kept-outputs.js";

const answers = createLostAnswers();
/** Running calls by credential, endpoint and request id. Clients number their requests alike, so an id can have several. */
const running = new Map<string, Set<AbortController>>();

interface RpcMessage {
  method?: unknown;
  params?: { requestId?: unknown } | null;
}

const messagesOf = (body: unknown): RpcMessage[] =>
  (Array.isArray(body) ? body : [body]).filter((m): m is RpcMessage => typeof m === "object" && m !== null);

// Hashed, so that neither the credential nor the inputs stay in memory as text.
const idOf = (credential: string, endpoint: string, what: unknown) =>
  createHash("sha256").update(JSON.stringify([credential, endpoint, what])).digest("base64");

const requestIdOf = (credential: string, endpoint: string, request: string | number) => idOf(credential, endpoint, { request });

type Result = Awaited<ReturnType<LostAnswers>>;

/**
 * The form of an answer that may stay in memory, like `transactions.output`.
 * `call` is callId()'s. A tool and a bundle answer with `output`, a batch with
 * `results`. A text that is not JSON is our own message, not an answer.
 */
function toKeep(call: string, result: Result): Result {
  const slug = (JSON.parse(call) as [string, string])[1];
  return {
    ...result,
    content: result.content.map((part) => {
      let answer: { output?: unknown; results?: unknown } | null;
      try {
        answer = JSON.parse(part.text);
      } catch {
        return part;
      }
      if (typeof answer !== "object" || answer === null) return part;
      const kept = { ...answer };
      if (answer.output !== undefined) kept.output = outputForPersistence(slug, answer.output);
      if (Array.isArray(answer.results)) {
        kept.results = answer.results.map((item) => (item?.output === undefined ? item : { ...item, output: outputForPersistence(slug, item.output) }));
      }
      return { ...part, text: JSON.stringify(kept, null, 2) };
    }),
  };
}

/** `credential` is the call's own, not checked yet: the API checks it when the call runs. */
export function hostedLostAnswers(credential: string, endpoint: string): LostAnswers {
  return async (call, signal, run, request) => {
    const gaveUp = new AbortController();
    const requestId = request === undefined ? undefined : requestIdOf(credential, endpoint, request);
    if (requestId) running.set(requestId, (running.get(requestId) ?? new Set()).add(gaveUp));
    let ran = false;
    try {
      const stopped = signal ? AbortSignal.any([signal, gaveUp.signal]) : gaveUp.signal;
      const result = await answers(idOf(credential, endpoint, { call }), stopped, () => {
        ran = true;
        return run();
      }, undefined, (answer) => toKeep(call, answer));
      // A revoked credential collects nothing: the API refuses it.
      return ran || (await stillAccepted(credential)) ? result : run();
    } finally {
      const calls = requestId && running.get(requestId);
      if (requestId && calls) {
        calls.delete(gaveUp);
        if (calls.size === 0) running.delete(requestId);
      }
    }
  };
}

/** When this cannot be checked, the caller still gets the answer that was paid for. */
const stillAccepted = (credential: string) =>
  authenticateBearer(credential).then(Boolean, (err: unknown) => {
    logError("mcp-lost-answer-credential-check-failed", err);
    return true;
  });

/**
 * Marks the calls that this POST says its client stopped waiting for. They run
 * on and still answer: when two clients of one account use the same request
 * id, the other one is still waiting.
 */
export function noteCancelledCalls(credential: string, endpoint: string, body: unknown): void {
  for (const message of messagesOf(body)) {
    if (message.method !== "notifications/cancelled") continue;
    const request = message.params?.requestId;
    if (typeof request !== "string" && typeof request !== "number") continue;
    for (const call of running.get(requestIdOf(credential, endpoint, request)) ?? []) call.abort();
  }
}
