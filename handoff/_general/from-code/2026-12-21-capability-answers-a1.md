Intent: fix eight capabilities that could give a wrong or falsely clean answer (cve-lookup, insolvency-check, fr-bodacc-lookup, license-compatibility-check, data-protection-authority-lookup, work-permit-requirements, eu-ai-act-classify, bank-bic-lookup manifest) plus licence data fixes and a DPA contact refresh.

- Regression tests: apps/api/src/capabilities/capability-answers-a1.test.ts (14 fail on origin/main code, 17 pass now).
- DPA: addresses/emails/phones updated only where seen on the EDPB members page; complaint_url set null where the page 404'd on 2026-12-21. IE email and phone left unchanged (EDPB lists neither). config/reference-data.yaml as_of NOT bumped: only part of the directory was re-checked.
- Not done: Annex I classification (honest limitation added instead).

## Evidence: 15 complaint_url values set to null
Checked 2026-12-21 with `curl -sSL` (HTTP status of the URL; the authority's website root returned 200 in each case). Old URLs, all HTTP 404:
- CZ https://www.uoou.cz/en/vismo/zobraz_dok.asp?id_org=200156&id_ktg=1420
- DE https://www.bfdi.bund.de/DE/Buerger/Inhalte/Allgemein/Beschwerde/Beschwerde_node.html
- EE https://www.aki.ee/en/inspectorate/file-complaint
- FR https://www.cnil.fr/en/complaints
- HR https://azop.hr/how-to-file-a-complaint/
- HU https://www.naih.hu/panaszugyintezes
- MT https://idpc.org.mt/complaints/
- NL https://autoriteitpersoonsgegevens.nl/en/complaints
- PT https://www.cnpd.pt/direitos/exercer-direitos/
- SE https://www.imy.se/en/individuals/file-a-complaint/
- SI https://www.ip-rs.si/en/individuals/how-to-file-a-complaint
- SK https://dataprotection.gov.sk/uoou/en/content/complaint
- IS https://www.personuvernd.is/information-in-english/complaints
- LI https://www.datenschutzstelle.li/beschwerde
- NO https://www.datatilsynet.no/en/about-complaints/
Not changed (no 404 seen): BE, DK, FI, IT, LU, RO 200; CY, GR, IE, LT 403; ES 500; AT, BG, LV, PL unreachable from this sandbox.

## Review follow-up
- DPA manifest health_check_input changed US -> SE (known_answer was already SE). seed-tests.ts still has an edge_case "Non-EU country (US)" which now errors instead of returning Austria; left as is (edge case).
- Duplicate BUSL-1.1 removed; insolvency-check fetches wrapped with fetchUnavailable.
