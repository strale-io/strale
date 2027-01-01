/**
 * Bounded DNS queries for dns-lookup.
 *
 * The module-level `node:dns/promises` functions use c-ares defaults: one
 * unanswered record type holds the call for about 21 seconds with one name
 * server configured (measured 2026-12-23: four sends, the wait doubling), and
 * longer with two. On POST /v1/do, where the budget is 30 seconds, the rail's
 * one retry then had no time left to run (failure digest 2026-12-15 to 12-21:
 * 38 of 74 dns-lookup failures were timeouts).
 *
 * This bounds a round of queries at 6.5 seconds, then asks again, once and on
 * fresh sockets, only for the types that got no answer. The resolver is still
 * the system's own: no other DNS provider sees the domain.
 *
 * A type still unanswered after that is never reported as "no such record".
 * The call fails, unbilled, and says whose failure it was:
 *
 *   - our resolver answered a control query that it cannot have in its cache:
 *     the domain's own nameservers are not answering. The caller's target
 *     (`targetFault`), so it neither opens the breaker for everyone nor counts
 *     against the tool;
 *   - it did not: our resolver, or its way out, may be down. Counted, as before.
 *     An answer for another record type of the domain settles nothing, because
 *     it may have come from the cache.
 */
import { Resolver } from "node:dns/promises";
import { remainingCallMs } from "../../lib/call-cost.js";
import { dnsFailure, isDnsNegative, isNameserverFailure } from "../../lib/upstream-result.js";

const QUERY = { timeout: 2000, tries: 2 };
export const DNS_ROUND_MS = 6_500;
/** Kept for the control query of `dnsFailure`, which decides whose failure it was. */
const CONTROL_MS = 2_500;

export type DnsQuery = { label: string; run: (resolver: Resolver) => Promise<unknown[]> };

type Leg = { answered: true; records: unknown[]; nameExists: boolean | null } | { answered: false; error: unknown };

const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? "");

async function ask(query: DnsQuery, resolver: Resolver): Promise<Leg> {
  try {
    return { answered: true, records: await query.run(resolver), nameExists: true };
  } catch (error) {
    // degraded-ok: an unanswered query is returned as `answered: false`, and queryName throws it.
    const code = codeOf(error);
    // ENOTFOUND is NXDOMAIN; ENODATA means the name exists without this type.
    if (isDnsNegative(error)) {
      return { answered: true, records: [], nameExists: code === "ENODATA" ? true : code === "ENOTFOUND" ? false : null };
    }
    // Our own bound ran out: a timeout, whatever c-ares calls the cancelled query.
    if (code === "ECANCELLED") {
      return { answered: false, error: Object.assign(new Error("DNS query timed out", { cause: error }), { code: "ETIMEOUT" }) };
    }
    return { answered: false, error };
  }
}

/** Ask every query on one new resolver; whatever is still open after `ms` is cancelled. */
async function round(queries: DnsQuery[], ms: number): Promise<Leg[]> {
  const resolver = new Resolver(QUERY);
  const timer = setTimeout(() => resolver.cancel(), ms);
  try {
    return await Promise.all(queries.map((q) => ask(q, resolver)));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run every query of one name. Returns the records per query, in order, and
 * whether the name exists; throws when any type stayed unanswered, unless the
 * resolver said the name itself does not exist (NXDOMAIN covers every type).
 */
export async function queryName(queries: DnsQuery[]): Promise<{ exists: boolean; records: unknown[][] }> {
  const legs = await round(queries, DNS_ROUND_MS);
  const says = (exists: boolean) => legs.some((l) => l.answered && l.nameExists === exists);
  const absent = () => says(false) && !says(true);

  // A failure with no resolver code is our own code breaking: not asked again.
  const open = legs.flatMap((leg, i) => (!leg.answered && codeOf(leg.error) !== "" ? [i] : []));
  if (open.length > 0 && !absent() && hasTimeForAnotherRound()) {
    const again = await round(open.map((i) => queries[i]!), DNS_ROUND_MS);
    open.forEach((i, n) => { legs[i] = again[n]!; });
  }

  if (absent()) return { exists: false, records: queries.map(() => []) };

  const failed = legs.flatMap((leg, i) => (leg.answered ? [] : [{ label: queries[i]!.label, error: leg.error }]));
  if (failed.length > 0) throw await unanswered(failed);
  return { exists: true, records: legs.map((l) => (l as { records: unknown[] }).records) };
}

function hasTimeForAnotherRound(): boolean {
  const needed = DNS_ROUND_MS + CONTROL_MS;
  try {
    return remainingCallMs(needed) >= needed - 1;
  } catch {
    // degraded-ok: no time left is the answer; the first round's failure is thrown.
    return false;
  }
}

async function unanswered(failed: Array<{ label: string; error: unknown }>): Promise<Error> {
  // A failure that is not the nameservers' decides: it may be ours.
  const { label, error } = failed.find((f) => codeOf(f.error) === "") ?? failed.find((f) => !isNameserverFailure(f.error)) ?? failed[0]!;
  return dnsFailure(error, label);
}
