/** Reads JSON answers of a company register, with one time budget for all reads of a call. */
import { remainingCallMs } from "./call-cost.js";
import { readJsonWithLimit } from "./resource-limits.js";
import { fetchUnavailable, UpstreamUnavailableError } from "./upstream-result.js";

const READ_MS = 10_000;
/** Kept free before the caller's own deadline, so that the register's failure is the answer and not a cut call. */
const SPARE_MS = 1_000;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The register answered, but not in the shape it documents: its failure, never an empty answer. */
export const unreadable = (upstream: string, detail: string): UpstreamUnavailableError =>
  new UpstreamUnavailableError(upstream, detail, { code: "unparseable", retryable: false });

export type RegisterRead = (url: string, init?: RequestInit) => Promise<{ status: number; ok: boolean; body: unknown }>;

/** `body` is null for a failed read whose answer is no JSON. A good one without JSON is the register's failure. */
export function openRegisterReads(upstream: string, totalMs = 20_000): RegisterRead {
  let end: number;
  try {
    end = Date.now() + remainingCallMs(totalMs + SPARE_MS) - SPARE_MS;
  } catch {
    end = 0; // The call's own deadline has passed.
  }
  return async (url, init) => {
    const ms = Math.min(READ_MS, end - Date.now());
    if (ms <= 0) throw new UpstreamUnavailableError(upstream, "no time is left to read it; the register has been slow.", { code: "timeout" });
    try {
      // unguarded-fetch-ok: the registers' own fixed API hosts, never a caller URL
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
      const body = await readJsonWithLimit<unknown>(response).catch((err: unknown) => {
        if (response.ok) throw err;
        return null;
      });
      return { status: response.status, ok: response.ok, body };
    } catch (err) {
      throw fetchUnavailable(upstream, err);
    }
  };
}
