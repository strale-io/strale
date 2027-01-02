import { inputRefusal, type CapabilityRefusalError } from "../capability-refusal.js";

/**
 * Endings whose registry Strale does not ask, by any route (DEC-20270102-H,
 * 2027-01-02): Nominet, Norid, Afnic, Nic.br and GoDaddy Registry, whose terms
 * forbid commercial use or copying. Petter chose "Stop them and ask". An
 * ending returns when its registry says yes in writing: take it out here, and
 * put its server back in capabilities/lib/whois-servers.ts.
 *
 * In a file of its own, without a registry's host name, because the callers
 * check in lib/vendor-terms.test.ts counts a host an executor's files name.
 */
export const STOPPED_ENDINGS: readonly string[] = ["uk", "no", "fr", "br", "biz"];

/** The unbilled refusal for an ending we have stopped, or one its registry also answers for. */
export function endingNotCovered(ending: string): CapabilityRefusalError {
  return inputRefusal(
    `'domain' must be under an ending Strale covers; .${ending} is not covered, because its registry's terms do not allow paid lookups, so this domain cannot be looked up.`,
    "domain",
    "Not covered: .uk, .no, .fr, .br and .biz, names such as .co.uk and .com.br included. Use the registry's own lookup page for this domain.",
  );
}
