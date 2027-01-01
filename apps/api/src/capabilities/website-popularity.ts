import { domainToASCII, domainToUnicode } from "node:url";
import { getDomain, getPublicSuffix } from "tldts";
import { registerCapability, type CapabilityInput } from "./index.js";
import { BANDS, bestStep, ownStep, popularityLists, type HeldList } from "./lib/popularity-lists.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { MAX_URL_CHARS, toBareHost, toRegistrableDomain, toTypedHost } from "../lib/target-input.js";

/**
 * website-popularity — roughly how popular a website is, for up to 50 at once.
 *
 * Two measures that mean different things and are never mixed into one score:
 * how much people open the site (Chrome UX Report, steps only) and how many
 * networks link to it (Majestic Million, a rank). Neither source has visitor
 * numbers, and none are guessed.
 *
 * Data rule DEC-20261023-A, preferred lane: openly licensed files
 * (lib/vendor-terms.data.json). Nothing is asked of the sites themselves.
 *
 * A site in neither list is an answer, "not in the top million", not an error.
 */

const MAX_DOMAINS = 50;
// F-0-006 Bucket D: an address sent here is only looked up by name in the two
// lists in memory. No request ever goes to it, so there is nothing to guard.
const CHROME_LIST_SIZE = BANDS[BANDS.length - 1];

const count = (n: number) => n.toLocaleString("en-US");

/** A step as words, counted from 1: "top 1,000", then "1,001 to 5,000". */
function bandName(step: number): string {
  return step === 1 ? `top ${count(BANDS[0])}` : `${count(BANDS[step - 2] + 1)} to ${count(BANDS[step - 1])}`;
}

function readDomains(input: CapabilityInput): string[] {
  const given = input.domains ?? input.domain;
  const list: unknown = typeof given === "string" ? given.split(/[\s,;]+/).filter(Boolean) : given;
  if (!Array.isArray(list) || list.length === 0) throw inputRefusal("'domains' is required: a list of website addresses.", "domains", "Send 'domains' as a list such as [\"ikea.com\", \"bbc.co.uk\"].");
  if (list.length > MAX_DOMAINS) {
    throw inputRefusal(`'domains' must be at most ${MAX_DOMAINS} addresses, and this call has ${list.length}.`, "domains", "Send 'domains' with at most 50 addresses a call.");
  }
  if (!list.every((d): d is string => typeof d === "string" && d.length <= MAX_URL_CHARS)) {
    throw inputRefusal("'domains' must be a list of texts, each one website address.", "domains", "Send 'domains' as a list such as [\"ikea.com\", \"bbc.co.uk\"].");
  }
  if (!list.some(hostOf) && list.some(isSharedEnding)) {
    throw inputRefusal("'domains' must be addresses of single websites, and this is an ending that many sites share.", "domains", "Send 'domains' with www. in front if the site has it, such as [\"www.gov.uk\"].");
  }
  if (!list.some(hostOf)) throw inputRefusal("'domains' must be website addresses, and none of these is one.", "domains", "Send 'domains' as a list such as [\"ikea.com\", \"bbc.co.uk\"].");
  return list;
}

interface Host {
  /** As the answer shows it. */
  name: string;
  /** As both lists are keyed: without www. */
  key: string;
  /** www.gov.uk: without www. it is an ending many bodies share, so names below it are other sites. */
  onlyWithWww: boolean;
}

/** The host asked about, or null for what is no website name: an IP address, a word, "co.uk". */
function hostOf(raw: string): Host | null {
  const key = domainToASCII(toBareHost(raw));
  if (!key) return null;
  if (toRegistrableDomain(key)) return { name: key, key, onlyWithWww: false };
  // Judged as typed: www.gov.uk is a website, though gov.uk is an ending like co.uk.
  const typed = toTypedHost(raw).toLowerCase().startsWith("www.");
  return typed && getDomain(`www.${key}`) ? { name: `www.${key}`, key, onlyWithWww: true } : null;
}

