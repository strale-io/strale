/**
 * The one way the API reaches its own speech service (apps/speech).
 *
 * The service has no public address, so safeFetch, which refuses private
 * addresses, cannot be used. The address comes from SPEECH_SERVICE_URL only; a
 * caller has no say in it. Unset means the service does not run, and the tool
 * says so without charging.
 */
import { ReadableStream as WebStream } from "node:stream/web";
import { UpstreamUnavailableError } from "./upstream-result.js";

export const SPEECH_SERVICE = "Strale's speech service";

/** How a connection closed while a file was being sent looks from here. */
const BROKEN_OFF = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);

const PIECE_BYTES = 64 * 1024;

/** No room for the file now. Ours to solve, so it never counts against the tool (ownBudget). */
export function speechServiceBusy(cause?: unknown): UpstreamUnavailableError {
  return new UpstreamUnavailableError(SPEECH_SERVICE, "it is busy with other files. Try again in a few minutes. Nothing was charged.", { code: "busy", retryable: false, ownBudget: true, cause });
}

export async function callSpeechService(path: string, timeoutMs: number, init: RequestInit = {}): Promise<Response> {
  const base = process.env.SPEECH_SERVICE_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.SPEECH_SERVICE_SECRET?.trim();
  if (!base || !secret) {
    throw new UpstreamUnavailableError(SPEECH_SERVICE, "it is not running. Nothing was charged.", { code: "not_configured", retryable: false });
  }
  // Whether the whole file had been handed over when the connection broke. In small pieces, because
  // a piece counts as handed over when the next one is asked for.
  let sent = false;
  const pieces = async function* (file: ReadableStream<Uint8Array>) {
    for await (const chunk of file) {
      for (let i = 0; i < chunk.length; i += PIECE_BYTES) yield chunk.subarray(i, i + PIECE_BYTES);
    }
    sent = true;
  };
  const body = init.body ? (WebStream.from(pieces(new Response(init.body).body!)) as unknown as BodyInit) : undefined;
  try {
    return await fetch(`${base}${path}`, { ...init, ...(body && { body, duplex: "half" }), headers: { Authorization: `Bearer ${secret}` }, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timedOut = (err as Error)?.name === "TimeoutError";
    // It hangs up on a file it has no room for, while the file is still on its way. Nothing failed, so this
    // does not count against the tool. A service that is down fails the /ready call before it, and one that
    // breaks down over a file it has in full breaks off later: both count.
    if (!timedOut && body && !sent && BROKEN_OFF.has(String(((err as Error)?.cause as { code?: unknown } | undefined)?.code))) throw speechServiceBusy(err);
    throw new UpstreamUnavailableError(SPEECH_SERVICE, `${timedOut ? "it did not answer in time" : sent ? "it stopped before the file was read" : "it could not be reached"}. Nothing was charged.`, { retryable: false, cause: err });
  }
}
