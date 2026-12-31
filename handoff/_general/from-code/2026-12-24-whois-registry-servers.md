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
  (DEC-20261023-A: no getting around a refusal). .com and .net never go to WHOIS: Verisign's notice
  there bars reuse, so an RDAP outage fails the call, unbilled.
- A rate limit says how long the registry asks us to wait when that is long.
- A .ch-style "Requests of this client are not permitted" is a refusal, not a billed answer.
- Contacts in an RDAP record never leave `lib/rdap/domain.ts`.
- New optional output field `registered`. A host below the registrable domain is reduced to it, now
  in `domain-age-check` too: it billed shop.example.com as "not registered".
- A 404 web page no longer counts as "not registered", in either tool.

Open, for Petter: DQ-56 (terms silent on paid reuse, and Google's may bar it; may the other endings of
the same registries be added; .uk .no .fr .br .biz, whose published terms bar commercial use, and .us
with .biz; and the .com and .net WHOIS backup in `domain-age-check`).

Open, technical:

- Port 43 is blocked from the build container. Every WHOIS name exists in DNS; none was seen answering.
- `domain-age-check` follows IANA's live list, so it asks RDAP registries whose terms are not
  recorded, and it asks WHOIS after an RDAP 429 (its tests pin that). Decide with DQ-56.
- Terms for .au .ca .fi .nl .pl were not found or could not be read; they stay on WHOIS as today.
- The .ai and .info registry can shut an address out for most of a day (Retry-After 79720 seconds seen).
  Production's address may meet the same limit; such calls fail, unbilled.
- The packaged catalogue `packages/strale-capabilities/capabilities.json` still says "registrant
  details"; it is refreshed at the next release.
