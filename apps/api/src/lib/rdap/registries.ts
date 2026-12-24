/**
 * The official RDAP services whois-lookup asks, by ending. Bases are from
 * IANA's list (https://data.iana.org/rdap/dns.json), read on
 * REVIEWED_RDAP_AS_OF. A checked-in list and not a fetch at call time: which
 * registries are asked is then a fixed, reviewed set that does not depend on
 * IANA answering, and a registry that changes operator or terms is not picked
 * up unread. (domain-age-check follows IANA's live list, see ./domain.ts.)
 *
 * A registry is here only when its terms were read and do not bar a single
 * lookup made for a caller (DEC-20261023-A); lib/vendor-terms.data.json has
 * what each says. They are silent on passing an answer on in a paid API, so
 * the list holds only endings whois-lookup already sold over the same
 * registries' WHOIS, and new endings wait for DQ-56.
 *
 * Asked over WHOIS only, although IANA lists an RDAP service: uk, no, fr, br
 * and biz, whose RDAP terms bar commercial use or reproducing the answer; and
 * au, ca, fi, nl and pl, whose terms were not found or could not be read.
 */
export const REVIEWED_RDAP_AS_OF = "2026-12-24";

const VERISIGN_TERMS = "https://www.verisign.com/domain-names/registration-data-access-protocol/terms-service/index.xhtml";
const GOOGLE_TERMS = "https://www.registry.google/policies/rdap-terms/";
const IDENTITY_DIGITAL_TERMS = "https://www.identity.digital/policies/rdds-access-policy";

export interface RdapRegistry {
  base: string;
  terms: string;
  /**
   * Never ask this registry's WHOIS, not even while RDAP is down: Verisign's
   * WHOIS notice bars "compilation, repackaging, dissemination or other use"
   * without its written consent. Its RDAP terms have no such line.
   */
  whoisBarred?: true;
}

export const REVIEWED_RDAP: Readonly<Record<string, RdapRegistry>> = {
  com: { base: "https://rdap.verisign.com/com/v1/", terms: VERISIGN_TERMS, whoisBarred: true },
  net: { base: "https://rdap.verisign.com/net/v1/", terms: VERISIGN_TERMS, whoisBarred: true },
  org: { base: "https://rdap.publicinterestregistry.org/rdap/", terms: "https://thenew.org/org-people/about-pir/policies/" },
  info: { base: "https://rdap.identitydigital.services/rdap/", terms: IDENTITY_DIGITAL_TERMS },
  ai: { base: "https://rdap.identitydigital.services/rdap/", terms: IDENTITY_DIGITAL_TERMS },
  dev: { base: "https://pubapi.registry.google/rdap/", terms: GOOGLE_TERMS },
  app: { base: "https://pubapi.registry.google/rdap/", terms: GOOGLE_TERMS },
  in: { base: "https://rdap.nixiregistry.in/rdap/", terms: "https://rdap.nixiregistry.in/" },
  sg: {
    base: "https://rdap.sgnic.sg/rdap/",
    terms: "https://www.sgnic.sg/docs/default-source/policies-and-agreements/whois-policy.pdf",
  },
};
