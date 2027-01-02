import { inputRefusal, type CapabilityRefusalError } from "../capability-refusal.js";

/**
 * Endings whose registry Strale does not ask, by any route: Nominet, Norid,
 * Afnic, Nic.br and GoDaddy Registry, whose terms forbid commercial use or
 * copying. An ending returns when its registry says yes in writing: take it out
 * here, and put its server back in capabilities/lib/whois-servers.ts.
 *
 * uk, no, fr, br, biz: Petter, "Stop them and ask" (DEC-20270102-H, 2027-01-02).
 * us: not in that decision. Its registry's own policy, found the same day, bars
 * "the copying, compilation, repackaging, or dissemination" of .us WHOIS data,
 * and DEC-20261023-A allows no resale against a source's terms. The record in
 * lib/vendor-terms.data.json has the page.
 *
 * In a file of its own, without a registry's host name, because the callers
 * check in lib/vendor-terms.test.ts counts a host an executor's files name.
 *
 * These are the endings customers' texts name (the tools' and bundles'
 * descriptions): a change here changes those texts too.
 */
export const STOPPED_ENDINGS: readonly string[] = ["uk", "us", "no", "fr", "br", "biz"];

/**
 * The other endings Afnic runs. Each has a lookup host of its own, so the
 * same-host check in lib/rdap/domain.ts does not see them. Source, read
 * 2027-01-02: IANA's root database page of each ending
 * (https://www.iana.org/domains/root/db/<ending>.html) lists Afnic as the
 * manager (re, pm, tf, wf, yt) or as the technical contact (the rest).
 *
 * Open question, not covered here: the same pages list GoDaddy Registry as the
 * technical contact of some 170 more endings (.club, .tv, .vip, .nyc, brands),
 * which domain-age-check can still look up. Whether its .biz terms hold for
 * them has not been checked.
 */
const AFNIC_RUN_ENDINGS: readonly string[] = [
  "re", "pm", "tf", "wf", "yt",
  "paris", "bzh", "alsace", "corsica", "ovh", "museum",
  "leclerc", "sncf", "total", "bostik", "mma",
];

export function isStoppedEnding(ending: string): boolean {
  return STOPPED_ENDINGS.includes(ending) || AFNIC_RUN_ENDINGS.includes(ending);
}

/** The sentence a bundle's answer carries in place of the check (lib/solution-executor.ts). */
export function whoisNotOffered(ending: string): string {
  return `WHOIS is not offered for .${ending} domains`;
}

/** The unbilled refusal for an ending we have stopped, or one its registry also answers for. */
export function endingNotCovered(ending: string): CapabilityRefusalError {
  return inputRefusal(
    `'domain' must be under an ending Strale covers; .${ending} is not covered, because its registry's terms do not allow paid lookups, so this domain cannot be looked up.`,
    "domain",
    "Not covered: .uk, .us, .no, .fr, .br and .biz, names such as .co.uk and .com.br included, and the other endings their registries run. Use the registry's own lookup page for this domain.",
    whoisNotOffered(ending),
  );
}
