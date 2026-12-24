Intent: fix `whois-lookup` for endings whose WHOIS server no longer exists, and read official RDAP services where their terms allow it.

Branch `claude/whois-registry-servers`.

What was wrong: the servers for .dev and .app (`whois.nic.google`), .co (`whois.nic.co`) and .in
(`whois.registry.in`) are gone from DNS, so every such lookup failed. `domain-age-check` had its own
copy of the map with three of the same dead names.

What changed:

- One map, `apps/api/src/capabilities/lib/whois-servers.ts`, checked against IANA's page for every
  ending, used by both tools. `domain-age-check` keeps its shorter list of endings that may fall back.
- `apps/api/src/lib/rdap/registries.ts`: nine endings (.com .net .org .info .ai .dev .app .in .sg) are
  read over the registry's RDAP service. A checked-in list, so no call depends on IANA.
- WHOIS is asked after RDAP only on an outage. After a 401, 403 or 429 the call fails, unbilled
  (DEC-20261023-A: no getting around a refusal).
- Contacts in an RDAP record never leave `lib/rdap/domain.ts`.
- New optional output field `registered`. A host below the registrable domain is reduced to it.
- A 404 web page no longer counts as "not registered", in either tool.

Open, for Petter: DQ-55 (terms silent on paid reuse; may the other endings of the same registries be
added; and .uk .no .fr .br .biz, whose WHOIS terms limit commercial use).

Open, technical:

- Port 43 is blocked from the build container. Every WHOIS name exists in DNS; none was seen answering.
- `domain-age-check` follows IANA's live list, so it asks RDAP registries whose terms are not
  recorded, and it asks WHOIS after an RDAP 429 (its tests pin that). Decide with DQ-55.
- The packaged catalogue `packages/strale-capabilities/capabilities.json` still says "registrant
  details"; it is refreshed at the next release.
