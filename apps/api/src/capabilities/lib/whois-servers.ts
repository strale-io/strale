/**
 * The registry WHOIS server (TCP port 43) for each ending. The one copy:
 * whois-lookup and domain-age-check each had their own, and both kept asking
 * servers for .dev, .app, .co and .in that no longer exist in DNS.
 *
 * Source: the "WHOIS Server" line of each ending's page in IANA's root zone
 * database (https://www.iana.org/domains/root/db/<ending>.html). On
 * WHOIS_SERVERS_AS_OF every name below existed in DNS. Whether port 43
 * answers was not checked (the network that check ran on blocks it).
 *
 * Deliberately not here:
 *  - dev, app, info: IANA lists no WHOIS server; their registries answer over
 *    RDAP (lib/rdap/registries.ts).
 *  - com, net: Verisign's WHOIS notice bars "compilation, repackaging,
 *    dissemination or other use" without its written consent. Its RDAP terms
 *    have no such line, so only RDAP is asked, also while it is down.
 *  - uk, no, fr, br, biz: stopped by DEC-20270102-H, see
 *    lib/rdap/stopped-endings.ts.
 *  - co: the registry's terms forbid storing or reproducing the answer, and it
 *    has no RDAP service.
 *  - cl, il, id, za: cl and za's terms forbid our use of the answer; il and
 *    id's terms could not be read, and unread terms count as not permitted.
 */
export const WHOIS_SERVERS_AS_OF = "2026-12-24";

export const WHOIS_SERVERS: Readonly<Record<string, string>> = {
  org: "whois.publicinterestregistry.org",
  io: "whois.nic.io",
  se: "whois.iis.se",
  dk: "whois.punktum.dk",
  fi: "whois.fi",
  de: "whois.denic.de",
  nl: "whois.domain-registry.nl",
  eu: "whois.eu",
  ch: "whois.nic.ch",
  at: "whois.nic.at",
  be: "whois.dns.be",
  es: "whois.nic.es",
  it: "whois.nic.it",
  pt: "whois.dns.pt",
  pl: "whois.dns.pl",
  ie: "whois.weare.ie",
  lv: "whois.nic.lv",
  lt: "whois.domreg.lt",
  ee: "whois.tld.ee",
  us: "whois.nic.us",
  ca: "whois.cira.ca",
  au: "whois.auda.org.au",
  in: "whois.nixiregistry.in",
  sg: "whois.sgnic.sg",
  hk: "whois.hkirc.hk",
  jp: "whois.jprs.jp",
  ai: "whois.nic.ai",
};
