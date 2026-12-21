---
doc_type: research
type: product
topic: harm-a-reference-data-audit
question: Where do the nine overdue Harm-A reference datasets in config/reference-data.yaml diverge from their official primary sources as of 2026-12-21?
date: "2026-12-21"
status: current
sources:
  - config/reference-data.yaml
  - apps/api/src/capabilities/data-protection-authority-lookup.ts
  - apps/api/src/capabilities/invoice-validate.ts
  - apps/api/src/capabilities/dangerous-goods-classify.ts
  - apps/api/src/capabilities/incoterms-explain.ts
  - apps/api/src/capabilities/license-compatibility-check.ts
  - apps/api/src/capabilities/package-security-audit.ts
  - apps/api/src/capabilities/uk-cop-check.ts
  - apps/api/src/capabilities/risk-narrative-generate.ts
  - apps/api/src/capabilities/aml-risk-score.ts
  - https://www.edpb.europa.eu/about-edpb/our-members_en
  - https://www.imy.se/en/about-us/contact-us/
  - https://www.tietosuoja.fi/en/about-us/contact-information/
  - https://www.dataprotection.ie/en/contact/how-contact-us
  - https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng
  - https://eur-lex.europa.eu/eli/dir/2025/516/oj/eng
  - https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101
  - https://iccwbo.org/business-solutions/incoterms-rules/
  - https://www.trade.gov/know-your-incoterms
  - https://spdx.org/licenses/licenses.json
  - https://raw.githubusercontent.com/spdx/license-list-data/main/json/licenses.json
  - https://esortcode.com/developer-guide
  - https://raw.githubusercontent.com/companieshouse/api-enumerations/master/constants.yml
  - https://services.cro.ie/companystatuses.aspx/1000
  - https://www.zefix.admin.ch/ZefixPublicREST/v3/api-docs
  - https://ised-isde.canada.ca/site/corporations-canada/en/search-tips
  - https://abr.business.gov.au/FAQ/ABNLookup
  - https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng
---

# Overdue Harm-A Reference Data Audit (2026-12-21)

Read-only audit of every dataset reported overdue by `npm run refdata:due` on **2026-12-21** (Europe/Stockholm) against a fresh clone of `strale-io/strale` (`main`). No code or reference-data files were modified.

## Scope and `npm run refdata:due` output

Running `npm run refdata:due` on `2026-12-21` checked 83 datasets in [config/reference-data.yaml](config/reference-data.yaml) and reported **9 overdue datasets**, all **Harm A** (`never checked`, `first_review_by: 2026-12-15`). No Harm B, C, or D datasets were due as of `2026-12-21` (the next batch is Harm B on `2026-12-31`).

