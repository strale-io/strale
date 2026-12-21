Intent: fix verified reference-data defects (OSI flag, dangerous-goods table, UK registry status, invoice customer particulars, dead root scripts).

Sources read 2026-12-21: eCFR 49 CFR 172.101 + 173.150 (as of 2026-12-17); SPDX licenses.json (v4103e93); Companies House api-enumerations constants.yml; Directive 2006/112/EC Art. 226 via publications.europa.eu CELEX 32006L0112 (EUR-Lex returned an empty 202).

Done: package-security-audit OSI flag from SPDX (lib/spdx-osi.ts, null when unknown) + -or-later copyleft ids; dangerous-goods entries UN0012/0005, 1050, 1448, 1490, 2789/2790, 3101, 1613, 1845, 3499, 3268, 2590, 1987 + manifest limitation; UK "removed" status; invoice-validate buyer_name/buyer_address required; root db:* scripts removed (apps/api has none, only drizzle.config.ts).

Skipped / open: PG-I flammable LQ flags other than UN1987 stay (eCFR 173.150(b)(1) allows PG I inner packagings up to 0.5 L where the table cites 150; ADR not read). Canada pending statuses and Belgium statuses unverifiable (ised-isde.canada.ca connection reset; CBEAPI values not public). Not fixed, found while comparing: UN1300/UN1863 PG (repo III, eCFR PG I), UN3373 label, UN2908/10/11 labels, UN3480 wording, ERG numbers unverified, UN3171 ADR split.

Source URLs: eCFR https://www.ecfr.gov/api/versioner/v1/full/2026-12-17/title-49.xml?section=172.101 (and 173.150); https://raw.githubusercontent.com/spdx/license-list-data/main/json/licenses.json; https://raw.githubusercontent.com/companieshouse/api-enumerations/master/constants.yml; https://publications.europa.eu/resource/celex/32006L0112.

ERG guide numbers: UN0012 114, UN0005 112, UN1448 141, UN1050 125, UN2790 153, UN2789 132 are not taken from the eCFR (it carries no ERG numbers) and have not been checked against any ERG edition.
