import { domainToASCII, domainToUnicode } from "node:url";
import { registerCapability, type CapabilityInput } from "./index.js";
import { BANDS, bestStep, ownStep, popularityLists, type HeldList } from "./lib/popularity-lists.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { MAX_URL_CHARS, toBareHost, toRegistrableDomain } from "../lib/target-input.js";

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
  if (!list.some(hostOf)) throw inputRefusal("'domains' must be website addresses, and none of these is one.", "domains", "Send 'domains' as a list such as [\"ikea.com\", \"bbc.co.uk\"].");
  return list;
}

/** The host asked about, without www., or null for what is no website name: an IP address, a word, "co.uk". */
function hostOf(raw: string): string | null {
  return toRegistrableDomain(raw) ? domainToASCII(toBareHost(raw)) || null : null;
}

function look(raw: string, chrome: HeldList, majestic: HeldList) {
  const host = hostOf(raw);
  const asked = { input: raw.trim().slice(0, 300), domain: host };
  if (!host) {
    return { ...asked, status: "not_a_domain", chrome_visits: null, majestic_links: null, summary: "This is not a website address, so it was not looked up." };
  }
  const value = chrome.table.get(host);
  const best = bestStep(value);
  const own = ownStep(value);
  const rank = majestic.table.get(host);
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
    summary: `${domainToUnicode(host) || host} ${visits}, and ${links}.`,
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
          credit: "Chrome UX Report by Google, CC BY 4.0, from the monthly copy at github.com/zakird/crux-top-lists. Changed: addresses are grouped by website.",
          licence_url: "https://creativecommons.org/licenses/by/4.0/",
        },
        {
          name: "Majestic Million",
          measures: "How many networks link to the domain, not how many people visit it",
          as_of: majestic.asOf,
          list_size: majestic.rows,
          credit: "Majestic Million by Majestic (majestic.com), CC BY 3.0. Changed: the bands were added.",
          licence_url: "https://creativecommons.org/licenses/by/3.0/",
        },
      ],
      note: "A band is an estimate of popularity, not a visitor count. Not listed means outside these lists, not that the site has no visitors.",
    },
    provenance: {
      source: "Chrome UX Report (Google) and Majestic Million",
      fetched_at: new Date().toISOString(),
      acquisition_method: "licensed_bulk",
      license: "CC BY 4.0 and CC BY 3.0",
      license_url: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Chrome UX Report by Google, CC BY 4.0; Majestic Million by Majestic, CC BY 3.0",
    },
  };
});