/** "gov.uk" or "co.uk". */
function isSharedEnding(raw: string): boolean {
  const key = domainToASCII(toBareHost(raw));
  return key.includes(".") && getPublicSuffix(key) === key;
}

function look(raw: string, chrome: HeldList, majestic: HeldList) {
  const host = hostOf(raw);
  const asked = { input: raw.trim().slice(0, 300), domain: host?.name ?? null };
  if (!host) {
    return { ...asked, status: "not_a_domain", chrome_visits: null, majestic_links: null, summary: "This is not the address of one website, so it was not looked up. If the address starts with www., send it with www." };
  }
  const value = chrome.table.get(host.key);
  const own = ownStep(value);
  const best = host.onlyWithWww ? own : bestStep(value);
  const rank = majestic.table.get(host.key);
  const visits = best === 1
    ? `is among the ${bandName(1)} websites by visits in Chrome`
    : best ? `is between places ${bandName(best).replace(" to ", " and ")} by visits in Chrome` : `is not in the top ${count(CHROME_LIST_SIZE)} by visits in Chrome`;
  const links = rank ? `is number ${count(rank)} by links from other networks` : `is not in the top ${count(majestic.rows)} by links from other networks`;
  return {
    ...asked,
    status: best || rank ? "listed" : "not_listed",
    chrome_visits: {
      listed: best > 0,
      band: best ? bandName(best) : null,
      within_top: best ? BANDS[best - 1] : null,
      own_address_band: own ? bandName(own) : null,
    },
    majestic_links: {
      listed: rank > 0,
      rank: rank || null,
      band: rank ? bandName(BANDS.findIndex((top) => rank <= top) + 1) : null,
    },
    summary: `${domainToUnicode(host.name) || host.name} ${visits}, and ${links}.`,
  };
}

registerCapability("website-popularity", async (input: CapabilityInput) => {
  const domains = readDomains(input);
  const { chrome, majestic } = await popularityLists();
  const results = domains.map((d) => look(d, chrome, majestic));
  return {
    output: {
      results,
      listed_count: results.filter((r) => r.status === "listed").length,
      not_listed_count: results.filter((r) => r.status === "not_listed").length,
      not_a_domain_count: results.filter((r) => r.status === "not_a_domain").length,
      sources: [
        {
          name: "Chrome UX Report",
          measures: "How often people open the site in Chrome, in bands, not as a count",
          as_of: chrome.asOf,
          list_size: CHROME_LIST_SIZE,
          credit: "Chrome UX Report by Google (developer.chrome.com/docs/crux), CC BY 4.0, from the monthly copy at github.com/zakird/crux-top-lists. Changed: addresses are grouped by website.",
          licence_url: "https://creativecommons.org/licenses/by/4.0/",
        },
        {
          name: "Majestic Million",
          measures: "How many networks link to the domain, not how many people visit it",
          as_of: majestic.asOf,
          list_size: majestic.rows,
          credit: "Majestic Million by Majestic (majestic.com), CC BY 3.0. Changed: the bands were added, and a name listed with and without www. gets the better of its two ranks.",
          licence_url: "https://creativecommons.org/licenses/by/3.0/",
        },
      ],
      note: "A band is an estimate of popularity, not a visitor count. Not listed means outside these lists, not that the site has no visitors.",
    },
    provenance: {
      source: "Chrome UX Report (Google), from the monthly copy at github.com/zakird/crux-top-lists, and Majestic Million",
      // The lists are kept in memory: when the older of the two was read, not when this call looked in them.
      fetched_at: new Date(Math.min(chrome.readAt, majestic.readAt)).toISOString(),
      acquisition_method: "licensed_bulk",
      license: "CC BY 4.0 and CC BY 3.0",
      license_url: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Chrome UX Report by Google, CC BY 4.0, from the copy at github.com/zakird/crux-top-lists; Majestic Million by Majestic, CC BY 3.0",
    },
  };
});