| # | Dataset ID | File & Symbol | Primary source(s) read (2026-12-21) | Material differences found |
| --- | --- | --- | --- | --- |
| 1 | `data-protection-authority-lookup-dpa-directory` | [data-protection-authority-lookup.ts](apps/api/src/capabilities/data-protection-authority-lookup.ts) `DPA_DIRECTORY` | EDPB Members List + live HTTP check of 30 URLs + selected national DPA pages | **10 moved/wrong street addresses**, **7 email diffs**, **3 phone diffs**, **4 domain/redirect diffs**, **2 name diffs**, **17 dead `complaint_url`s (HTTP 404)** |
| 2 | `invoice-validate-eu-required-fields` | [invoice-validate.ts](apps/api/src/capabilities/invoice-validate.ts) `EU_REQUIRED_FIELDS` | EUR-Lex consolidated Directive 2006/112/EC (2025-04-14) + ViDA Directive (EU) 2025/516 | **`buyer_name`/`buyer_address` misclassified as recommended** (mandatory Art. 226(5)); **Art. 226(4), (6)–(15) missing or unchecked**; **ViDA Art. 226(16)–(17) (2030) absent** |
| 3 | `dangerous-goods-classify-dangerous-goods` | [dangerous-goods-classify.ts](apps/api/src/capabilities/dangerous-goods-classify.ts) `DANGEROUS_GOODS` | US eCFR 49 CFR § 172.101 XML (as of 2026-12-17) + UN/ADR 2025 rules (`unece.org` returned HTTP 403) | **5 wrong substances / swapped UN numbers** (`UN0012`, `UN1050`, `UN1448`, `UN1490`, `UN2790`), **wrong/missing subsidiary hazards**, **obsolete PGs**, **12 invalid `limited_quantity: true` flags**, **ADR 2025 `UN3171`→`UN3556`–`3558` split**, **wrong Wh limits (`UN3480`, `UN3499`)** |
| 4 | `incoterms-explain-incoterms` | [incoterms-explain.ts](apps/api/src/capabilities/incoterms-explain.ts) `INCOTERMS` | ICC Incoterms® 2020 public page + US ITA `trade.gov/know-your-incoterms` | All 11 codes/modes/insurance tiers correct; **7 legal/text inaccuracies or Incoterms® 2020 omissions** (C-rules cost transfer, FCA on-board BL & non-premises delivery, FOB proof of delivery, CIP/CIF 110% floor, DDP risk point, own-transport rule, FAS wording) |
| 5 | `license-compatibility-check-licenses` | [license-compatibility-check.ts](apps/api/src/capabilities/license-compatibility-check.ts) `LICENSES` + `ALIASES` | SPDX License List v3.29.0 (`spdx.org`) + `spdx/license-list-data` (2026-11-25) license texts | **`BlueOak-1.0.0` `osiApproved` wrong (`false`→`true`)**, **non-existent SPDX ID `BSL-1.1` & wrong `"bsl"` alias**, **5 wrong `patentGrant: false` flags** (`LGPL-3.0-*`, `CDDL-1.0`, `SSPL-1.0`, `Elastic-2.0`), **GPL `saasOk: false` contradiction** |
| 6 | `package-security-audit-copyleft-licenses` | [package-security-audit.ts](apps/api/src/capabilities/package-security-audit.ts) `COPYLEFT_LICENSES` | SPDX License List v3.29.0 (`spdx.org`) + `spdx/license-list-data` (2026-11-25) | **Critical bug on line 176: `is_osi_approved: !COPYLEFT_LICENSES.has(license)` inverts OSI approval for all 10 GNU licenses AND marks non-OSI licenses as OSI-approved**; 5 deprecated SPDX IDs; missing all `-or-later` and non-GNU copyleft SPDX IDs |
| 7 | `uk-cop-check-cop-code-to-status` | [uk-cop-check.ts](apps/api/src/capabilities/uk-cop-check.ts) `COP_CODE_TO_STATUS` | eSortcode Developer Guide (`esortcode.com/developer-guide`) | All 14 code names match; **`BUSINESS_ACCOUNT_NAME_MATCHED` and `PERSONAL_ACCOUNT_NAME_MATCHED` wrongly mapped to `"match"` instead of `"close_match"`** (contradicting eSortcode's "Confirm before proceeding" action and Pay.UK `BANM`/`PANM`); 2 edge-case mappings + HTTP 400 fallback |
| 8 | `risk-narrative-generate-non-active-registry-statuses` | [risk-narrative-generate.ts](apps/api/src/capabilities/risk-narrative-generate.ts) `NON_ACTIVE_REGISTRY_STATUSES` | Companies House GitHub enums, Irish CRO, Swiss Zefix v3 OpenAPI, Corporations Canada, Australia ABR, Brazil IN RFB 2119/2022 + 37 repo executors | **UK missing `"removed"`**, **Belgium missing `"stopped"` (KBO `ST`)**, **Lithuania missing 8 active distress/bankruptcy/liquidation labels**, **Canada missing 3 pending-dissolution statuses**, **Ireland missing `"Conv. to IndProvSoc"`**, **Estonia/Greece pass-through gaps**, **US unmodelled** |
| 9 | `aml-risk-score-secrecy-jurisdictions` | [aml-risk-score.ts](apps/api/src/capabilities/aml-risk-score.ts) `SECRECY_JURISDICTIONS` | EUR-Lex EU Council Annex I (`OJ C/2026/5413`, 16 Oct 2026; `consilium.europa.eu` returned HTTP 403) + TJN FSI | **Only 2 of 15 entries (`TC`, `VU`) are on EU Council Annex I**; **13 not on Annex I** (including EEA state `LI`, delisted `PA` & `WS`); **6 of 8 Annex I jurisdictions missing** (`AS`, `AI`, `GU`, `PW`, `RU`, `VI`); does not match TJN FSI either |

> **Bot-block / source-access note (DEC-20261023-A):** `unece.org`, `consilium.europa.eu`, and `rosap.ntl.bts.gov` returned HTTP 403 to direct automated HTTP requests on `2026-12-21`. No bot challenge was bypassed. Where an authoritative mirror or legal publication existed (EUR-Lex `OJ C/2026/5413` for the EU Council tax list; US eCFR 49 CFR § 172.101 XML for UN-harmonised dangerous goods), that source was read directly; where a value could not be verified from a primary source (e.g. PHMSA ERG 2024 guide numbers, exact ICC paid rulebook text), it is explicitly marked unverified below.

---

## 1. `data-protection-authority-lookup-dpa-directory`

- **File / symbol:** [apps/api/src/capabilities/data-protection-authority-lookup.ts](apps/api/src/capabilities/data-protection-authority-lookup.ts) (`DPA_DIRECTORY`, 30 EU/EEA entries)
- **Recheck against:** EDPB members list (`edpb.europa.eu`)
- **Primary source read:** `https://www.edpb.europa.eu/about-edpb/our-members_en` (read `2026-12-21`), supplemented by direct HTTP fetches of national DPA contact pages (`imy.se`, `tietosuoja.fi`, `dataprotection.ie`) and live GET checks of all 30 `website` and `complaint_url` URLs (`2026-12-21`).

### 1.1 Material differences vs EDPB members list (addresses, emails, phones, websites, names)

Formatting-only differences (e.g., `Vienna` vs `Wien`, `Rome` vs `Roma RM`, `Str.` vs `Straße`, bilingual name ordering, or English vs native name when both identify the same body) are omitted from the material table below.

| Country | Field | Value in repo | Correct / official value | Source URL | Date read |
| --- | --- | --- | --- | --- | --- |
| `CY` | `address` | `1 Iasonos Street, 1082 Nicosia, Cyprus` | `15, Kypranoros Street, 1061 Nicosia / P.O. Box 23378, 1682 Nicosia, Cyprus` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `CY` | `website` | `http://www.dataprotection.gov.cy` | Redirects to `https://www.gov.cy/dataprotection/` (EDPB still lists `http://www.dataprotection.gov.cy/`) | `http://www.dataprotection.gov.cy` (HTTP redirect observed) | `2026-12-21` |
| `CZ` | `website` | `https://www.uoou.cz` | `https://uoou.gov.cz/` (old domain redirects to `uoou.gov.cz`) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `CZ` | `contact_email` | `posta@uoou.cz` | `posta@uoou.gov.cz` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `DE` | `authority_name` | `Der Bundesbeauftragte für den Datenschutz und die Informationsfreiheit (BfDI)` | `Die Bundesbeauftragte für den Datenschutz und die Informationsfreiheit (BfDI)` (note: EDPB also notes Germany's private-sector competence is split across the 16 Länder DPAs; deputy representative listed) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `EE` | `phone` | `+372 627 4135` | `+372 6828 712` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `ES` | `contact_email` | `ciudadano@aepd.es` | EDPB lists `internacional@aepd.es` (note: AEPD's own `/where-are-we` page returned 404; unverified whether `ciudadano@aepd.es` still receives mail) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `ES` | `phone` | `+34 91 266 35 17` | EDPB lists `900 293 183` (toll-free citizen helpline in Spain) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `FI` | `address` | `Lintulahdenkuja 4, 00530 Helsinki, Finland` | Visiting address is `Lintulahdenkuja 4, 00530 Helsinki` (valid); EDPB lists postal address `P.O. Box 800, 00531 Helsinki, Finland` (`PL 800, 00531 Helsinki` on `tietosuoja.fi`) | `https://www.tietosuoja.fi/en/about-us/contact-information/` & `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `HR` | `address` | `Fra Grge Martića 14, 10000 Zagreb, Croatia` | `Ulica Metela Ožegovića 16, 10000 Zagreb, Croatia` (AZOP moved) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `HU` | `contact_email` | `ugyfelszolgalat@naih.hu` | EDPB lists `privacy@naih.hu` (`naih.hu/contact` returned 404; unverified whether `ugyfelszolgalat@naih.hu` remains active for domestic inquiries) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `IE` | `address` | `21 Fitzwilliam Square South, Dublin 2, D02 RD28, Ireland` | `6 Pembroke Row, Dublin 2, D02 X963, Ireland` (confirmed on both EDPB and DPC's own contact page) | `https://www.dataprotection.ie/en/contact/how-contact-us` & `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `IE` | `contact_email` | `info@dataprotection.ie` | `null` (EDPB lists no email and states *"please use the online contact form"*; DPC contact page lists no general `info@` email) | `https://www.edpb.europa.eu/about-edpb/our-members_en` & `https://www.dataprotection.ie/en/contact/how-contact-us` | `2026-12-21` |
| `IE` | `phone` | `+353 57 868 4800` | `null` (EDPB lists no phone number) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `IS` | `address` | `Rauðarárstígur 10, 105 Reykjavik, Iceland` | `Laugavegur 166, 105 Reykjavík, Iceland` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `IS` | `contact_email` | `postur@personuvernd.is` | `postur@dpa.is` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `IS` | `website` | `https://www.personuvernd.is` | Redirects to `https://island.is/s/personuvernd` (EDPB lists both `https://www.personuvernd.is` and `https://www.dpa.is`) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `IT` | `contact_email` | `garante@gpdp.it` | EDPB lists `segreteria.stanzione@gpdp.it` (President's secretariat; `garanteprivacy.it/web/garante-privacy-en/contacts` returned HTTP 403, so status of `garante@gpdp.it` is unverified) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `LI` | `address` | `Städtle 38, Postfach 684, 9490 Vaduz, Liechtenstein` | `Kirchstrasse 8, 9490 Vaduz, Liechtenstein` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `LV` | `contact_email` | `info@dvi.gov.lv` | `pasts@dvi.gov.lv` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `NL` | `address` | `Bezuidenhoutseweg 30, 2594 AV The Hague, Netherlands` | `Hoge Nieuwstraat 8, P.O. Box 93374, 2509 AJ Den Haag/The Hague, Netherlands` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `NO` | `address` | `Postboks 458 Sentrum, 0105 Oslo, Norway` | EDPB prints `P.O. Box 458 Sentrum, 0150 Oslo, Norway`, **but `0105 Oslo` in our repo is confirmed correct** by Norway's Brønnøysund Register Centre (visiting address: `Trelastgata 3, 0191 Oslo`); EDPB's `0150` appears to be an upstream typo | `https://www.edpb.europa.eu/about-edpb/our-members_en` (cross-checked via Brønnøysundregistrene) | `2026-12-21` |
| `PL` | `address` | `ul. Stawki 2, 00-193 Warsaw, Poland` | `ul. Stanisława Moniuszki 1A, 00-014 Warsaw, Poland` (UODO relocated; EDPB also lists second email `dwm@uodo.gov.pl`) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `PT` | `authority_name` | `Comissão Nacional de Protecção de Dados (CNPD)` | `Comissão Nacional de Proteção de Dados - CNPD` (post-1990 Portuguese orthography: `Proteção`, not `Protecção`) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `PT` | `address` | `Rua de São Bento 148, 3°, 1200-821 Lisbon, Portugal` | `Av. D. Carlos I, 134, 1º, 1200-651 Lisboa, Portugal` (CNPD relocated) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `SE` | `address` | `Drottninggatan 29, Plan 5, 104 20 Stockholm, Sweden` | `Fleminggatan 14, plan 7 - Box 8114, 104 20 Stockholm, Sweden` (confirmed on both EDPB and IMY's own contact page) | `https://www.imy.se/en/about-us/contact-us/` & `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `SK` | `address` | `Hraničná 12, 820 07 Bratislava 27, Slovakia` | `Galvaniho 7/B, 821 04 Bratislava, Slovakia` (ÚOOÚ SR relocated) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `BE` | `website` | `https://www.dataprotectionauthority.be` | Resolves HTTP 200 (official English domain); EDPB lists `https://www.autoriteprotectiondonnees.be` and `https://www.gegevensbeschermingsautoriteit.be` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `LU` | `website` | `https://cnpd.public.lu` | Resolves HTTP 200 (official government portal); EDPB lists `http://www.cnpd.lu/` | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| `BG`, `LT` | `phone` | BG `+359 2 915 3580`; LT `+370 5 271 2804` | Both match primary numbers; EDPB also lists secondary numbers (`+359 2 915 3548` for BG; `+370 5 279 1445` for LT) | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |
| *(EU)* | Missing member | *(Not present)* | **European Data Protection Supervisor (EDPS)** (`edps@edps.europa.eu`) is a full EDPB member for EU institutions; `DPA_DIRECTORY` covers only the 30 EU/EEA states | `https://www.edpb.europa.eu/about-edpb/our-members_en` | `2026-12-21` |

### 1.2 Dead or broken `complaint_url` links (live HTTP GET check, `2026-12-21`)

**17 of 30 `complaint_url` entries return HTTP 404**, and 6 more fail, block, or redirect away from a complaint page:

| Country | Value in repo (`complaint_url`) | Observed result (`2026-12-21`) |
| --- | --- | --- |
| `CZ` | `https://www.uoou.cz/en/vismo/zobraz_dok.asp?id_org=200156&id_ktg=1420` | **HTTP 404** (after redirect to `uoou.gov.cz`) |
| `DE` | `https://www.bfdi.bund.de/DE/Buerger/Inhalte/Allgemein/Beschwerde/Beschwerde_node.html` | **HTTP 404** |
| `EE` | `https://www.aki.ee/en/inspectorate/file-complaint` | **HTTP 404** |
| `ES` | `https://www.aepd.es/en/areas-of-action/know-your-rights/right-to-complain` | **HTTP 404** |
| `FR` | `https://www.cnil.fr/en/complaints` | **HTTP 404** |
| `HR` | `https://azop.hr/how-to-file-a-complaint/` | **HTTP 404** |
| `HU` | `https://www.naih.hu/panaszugyintezes` | **HTTP 404** |
| `IS` | `https://www.personuvernd.is/information-in-english/complaints` | **HTTP 404** (after redirect to `island.is`) |
| `LI` | `https://www.datenschutzstelle.li/beschwerde` | **HTTP 404** |
| `LV` | `https://www.dvi.gov.lv/en/individuals/how-to-file-complaint` | **HTTP 404** |
| `MT` | `https://idpc.org.mt/complaints/` | **HTTP 404** |
| `NL` | `https://autoriteitpersoonsgegevens.nl/en/complaints` | **HTTP 404** |
| `NO` | `https://www.datatilsynet.no/en/about-complaints/` | **HTTP 404** |
| `PT` | `https://www.cnpd.pt/direitos/exercer-direitos/` | **HTTP 404** |
| `SE` | `https://www.imy.se/en/individuals/file-a-complaint/` | **HTTP 404** |
| `SI` | `https://www.ip-rs.si/en/individuals/how-to-file-a-complaint` | **HTTP 404** |
| `SK` | `https://dataprotection.gov.sk/uoou/en/content/complaint` | **HTTP 404** |
| `FI` | `https://tietosuoja.fi/en/notification-to-the-data-protection-ombudsman` | Redirects to generic `https://www.tietosuoja.fi/en/about-us/our-services/` |
| `GR` | `https://www.dpa.gr/en/individuals/applyings-to-authority/complaint` | **HTTP 403** (note typo `applyings-to-authority` in path) |
| `CY` | `http://www.dataprotection.gov.cy/dataprotection/dataprotection.nsf/page3e_en/page3e_en` | Redirects to `https://www.gov.cy/dataprotection/` (HTTP 403 to automated GET) |
| `LT` | `https://vdai.lrv.lt/en/activities/complaints` | HTTP 403 to automated GET (status unverified) |
| `BG`, `PL` | `https://www.cpdp.bg/en/index.php?p=pages&aid=6`, `https://uodo.gov.pl/en/559/930` | TLS `UNABLE_TO_VERIFY_LEAF_SIGNATURE` in Node (intermediate CA chain issue; page existence unverified) |

Only 7 `complaint_url`s (`AT`, `BE`, `DK`, `IE`, `IT`, `LU`, `RO`) returned HTTP 200 directly on `2026-12-21`.

---

## 2. `invoice-validate-eu-required-fields`

- **File / symbol:** [apps/api/src/capabilities/invoice-validate.ts](apps/api/src/capabilities/invoice-validate.ts) (`EU_REQUIRED_FIELDS` lines 85–93, `EU_RECOMMENDED_FIELDS` lines 95–101, validation logic lines 132–290)
- **Recheck against:** VAT Directive 2006/112/EC Art. 226 (EUR-Lex); ViDA e-invoicing changes
- **Primary sources read (`2026-12-21`):**
  - Consolidated Council Directive 2006/112/EC as of `2025-04-14`: `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng`
  - Council Directive (EU) 2025/516 of 11 March 2025 (VAT in the Digital Age / ViDA): `https://eur-lex.europa.eu/eli/dir/2025/516/oj/eng`

The capability returns `eu_compliant: true` whenever all 7 keys in `EU_REQUIRED_FIELDS` (`invoice_number`, `invoice_date`, `vendor_vat`, `vendor_name`, `vendor_address`, `line_items`, `amounts`) are non-empty and no errors fire. Compared against Article 226 of Directive 2006/112/EC (18 active numbered/lettered particulars, plus 2 new particulars added by ViDA for 2030), the rules have the following differences:

| Art. 226 point | Value in repo | Correct legal requirement | Source URL | Date read |
| --- | --- | --- | --- | --- |
| **Art. 226(5)** — customer name & address | `buyer_name` and `buyer_address` are in `EU_RECOMMENDED_FIELDS` (missing produces a **warning only**; `eu_compliant` stays **`true`**) | **Mandatory** on full VAT invoices: *"the full name and address of the taxable person **and of the customer**"* | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` | `2026-12-21` |
| **Art. 226(4)** — customer VAT ID | `buyer_vat` is in `EU_RECOMMENDED_FIELDS` (warning only) | **Mandatory** whenever the customer is liable for VAT (reverse charge) or receives an Art. 138 intra-Community supply of goods (amended effective **1 July 2028** by ViDA Art. 3 to except Title XII Ch. 6 Sec. 5 special scheme) | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` & `https://eur-lex.europa.eu/eli/dir/2025/516/oj/eng` | `2026-12-21` |
| **Art. 226(6)** — quantity & nature of goods/services | `line_items` is checked only for `!== undefined && !== null && !== ""` (an empty array `[]` passes!); item `description` and `quantity` are optional (warnings only) | **Mandatory**: *"the quantity and nature of the goods supplied or the extent and nature of the services rendered"* | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` | `2026-12-21` |
| **Art. 226(7)** — supply / prepayment date | **Absent** (not modelled in `InvoiceData`, `EU_REQUIRED_FIELDS`, or `EU_RECOMMENDED_FIELDS`) | **Mandatory** where determinable and different from the date of issue: *"the date on which the supply of goods or services was made or completed or the date on which the payment on account ... was made"* | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` | `2026-12-21` |
| **Art. 226(8)** — taxable amount per rate, unit price excl. VAT, discounts | `amounts` is checked only for truthiness (an empty object `{}` passes!); `subtotal` and `unit_price` are optional; multi-rate breakdown and discounts/rebates not modelled | **Mandatory**: *"the taxable amount per rate or exemption, the unit price exclusive of VAT and any discounts or rebates if they are not included in the unit price"* | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` | `2026-12-21` |
| **Art. 226(9)** — VAT rate applied | `amounts.tax_rate` is optional (missing skips tax check with no error or warning) | **Mandatory**: *"the VAT rate applied"* | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` | `2026-12-21` |
| **Art. 226(10)** — VAT amount payable | `amounts.tax_amount` is optional (missing skips tax check with no error or warning) | **Mandatory**: *"the VAT amount payable, except where a special arrangement is applied under which, in accordance with this Directive, such a detail is excluded"* | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` | `2026-12-21` |
| **Art. 226(7a), (10a), (11), (11a), (12)–(15)** — conditional mandatory mentions | **Absent** (none modelled) | **Mandatory when applicable**: (7a) `"Cash accounting"` (reference updated to Art. 66(1)(b) effective **1 Jan 2027** via ViDA Art. 2); (10a) `"Self-billing"`; (11) exemption reference; (11a) `"Reverse charge"` (plus `"triangular transaction"` for Art. 197 supplies effective **1 Jul 2030** via ViDA Art. 5); (12) new means of transport characteristics; (13)–(14) margin-scheme mentions; (15) tax representative VAT ID, name & address | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` & `https://eur-lex.europa.eu/eli/dir/2025/516/oj/eng` | `2026-12-21` |
| **ViDA Art. 226(16) & (17)** (future: **1 July 2030**) | **Absent** | Added by Directive (EU) 2025/516 Art. 5 (effective **1 July 2030**): **(16)** sequential number of the corrected invoice on corrective invoices (Art. 219); **(17)** supplier's bank account number(s), virtual account numbers, or other unambiguous payment account identifiers | `https://eur-lex.europa.eu/eli/dir/2025/516/oj/eng` | `2026-12-21` |
| `due_date`, `currency` in `EU_RECOMMENDED_FIELDS` | Listed as `"Recommended field ... for full EU compliance"` | **Not required by Article 226** (payment due date is commercial, not a VAT Directive particular; under Art. 230 any currency may be used provided the VAT amount payable is expressed in the national currency of the Member State of supply) | `https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng` | `2026-12-21` |

---

## 3. `dangerous-goods-classify-dangerous-goods`

- **File / symbol:** [apps/api/src/capabilities/dangerous-goods-classify.ts](apps/api/src/capabilities/dangerous-goods-classify.ts) (`DANGEROUS_GOODS` — contains **159** entries, though line 19 claims `"200+ most common dangerous goods"`)
- **Recheck against:** UN Model Regulations (UNECE), ADR, IATA DGR
- **Primary sources read (`2026-12-21`):**
  - US eCFR **49 CFR § 172.101 Hazardous Materials Table** XML (harmonised with UN Model Regulations, up to date as of `2026-12-17`): `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101`
  - **Source access / caveats:** `unece.org` (ADR 2025 / UN Model Regulations Rev. 24) and `rosap.ntl.bts.gov` (PHMSA ERG 2024 PDF) returned HTTP 403 to automated HTTP requests on `2026-12-21` and were not bypassed. ADR 2025-specific rules that differ from 49 CFR (e.g., `LQ = 0` for Class 2.1 / oxidizing gases, `UN3171` → `UN3556`–`UN3558` battery-vehicle split, UN SP 188 cell/battery Wh limits) were cross-checked via secondary ADR 2025 references and are noted explicitly below. **`erg_guide` numbers and `marine_pollutant` flags (outside 49 CFR § 172.101 main table) remain unverified against primary ERG 2024 / IMDG Code.**

### 3.1 Wrong substances / swapped UN numbers (critical safety errors)

| UN Number | Value in repo | Correct value | Source URL | Date read |
| --- | --- | --- | --- | --- |
| `UN0012` | `proper_shipping_name: "Cartridges for weapons, with bursting charge"`, `class: "1"`, `division: "1.1"`, `packing_group: "II"`, `labels: ["1.1F"]`, `limited_quantity: false` | **`Cartridges for weapons, inert projectile` or `Cartridges, small arms`**, division **`1.4S`** (NOT mass-explosion `1.1F`!), `packing_group: "N/A"`, label **`1.4`** (`None` in 49 CFR / `1.4` in ADR), LQ permitted (`5 kg` in ADR; §173.63 in 49 CFR). *(Cartridges for weapons with bursting charge, 1.1F, is **`UN0005`**.)* | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1050` | `proper_shipping_name: "Hydrochloric acid"`, `class: "8"`, `division: ""`, `subsidiary_risks: []`, `packing_group: "II"`, `labels: ["8"]`, `limited_quantity: true` | **`Hydrogen chloride, anhydrous`**, `class: "2"`, `division: "2.3"` (Toxic gas), `subsidiary_risks: ["8"]`, `packing_group: "N/A"`, `labels: ["2.3", "8"]`, `limited_quantity: false` (`0` / `None`). *(Aqueous hydrochloric acid is `UN1789`, already on line 147.)* | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1448` | `proper_shipping_name: "Potassium permanganate"`, `class: "5"`, `division: "5.1"`, `subsidiary_risks: []`, `labels: ["5.1"]` | **`Barium permanganate`**, `division: "5.1"`, **`subsidiary_risks: ["6.1"]`** (Toxic), **`labels: ["5.1", "6.1"]`**. *(Potassium permanganate is **`UN1490`**.)* | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1490` | `proper_shipping_name: "Potassium perchlorate"`, `class: "5"`, `division: "5.1"`, `packing_group: "II"` | **`Potassium permanganate`**. *(Potassium perchlorate is **`UN1489`**.)* | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN2790` | `proper_shipping_name: "Acetic acid solution (>80%)"`, `class: "8"`, `subsidiary_risks: ["3"]`, `packing_group: "II"`, `labels: ["8", "3"]` | **`Acetic acid solution`** with **50%–80%** acid (PG II) or **>10% to <50%** acid (PG III), **`subsidiary_risks: []`**, **`labels: ["8"]`** only. *(Acetic acid `>80%` with subsidiary risk `3` is **`UN2789`**.)* | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |

### 3.2 Wrong or missing subsidiary hazards, labels, and classification scope

| UN Number | Value in repo | Correct value | Source URL | Date read |
| --- | --- | --- | --- | --- |
| `UN3101` | `subsidiary_risks: []`, `labels: ["5.2"]` | Organic peroxide type B, liquid requires **subsidiary hazard `1` (Explosive)**: `subsidiary_risks: ["1"]`, `labels: ["5.2", "1"]` | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1613` | `subsidiary_risks: ["3"]`, `labels: ["6.1", "3"]` | Hydrocyanic acid, aqueous solution (≤20% HCN) has **no subsidiary flammable hazard `3`**: `subsidiary_risks: []`, `labels: ["6.1"]` *(anhydrous HCN `UN1051` is `6.1 + 3`)* | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1950` | `division: "2.1"`, `labels: ["2.1"]` *(also filed under the Class 9 comment block)* | Aerosols cover **both `2.1` (flammable) and `2.2` (non-flammable)** plus subsidiary `6.1`/`8`/`5.1` depending on contents — hardcoding `2.1` misclassifies non-flammable, toxic, and corrosive aerosols | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN3373` | `labels: ["6.2"]` | Biological substance, Category B uses the **`UN3373` diamond mark**, **not** the Class 6.2 infectious substance label (49 CFR col. 6 blank; ADR P650) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN2908`, `UN2910`, `UN2911` | `labels: ["7"]` | Excepted packages do **not** require Class 7 radioactive hazard labels (`Empty` label for `UN2908`; `None` for `UN2910`/`UN2911` in 49 CFR) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1845`, `UN1941`, `UN2990` | `labels: ["9"]` | 49 CFR col. 6 specifies `None` (no Class 9 hazard label for dry ice in surface transport; IATA DGR requires Class 9 label for air on `UN1845`) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN3536` | `labels: ["9A"]` | 49 CFR col. 6 is blank (cargo transport units carry Class 9 **placards**, not 9A package labels; UN SP 389 requires orange-panel UN number + Class 9 placard) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |

### 3.3 Wrong or obsolete Packing Groups (`packing_group`)

| UN Number(s) | Value in repo | Correct value | Source URL | Date read |
| --- | --- | --- | --- | --- |
| `UN0004` | `packing_group: "II"` | **`"N/A"`** (packing groups were removed from Class 1 explosives in UN Model Regs 19th rev / ADR 2017; blank in 49 CFR) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN2794`, `UN2795` | `packing_group: "III"` | **`"N/A"`** (wet batteries have no packing group in UN Model Regs / ADR / 49 CFR) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1845` | `packing_group: "III"` | **`"N/A"`** (dry ice has no packing group in UN Model Regs / ADR / 49 CFR) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN3334`, `UN3335` | `packing_group: "III"` | **`"N/A"`** in 49 CFR / UN Model Regs (note: IATA DGR assigns PG III for air transport only) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1300`, `UN1863` | `packing_group: "III"` | Multi-PG entries: **PG I, II, or III** depending on flash/boiling point (and `UN1300` PG I has `exc = None`) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN2031` | `proper_shipping_name: "Nitric acid (>70%)"`, `packing_group: "I"`, `subsidiary_risks: ["5.1"]` | Covers **both PG I (>70%, sub `5.1`) and PG II (≤70%: 65%–70% has sub `5.1`, ≤65% has no sub `5.1`)** — entry omits PG II variants | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1120`, `UN1170`, `UN1274`, `UN1307`, `UN1789`, `UN1824`, `UN1851`, `UN1999`, `UN2206` | Single `packing_group: "II"` | All 9 span **PG II and PG III** (several note this in prose, others like `UN1120`, `UN1170`, `UN1274`, `UN1999`, `UN1851`, `UN2206` do not) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |

### 3.4 Invalid `limited_quantity: true` flags, outdated PSNs, ADR 2025 updates, and wrong numerical thresholds

| UN Number(s) | Value in repo | Correct value | Source URL | Date read |
| --- | --- | --- | --- | --- |
| `UN1133`, `UN1139`, `UN1210`, `UN1263`, `UN1268`, `UN1866`, `UN1987`, `UN1993` | `packing_group: "I"` **and** `limited_quantity: true` | **Contradictory / non-compliant for PG I**: under UN Model Regs / ADR 2025, **PG I flammable liquids have `LQ = 0`** (only PG II & III qualify for Limited Quantities; for `UN1987` PG I, 49 CFR col. 8A is `4b` only, not `150`) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN1011`, `UN1072`, `UN1075`, `UN1077` | `limited_quantity: true` | Under **ADR 2025 / UN Model Regs** (Table A col. 7a), Class 2.1 flammable gases (`UN1011`, `UN1075`, `UN1077`) and Class 2.2+5.1 oxidizing gas (`UN1072`) have **`LQ = 0`** (`limited_quantity: false`). *(49 CFR §173.306 provides US domestic consumer exceptions only — secondary ADR 2025 references checked because `unece.org` returned 403.)* | Secondary ADR 2025 Table A references (`unece.org` 403); compared with `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN0337` | `limited_quantity: true` | `exc: "None"` in 49 CFR (no LQ in US domestic rules; ADR 2025 col. 7a allows `5 kg` under SP 364) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN3496` | `limited_quantity: true` | Regulated **only for sea transport (IMDG Code)**; not subject to ADR or IATA DGR, and col. 8A is blank in 49 CFR | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN3268` | `proper_shipping_name: "Air bag inflators or Air bag modules or Seat-belt pretensioners"` | **Retired PSN**: renamed to **`Safety devices, electrically initiated`** (UN Model Regs 18th rev / ADR 2015) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN2590` | `proper_shipping_name: "White asbestos (chrysotile)"` | Renamed to **`Asbestos, chrysotile`** | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN3171` (and missing `UN3556`, `UN3557`, `UN3558`) | `special_provisions: "Electric vehicles, wheelchairs, forklifts."` | Under **ADR 2025 / UN Model Regs Rev. 23–24 (effective 1 Jan 2025)**, lithium-ion, lithium-metal, and sodium-ion battery-powered vehicles moved to **`UN3556`**, **`UN3557`**, and **`UN3558`**; `UN3171` is narrowed to wet-battery / metallic-sodium / sodium-alloy vehicles and equipment *(secondary ADR 2025 references; `unece.org` returned 403; US 49 CFR has not yet harmonized `UN3556`–`UN3558`)* | Secondary ADR 2025 references (`unece.org` 403) | `2026-12-21` |
| `UN3480` | `special_provisions: "Section II: ≤100Wh per cell. SP 188, 230, 310."` | **5× error on cell limit**: UN Special Provision 188 limits are **≤20 Wh per cell** and **≤100 Wh per battery** (NOT `≤100Wh per cell`). Also, **IATA DGR eliminated Section II** for standalone `UN3480` (and `UN3090`) batteries on 1 April 2022 *(secondary ADR 2025 / SP 188 references)* | Secondary ADR 2025 / SP 188 references (`unece.org` 403) | `2026-12-21` |
| `UN3499` | `special_provisions: "Energy storage capacitors >10Wh."` | **Wrong scope threshold**: PSN scope is energy storage capacity **greater than `0.3 Wh`** (not `>10 Wh`; SP 361 gives conditional exemptions up to 10 Wh when uncharged/short-circuited) | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` | `2026-12-21` |
| `UN2807` | `class: "9"`, `labels: ["9"]` | Air-transport-only entry (ICAO TI / IATA DGR PI 953); **not subject to ADR** and not listed in 49 CFR § 172.101 HMT | `https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?chapter=I&subchapter=C&part=172&section=172.101` & secondary ADR 2025 references | `2026-12-21` |

---

## 4. `incoterms-explain-incoterms`

- **File / symbol:** [apps/api/src/capabilities/incoterms-explain.ts](apps/api/src/capabilities/incoterms-explain.ts) (`INCOTERMS`, 11 rules)
- **Recheck against:** ICC (`iccwbo.org`)
- **Primary sources read (`2026-12-21`):**
  - ICC Incoterms® rules portal: `https://iccwbo.org/business-solutions/incoterms-rules/`
  - US International Trade Administration official guide: `https://www.trade.gov/know-your-incoterms`
- **Access caveat:** The full official text of *Incoterms® 2020* (ICC Publication No. 723E) is a paid copyrighted book and is not published verbatim on `iccwbo.org`. The structural rules (all 11 codes, full names, transport-mode classification `7 any` / `4 sea_and_inland_waterway_only`, `DPU` replacing `DAT`, `CIP` ICC(A) vs `CIF` ICC(C) insurance distinction, and buyer unloading under `DDP`) are **confirmed accurate**. Specific legal/descriptive inaccuracies and Incoterms® 2020 omissions:

| Rule | Field / line | Value in repo | Correct / official rule | Source URL | Date read |
| --- | --- | --- | --- | --- | --- |
| `CPT`, `CIP`, `CFR`, `CIF` | `seller_obligations` (lines 102, 139, 357, 394) & `cost_transfer_point` | `"Bear all costs until goods reach the named destination"` / `"Bear costs until goods arrive at the named destination port"` | Overstates seller's cost obligation under C-rules (A9/B9): delivery occurs at **origin**; seller contracts and pays for **main carriage** (and minimum insurance under CIP/CIF) to the named destination/port, **not all costs until arrival** (post-delivery transit costs outside the carriage contract, e.g. unforeseen transit delays or separate unloading charges, fall on the buyer) | `https://iccwbo.org/business-solutions/incoterms-rules/` & `https://www.trade.gov/know-your-incoterms` | `2026-12-21` |
| `FCA` | `seller_obligations` (lines 60–68) | Omits non-premises delivery mechanics and the Incoterms® 2020 on-board bill of lading option | Under Incoterms® 2020 **FCA**: (1) when delivery is at a named place *other* than seller's premises, seller delivers on its own transport **ready for unloading** (buyer unloads); (2) **A6/B6** introduces the option for parties to agree that the buyer instructs its carrier to issue an **on-board bill of lading** to the seller after loading | `https://iccwbo.org/business-solutions/incoterms-rules/` & `https://www.trade.gov/know-your-incoterms` | `2026-12-21` |
| `FOB` | `seller_obligations` (line 321) | `"Provide proof of delivery on board (e.g. on-board bill of lading)"` | Under FOB (A6), the seller provides the **usual proof of delivery** (e.g. mate's receipt); because the *buyer* contracts for carriage, the seller only assists the buyer (at buyer's risk and cost) in obtaining a transport document such as an on-board bill of lading | `https://www.trade.gov/know-your-incoterms` (moderate confidence; exact A6 text is in paid ICC Pub. 723E) | `2026-12-21` |
| `CIP`, `CIF` | `seller_obligations` (lines 136, 392) | `"Obtain insurance at minimum Institute Cargo Clauses (A)"` / `"(C)"` | Correct on clauses, but omits the Incoterms® 2020 A5 minimum coverage amount: **at least 110% of the contract price** in the currency of the contract | `https://iccwbo.org/business-solutions/incoterms-rules/` (moderate confidence; exact A5 text is in paid ICC Pub. 723E) | `2026-12-21` |
| `DDP` | `risk_transfer_point` (line 262) | `"When goods are placed at buyer's disposal at the named destination"` | Omits **"on the arriving means of transport ready for unloading"** (unlike `DAP` line 188, which states it accurately; under DDP, buyer unloads unless agreed otherwise) | `https://iccwbo.org/business-solutions/incoterms-rules/` & `https://www.trade.gov/know-your-incoterms` | `2026-12-21` |
| `FAS` | `seller_obligations` (line 286) | `"Provide commercial invoice and assist with export documentation"` | Contradicts line 283 (`"Clear goods for export"`): under FAS (A7), export clearance is the seller's **obligation**, not merely assistance | `https://www.trade.gov/know-your-incoterms` | `2026-12-21` |
| `FCA`, `DAP`, `DPU`, `DDP` | `description` / obligations | Omits own-means-of-transport rule | A key Incoterms® 2020 change explicitly permits carriage using the buyer's (FCA) or seller's (DAP, DPU, DDP) **own means of transport**, without hiring a third-party carrier | `https://iccwbo.org/business-solutions/incoterms-rules/` | `2026-12-21` |

---

## 5. `license-compatibility-check-licenses`

- **File / symbol:** [apps/api/src/capabilities/license-compatibility-check.ts](apps/api/src/capabilities/license-compatibility-check.ts) (`LICENSES`, 27 entries; `ALIASES`, 34 entries)
- **Recheck against:** SPDX License List; OSI approved licences
- **Primary sources read (`2026-12-21`):**
  - Official SPDX License List v3.29.0 (`releaseDate: 2026-09-16`, 740 licenses): `https://spdx.org/licenses/licenses.json`
  - Official SPDX `license-list-data` (`releaseDate: 2026-11-25`, 745 licenses) + individual license texts (`json/details/<id>.json`): `https://raw.githubusercontent.com/spdx/license-list-data/main/json/licenses.json`

| License / Alias | Field | Value in repo | Correct value | Source URL | Date read |
| --- | --- | --- | --- | --- | --- |
| `BlueOak-1.0.0` | `osiApproved` | `false` | **`true`** (`isOsiApproved: true` in SPDX v3.29.0; approved by OSI in March 2019) | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |
| `BSL-1.1` | SPDX identifier & `ALIASES["bsl"]` | Listed as SPDX ID `BSL-1.1` (`type: "proprietary"`, `osiApproved: false`) and `"bsl": "BSL-1.1"` | **`BSL-1.1` does NOT exist in SPDX.** Business Source License 1.1 is **`BUSL-1.1`** (already on line 54). In SPDX, **`BSL-1.0`** is the **Boost Software License 1.0** (`permissive`, `isOsiApproved: true`). Mapping `"bsl"` → `"BSL-1.1"` misclassifies Boost-licensed code as proprietary. | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |
| `LGPL-3.0-only`, `LGPL-3.0-or-later` | `patentGrant` | `false` | **`true`** — LGPL-3.0 incorporates GNU GPL-3.0 by reference, including Section 11 explicit patent license grant | `https://raw.githubusercontent.com/spdx/license-list-data/main/json/details/LGPL-3.0-only.json` | `2026-12-21` |
| `CDDL-1.0` | `patentGrant` | `false` | **`true`** — Sections 2.1(b) and 2.2(b) explicitly grant a license under Patent Claims | `https://raw.githubusercontent.com/spdx/license-list-data/main/json/details/CDDL-1.0.json` | `2026-12-21` |
| `SSPL-1.0` | `patentGrant` | `false` | **`true`** — Section 11 ("Patents") explicitly grants a patent license (inherited from AGPL-3.0) | `https://raw.githubusercontent.com/spdx/license-list-data/main/json/details/SSPL-1.0.json` | `2026-12-21` |
| `Elastic-2.0` | `patentGrant` | `false` | **`true`** — explicit "Patents" clause (*"The licensor grants you a license, under any patent claims the licensor can license..."*) | `https://raw.githubusercontent.com/spdx/license-list-data/main/json/details/Elastic-2.0.json` | `2026-12-21` |
| `GPL-2.0-only`, `GPL-2.0-or-later`, `GPL-3.0-only`, `GPL-3.0-or-later` | `saasOk` (used on line 263) | `false` | **`true`** (network/SaaS use without distribution does not trigger GPL-2.0 or GPL-3.0 copyleft; only AGPL-3.0 Section 13 does). The `false` flag contradicts the file's own `checkCompatibility` on lines 141–143, which returns top-level `compatible: true` with a warning while marking each GPL entry `compatible_with_use_case: false`. | `https://raw.githubusercontent.com/spdx/license-list-data/main/json/details/GPL-3.0-only.json` | `2026-12-21` |
| `GPL-*`, `AGPL-*` | `commercialOk` | `false` | All OSI-approved / FSF-free licenses permit commercial use (the restriction is on **closed-source proprietary distribution**, not commercial use; line 117's conflict reason states this nuance, while the boolean `commercialOk: false` overstates it) | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |
| `ALIASES`: `"bsd"`, `"lgpl"`, `"public domain"` | Alias target | `"bsd": "BSD-2-Clause"`, `"lgpl": "LGPL-3.0-only"`, `"public domain": "Unlicense"` | Ambiguous guesses: `"bsd"` could be `BSD-2-Clause` or `BSD-3-Clause`; `"lgpl"` could be `LGPL-2.1` or `LGPL-3.0` (`-only` or `-or-later`); `"public domain"` is not equivalent to the SPDX `Unlicense` | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |

*(Verified accurate in `LICENSES`: all other 25 SPDX identifiers exist and are non-deprecated in SPDX v3.29.0; `osiApproved` matches SPDX for all other 25 entries, including `Unlicense: true`, `CC0-1.0: false`, `0BSD: true`, `SSPL-1.0: false`, `BUSL-1.1: false`, `Elastic-2.0: false`.)*

---

## 6. `package-security-audit-copyleft-licenses`

- **File / symbol:** [apps/api/src/capabilities/package-security-audit.ts](apps/api/src/capabilities/package-security-audit.ts) (`COPYLEFT_LICENSES` line 14, output logic lines 173–179)
- **Recheck against:** SPDX License List
- **Primary sources read (`2026-12-21`):**
  - Official SPDX License List v3.29.0: `https://spdx.org/licenses/licenses.json`
  - Official SPDX `license-list-data` (`2026-11-25`): `https://raw.githubusercontent.com/spdx/license-list-data/main/json/licenses.json`

| Item | Value in repo | Correct value | Source URL | Date read |
| --- | --- | --- | --- | --- |
| **OSI approval logic (line 176)** | `is_osi_approved: !COPYLEFT_LICENSES.has(license)` | **Completely inverted / wrong rule.** All 10 identifiers in `COPYLEFT_LICENSES` (`GPL-2.0`, `GPL-3.0`, `AGPL-3.0`, `LGPL-2.1`, `LGPL-3.0` and their `-only` forms) have **`isOsiApproved: true`** in SPDX v3.29.0, so every copyleft package is falsely reported `is_osi_approved: false`. Conversely, every non-OSI license not in the set (`SSPL-1.0`, `BUSL-1.1`, `Elastic-2.0`, `CC0-1.0`, `UNLICENSED`, `WTFPL`, `NOASSERTION`) is falsely reported `is_osi_approved: true`. | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |
| **Deprecated SPDX IDs (5 of 10 entries)** | `"GPL-2.0"`, `"GPL-3.0"`, `"AGPL-3.0"`, `"LGPL-2.1"`, `"LGPL-3.0"` | All 5 have **`isDeprecatedLicenseId: true`** in SPDX (superseded by `-only` / `-or-later` identifiers). Retaining them for legacy package metadata is reasonable only alongside current IDs. | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |
| **Missing `-or-later` & v1/v2 GNU copyleft IDs** | Absent from `COPYLEFT_LICENSES` | Missing `GPL-2.0-or-later`, `GPL-3.0-or-later`, `AGPL-3.0-or-later`, `LGPL-2.1-or-later`, `LGPL-3.0-or-later` (plus `GPL-1.0-only`/`-or-later`, `LGPL-2.0-only`/`-or-later`, `AGPL-1.0-only`/`-or-later`). Packages declaring `GPL-3.0-or-later` or `AGPL-3.0-or-later` currently get `is_copyleft: false` and no risk penalty. | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |
| **Missing non-GNU SPDX copyleft IDs** | Absent from `COPYLEFT_LICENSES` | Missing widely used weak/strong/network copyleft SPDX IDs including `MPL-2.0`, `EPL-1.0`, `EPL-2.0`, `CDDL-1.0`, `CDDL-1.1`, `EUPL-1.1`, `EUPL-1.2`, `OSL-3.0`, `CPL-1.0`, `CC-BY-SA-4.0`, and `SSPL-1.0` *(note: `license-compatibility-check.ts` in this repo marks `MPL-2.0`, `EPL-2.0`, `CDDL-1.0`, and `SSPL-1.0` as `copyleft: true`, so the two tools disagree).* | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |
| **SPDX compound expressions** | Exact `Set.has(license)` lookup only | Fails to match valid SPDX license expressions returned by `deps.dev` / npm / PyPI (e.g., `GPL-3.0-only WITH Classpath-exception-2.0`, `(MIT OR GPL-3.0-only)`). | `https://spdx.org/licenses/licenses.json` | `2026-12-21` |

---

## 7. `uk-cop-check-cop-code-to-status`

- **File / symbol:** [apps/api/src/capabilities/uk-cop-check.ts](apps/api/src/capabilities/uk-cop-check.ts) (`COP_CODE_TO_STATUS` lines 47–62; HTTP 400 handling line 142)
- **Recheck against:** Pay.UK CoP standards / vendor API docs (eSortcode)
- **Primary source read (`2026-12-21`):** eSortcode Developer Guide (`https://esortcode.com/developer-guide`, CoP/PNV Response Codes table for `GET https://wsp.esortcode.com/uk/v1/cop`).

All **14** eSortcode response code names in `COP_CODE_TO_STATUS` match the live eSortcode Developer Guide verbatim. However, **2 high-impact verdict mappings contradict eSortcode's own documented Action guidance and Pay.UK CoP rules**, and 3 additional edge cases warrant attention:

| Code / Case | Value in repo | Official eSortcode description & Action / Pay.UK CoP meaning | Source URL | Date read |
| --- | --- | --- | --- | --- |
| `BUSINESS_ACCOUNT_NAME_MATCHED` | `"match"` | *"The account name matches, **but the account is a business account (while a personal account was expected)**. **Action: Confirm with the payer before proceeding.**"* Under both eSortcode's Action guidance (and the comment on lines 43–44: `CONFIRM/CORRECT → close_match`) and Pay.UK CoP (`BANM`), this is an account-type mismatch requiring confirmation — should map to **`"close_match"`**, not `"match"`. | `https://esortcode.com/developer-guide` | `2026-12-21` |
| `PERSONAL_ACCOUNT_NAME_MATCHED` | `"match"` | *"The account name matches, **but the account is a personal account (while a business account was expected)**. **Action: Confirm with the payer before proceeding.**"* Under Pay.UK CoP (`PANM`), paying a purported business invoice into a personal account is a key APP-fraud warning — should map to **`"close_match"`**, not `"match"`. | `https://esortcode.com/developer-guide` | `2026-12-21` |
| `ACCOUNT_SWITCHED` | `"cannot_be_checked"` | *"The account has been switched using CASS. **Action: Ask the payer for the new account details.**"* The bank answered and confirmed the account was switched away; grouping it under `cannot_be_checked` loses the distinction from a non-responsive bank (`NO_RESPONSE`). | `https://esortcode.com/developer-guide` | `2026-12-21` |
| `SECONDARY_ACCOUNT_ID_NOT_FOUND` | `"cannot_be_checked"` | *"The provided secondaryAccountId is not valid. **Action: Check account details and submit a new name check request.**"* Under Pay.UK CoP (`SCNF`), the secondary reference (e.g. roll number) did not match, rather than the bank being unable to check. | `https://esortcode.com/developer-guide` | `2026-12-21` |
| HTTP 400 error path (line 142) | Returns `match_status: "no_match"` | eSortcode documents `400 Bad Request` as *"Invalid parameters, unsupported test outcome"* — returning `"no_match"` conflates a malformed request with a bank-verified name mismatch. | `https://esortcode.com/developer-guide` | `2026-12-21` |

---

## 8. `risk-narrative-generate-non-active-registry-statuses`

- **File / symbol:** [apps/api/src/capabilities/risk-narrative-generate.ts](apps/api/src/capabilities/risk-narrative-generate.ts) (`NON_ACTIVE_REGISTRY_STATUSES` lines 91–178, `REGISTRY_STATUS_PHRASES` lines 192–214)
- **Recheck against:** Each national business register's status codelist (and internal executor mappings)
- **Primary sources read (`2026-12-21`):**
  - UK Companies House official API enumerations: `https://raw.githubusercontent.com/companieshouse/api-enumerations/master/constants.yml`
  - Irish CRO official company statuses: `https://services.cro.ie/companystatuses.aspx/1000`
  - Swiss Zefix v3 OpenAPI specification: `https://www.zefix.admin.ch/ZefixPublicREST/v3/api-docs`
  - Canada Corporations Canada search tips: `https://ised-isde.canada.ca/site/corporations-canada/en/search-tips`
  - Australia ABR Lookup FAQ: `https://abr.business.gov.au/FAQ/ABNLookup`
  - Plus cross-check of all 37 `*-company-data.ts` executors in `apps/api/src/capabilities/`.

### 8.1 Confirmed matches against official national register codelists

- **`swiss-company-data`**: `["CANCELLED", "BEING_CANCELLED"]` matches Zefix v3 OpenAPI `enum: ["ACTIVE", "CANCELLED", "BEING_CANCELLED"]` verbatim (`2026-12-21`).
- **`au-company-data`**: `["Cancelled"]` matches ABR Lookup (`Active` / `Cancelled`) (`2026-12-21`).
- **`brazilian-company-data`**: `["BAIXADA", "INAPTA", "SUSPENSA", "NULA"]` matches all four non-active CNPJ cadastral statuses in Receita Federal IN RFB nº 2.119/2022 art. 9 (verified via secondary Brazilian legal text on `2026-12-21`).
- **`norwegian-company-data`**: `["deleted", "bankrupt", "compulsory_dissolution", "dissolving"]` matches all 4 non-active strings emitted by `norwegian-company-data.ts` (note: comment line reference `:120-124` has drifted to `:102-106`).

### 8.2 Verified gaps and differences

| Capability key | Value in repo (`NON_ACTIVE_REGISTRY_STATUSES`) | Missing / mismatched value(s) | Source URL | Date read |
| --- | --- | --- | --- | --- |
| `uk-company-data` | `["dissolved", "in_liquidation", "receivership", "closed", "voluntary_arrangement", "insolvency", "administration"]` | Missing **`"removed"`**. Companies House official `company_status` enum includes `'removed': "Removed"` (e.g., Register of Overseas Entities removed entities); `uk-company-data.ts` does not remap `"removed"` in `statusMap`, so `"removed"` passes through raw and is NOT flagged as non-active. | `https://raw.githubusercontent.com/companieshouse/api-enumerations/master/constants.yml` | `2026-12-21` |
| `belgian-company-data` | `["inactive"]` | Missing **`"stopped"`** (and KBO codes `ST` / `AF` / `AN`). `belgian-company-data.ts:120` passes CBEAPI `company.status` straight through (`company.status ?? "active"`); CBEAPI / KBO-BCE uses `"stopped"` (*Stopgezet* / `ST`), `"closed"` (`AF`), and `"cancelled"` (`AN`), not `"inactive"`. *(Also note: KBO keeps `status: "active"` during bankruptcy/judicial reorganization, which is carried in `juridicalSituationCode`, not `status`.)* | `apps/api/src/capabilities/belgian-company-data.ts` + secondary KBO-BCE / CBEAPI docs | `2026-12-21` |
| `lithuanian-company-data` | `["Išregistruotas"]` | Missing **8 active distress/winding-up/bankruptcy statuses** passed through raw by `lithuanian-company-data.ts:231` when `isreg_data` is null (all present in the repo's own `STATUSAS_SNAPSHOT` from `data.gov.lt`): **`"Bankrutuojantis"`** (Going bankrupt), **`"Bankrutavęs"`** (Bankrupt), **`"Likviduojamas"`** (Under liquidation), **`"Inicijuojamas likvidavimas"`** (Liquidation being initiated), **`"Likviduotas"`** (Liquidated), **`"Restruktūrizuojamas"`** (Under restructuring), **`"Reorganizuojamas"`** (Under reorganization), **`"Nepersiregistravęs"`** (Not reregistered). *(Note: `lithuanian-company-data` is currently deactivated, `active: false`.)* | `apps/api/src/capabilities/lithuanian-company-data.ts` & `apps/api/src/capabilities/lib/lithuanian-classifiers.ts` | `2026-12-21` |
| `canadian-company-data` | `["Dissolved", "Inactive - Amalgamated", "Inactive - Discontinued"]` | Missing the **3 pending-termination statuses** documented by Corporations Canada: **`"Active - Intent to dissolve filed"`**, **`"Active - Dissolution pending (non-compliance)"`**, and **`"Active - Discontinuance pending"`** (inconsistent with `irish-company-data`, which explicitly flags `Strike Off Listed` as a high-severity pending notice). | `https://ised-isde.canada.ca/site/corporations-canada/en/search-tips` | `2026-12-21` |
| `irish-company-data` | 23 CRO non-active statuses | Missing CRO code `1166`: **`"Conv. to IndProvSoc"`** (Converted to Industrial and Provident Society — no longer a Companies Act company). All other 23 non-active CRO statuses match `services.cro.ie` verbatim. | `https://services.cro.ie/companystatuses.aspx/1000` | `2026-12-21` |
| `estonian-company-data` | `["in_liquidation", "deleted", "in_bankruptcy"]` | Matches `estonian-company-data.ts`'s `statusMap` (`L`, `K`, `N`), but `estonian-company-data.ts:267` passes unmapped RIK `EVSTAATUSED` codes (such as `S` reorganization/*sanatsioonis* or `P` pending) through raw without matching `NON_ACTIVE_REGISTRY_STATUSES`. | `apps/api/src/capabilities/estonian-company-data.ts` + secondary RIK `EVSTAATUSED` docs | `2026-12-21` |
| `greek-company-data` | `["inactive", "bankrupt", "liquidation", "dissolved"]` | `greek-company-data.ts:165` passes unmapped Greek GEMI `status.descr` strings through raw (e.g., suspended registration / rehabilitation), which will not match the English list. | `apps/api/src/capabilities/greek-company-data.ts` | `2026-12-21` |
| `us-company-data` | *(Not present in `NON_ACTIVE_REGISTRY_STATUSES`)* | One of 2 `*-company-data` capabilities absent (the other, `slovenian-company-data`, is explicitly noted as having no status field). `us-company-data.ts:190` only emits `"active"` or `"unknown"` because SEC EDGAR does not provide corporate dissolution status. | `apps/api/src/capabilities/us-company-data.ts` | `2026-12-21` |

*(Unverified live upstream codelists: `singapore-company-data` `data.gov.sg` SQL aggregation endpoint returned HTTP 404 on `2026-12-21`, so distinct live `uen_status_desc` values beyond the comment's `Registered`/`Deregistered` were not re-enumerated; `japanese-company-data` NTA closure reasons, `polish-company-data` KRS, `cz-company-data` ARES, `finnish-company-data` PRH, and Openapi.com-backed countries were verified against executor normalization code only.)*

---

## 9. `aml-risk-score-secrecy-jurisdictions`

- **File / symbol:** [apps/api/src/capabilities/aml-risk-score.ts](apps/api/src/capabilities/aml-risk-score.ts) (`SECRECY_JURISDICTIONS` lines 95–98 — 15 ISO alpha-2 codes: `KY`, `VG`, `BM`, `JE`, `GG`, `IM`, `LI`, `MC`, `PA`, `BZ`, `SC`, `MH`, `WS`, `VU`, `TC`)
- **Recheck against:** EU Council list of non-cooperative jurisdictions (Annex I), or Tax Justice Network FSI
- **Primary source read (`2026-12-21`):**
  - **Council conclusions on the revised EU list of non-cooperative jurisdictions for tax purposes** (adopted 9 October 2026; published in Official Journal `OJ C, C/2026/5413, 16.10.2026`): `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` *(Note: `consilium.europa.eu` returned HTTP 403; EUR-Lex Official Journal is the authoritative primary legal text.)*
  - **Tax Justice Network Financial Secrecy Index (FSI)**: secondary search summary for `fsi.taxjustice.net` top-10 ranking (read `2026-12-21`).

The code comments explicitly acknowledge that `SECRECY_JURISDICTIONS` is *"Strale's own selection, not taken from a published list; it carries no source or as-of date."* Comparing it against the two named official benchmarks:

### 9.1 Exact diff vs EU Council list of non-cooperative jurisdictions for tax purposes — Annex I (`OJ C/2026/5413`, 16 October 2026)

EU Council Annex I contains exactly **8 jurisdictions**: American Samoa (`AS`), Anguilla (`AI`), Guam (`GU`), Palau (`PW`), Russian Federation (`RU`), Turks and Caicos Islands (`TC`), US Virgin Islands (`VI`), and Vanuatu (`VU`).

| Difference category | Code | Jurisdiction | Value in repo | Status on EU Council Annex I (`OJ C/2026/5413`) | Source URL | Date read |
| --- | --- | --- | --- | --- | --- | --- |
| **Missing from repo (6)** | `AS` | American Samoa | Absent | **Listed on Annex I** (item 1) | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **Missing from repo (6)** | `AI` | Anguilla | Absent | **Listed on Annex I** (item 2) | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **Missing from repo (6)** | `GU` | Guam | Absent | **Listed on Annex I** (item 3) | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **Missing from repo (6)** | `PW` | Palau | Absent | **Listed on Annex I** (item 4) | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **Missing from repo (6)** | `RU` | Russian Federation | Absent *(in `EU_HIGH_RISK`, not `SECRECY_JURISDICTIONS`)* | **Listed on Annex I** (item 5) | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **Missing from repo (6)** | `VI` | US Virgin Islands | Absent | **Listed on Annex I** (item 7) | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `KY` | Cayman Islands | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `VG` | British Virgin Islands | Present (+10 pts) | **Not on Annex I** *(on FATF grey list / EU AML high-risk list)* | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `BM` | Bermuda | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `JE` | Jersey | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `GG` | Guernsey | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `IM` | Isle of Man | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `LI` | Liechtenstein | Present (+10 pts) | **Not on Annex I** *(EEA member state)* | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `MC` | Monaco | Present (+10 pts) | **Not on Annex I** *(removed from FATF grey list Oct 2026; still on EU AML list as of Jan 2026)* | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `PA` | Panama | Present (+10 pts) | **Not on Annex I** *(removed 9 October 2026; moved to Annex II)* | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `BZ` | Belize | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `SC` | Seychelles | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `MH` | Marshall Islands | Present (+10 pts) | **Not on Annex I** | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |
| **In repo, NOT on Annex I (13)** | `WS` | Samoa | Present (+10 pts) | **Not on Annex I** *(removed 17 February 2026)* | `https://eur-lex.europa.eu/eli/C/2026/5413/oj/eng` | `2026-12-21` |

Only **`TC`** (Turks and Caicos Islands, item 6) and **`VU`** (Vanuatu, item 8) appear in both `SECRECY_JURISDICTIONS` and EU Council Annex I.

### 9.2 Comparison vs Tax Justice Network Financial Secrecy Index (FSI)

`SECRECY_JURISDICTIONS` does not correspond to the TJN Financial Secrecy Index either: only 1 of TJN FSI's top 10 jurisdictions (`GG` Guernsey) is present, while the top 9 (`US`, `CH`, `SG`, `HK`, `AE`, `DE`, `LU`, `NL`, `JP`) are all absent. Replacing `SECRECY_JURISDICTIONS` with the EU Council Annex I list (`OJ C/2026/5413`, reviewed every February and October) would give the factor an objective, legally defensible primary source.
