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
 *
 * It is kept in memory, so a deploy or restart clears it. With more than one
 * replica, a repeat could reach a replica that does not know the call.
 */
import { createHash } from "node:crypto";
import { createLostAnswers, type LostAnswers } from "strale-mcp/lost-answers";

const answers = createLostAnswers();
/** Running calls by credential, endpoint and request id. Clients number their requests alike, so an id can have several. */
const running = new Map<string, Set<AbortController>>();

interface RpcMessage {
  method?: unknown;
  id?: unknown;
  params?: { requestId?: unknown } | null;
}

const messagesOf = (body: unknown): RpcMessage[] =>
  (Array.isArray(body) ? body : [body]).filter((m): m is RpcMessage => typeof m === "object" && m !== null);

// Hashed, so that neither the credential nor the inputs stay in memory as text.
const idOf = (credential: string, endpoint: string, what: unknown) =>
  createHash("sha256").update(JSON.stringify([credential, endpoint, what])).digest("base64");

/** For the calls in one POST. `body` is the POST's parsed JSON. */
export function hostedLostAnswers(credential: string, endpoint: string, body: unknown): LostAnswers {
  return async (call, signal, run) => {
    const gaveUp = new AbortController();
    const requests = messagesOf(body)
      .filter((m) => m.method === "tools/call")
      .map((m) => idOf(credential, endpoint, { request: m.id }));
    for (const request of requests) {
      const calls = running.get(request) ?? new Set();
      running.set(request, calls.add(gaveUp));
    }
    try {
      const stopped = signal ? AbortSignal.any([signal, gaveUp.signal]) : gaveUp.signal;
      return await answers(idOf(credential, endpoint, { call }), stopped, run);
    } finally {
      for (const request of requests) {
        const calls = running.get(request);
        calls?.delete(gaveUp);
        if (calls?.size === 0) running.delete(request);
      }
    }
  };
}

/**
 * Marks the calls that this POST says its client stopped waiting for. They run
 * on and still answer: when two clients of one account use the same request
 * id, the other one is still waiting.
 */
export function noteCancelledCalls(credential: string, endpoint: string, body: unknown): void {
  for (const message of messagesOf(body)) {
    if (message.method !== "notifications/cancelled") continue;
    for (const call of running.get(idOf(credential, endpoint, { request: message.params?.requestId })) ?? []) call.abort();
  }
}
