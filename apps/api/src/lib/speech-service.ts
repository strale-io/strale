/**
 * The one way the API reaches its own speech service (apps/speech).
 *
 * The service has no public address, so safeFetch, which refuses private
 * addresses, cannot be used. The address comes from SPEECH_SERVICE_URL only; a
 * caller has no say in it. Unset means the service does not run, and the tool
 * says so without charging.
 */
import { UpstreamUnavailableError } from "./upstream-result.js";

export const SPEECH_SERVICE = "Strale's speech service";

/** How a connection closed while a file was being sent looks from here. */
const BROKEN_OFF = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);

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
  try {
    return await fetch(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${secret}` }, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timedOut = (err as Error)?.name === "TimeoutError";
    // It hangs up on a file it has no room for. Nothing failed, so this does not count against the tool;
    // a service that is really down fails the /ready call before it, which does.
    if (!timedOut && init.body && BROKEN_OFF.has(String(((err as Error)?.cause as { code?: unknown } | undefined)?.code))) throw speechServiceBusy(err);
    throw new UpstreamUnavailableError(SPEECH_SERVICE, `${timedOut ? "it did not answer in time" : "it could not be reached"}. Nothing was charged.`, { retryable: false, cause: err });
  }
}
