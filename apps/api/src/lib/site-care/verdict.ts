/**
 * What one answer from the checking tools says about a website. Pure: no
 * network, no database.
 *
 * The one thing this must not do is say "down" about a site that works, so
 * everything that is not the site's own answer stays `unknown`, and a failed
 * connection is marked `needsProof`: it counts only when our own network is
 * known to work (checks.ts).
 */
import { isCapabilityRefusal } from "../capability-refusal.js";
import { UpstreamUnavailableError } from "../upstream-result.js";

export type Verdict =
  | { kind: "up"; code: number; ms: number }
  | { kind: "down"; code: number | null; ms: number; reason: string; needsProof: boolean }
  /** `problem` is set when the customer can do something about it, and shown to them. */
  | { kind: "unknown"; problem: string | null };

/** The answers that mean visitors do not get the page. 401, 403 and 429 may be about us, not them. */
const pageMissing = (code: number) => code === 404 || code === 410;

/** uptime-check's output. It says "up" for any HTTP answer; here the answer has to be a page. */
export function readUptime(output: Record<string, unknown>): Verdict {
  const code = typeof output.status_code === "number" ? output.status_code : null;
  const ms = typeof output.latency_ms === "number" ? output.latency_ms : 0;
  if (output.status === "up" && code !== null) {
    if (code >= 500 || pageMissing(code)) {
      return { kind: "down", code, ms, reason: `It answered with an error (HTTP ${code}).`, needsProof: false };
    }
    return { kind: "up", code, ms };
  }
  return { kind: "down", code: null, ms, reason: connectionReason(String(output.error ?? "")), needsProof: true };
}

/** What uptime-check threw instead of an answer. */
export function readUptimeError(err: unknown): Verdict {
  if (isCapabilityRefusal(err)) return { kind: "unknown", problem: (err as Error).message };
  if (err instanceof UpstreamUnavailableError && err.targetFault) {
    // Trying again changes nothing, such as a site with only an IPv6 address.
    if (!err.retryable) return { kind: "unknown", problem: err.message };
    // A name that cannot be looked up is the site's fault when other names can be.
    return { kind: "down", code: null, ms: 0, reason: "Its address could not be looked up (DNS).", needsProof: true };
  }
  return { kind: "unknown", problem: null };
}

/** In plain words; never the raw text, which can carry an address the customer did not mean to share. */
function connectionReason(error: string): string {
  if (error === "timeout" || /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/.test(error)) return "It did not answer in time.";
  if (/ENOTFOUND|ENODATA/.test(error)) return "Its address could not be found (DNS).";
  if (/CERT|SIGNED|ISSUER|LEAF_SIGNATURE|HOSTNAME_MISMATCH/.test(error)) return "Browsers do not accept its certificate.";
  if (/ECONNREFUSED/.test(error)) return "It refused the connection.";
  if (/redirecting/.test(error)) return "It redirects in a circle.";
  return "It could not be reached.";
}

/** Days left at which the owner is told, once each per certificate. */
export const CERTIFICATE_STAGES = [14, 7, 1, 0] as const;
const DAY_MS = 86_400_000;

/**
 * The stage a certificate has reached, or null while there is nothing to say.
 * A certificate that only ever lasts a few days is renewed late by design, so
 * the last third of its life is the earliest it can be worth a mail.
 */
export function certificateStage(validFrom: Date, validTo: Date, now: Date): number | null {
  const left = (validTo.getTime() - now.getTime()) / DAY_MS;
  if (left > (validTo.getTime() - validFrom.getTime()) / DAY_MS / 3) return null;
  const reached = CERTIFICATE_STAGES.filter((stage) => left <= stage);
  return reached.length ? Math.min(...reached) : null;
}
