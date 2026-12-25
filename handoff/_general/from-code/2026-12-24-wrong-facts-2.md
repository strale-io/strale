Intent: six tools built on tables or estimates give sourced figures, name what they measured, and return null for what is not known.

| Tool | Corrected |
|---|---|
| `token-count` | Uses the price table of `llm-cost-calculate`; its own table is gone. A model outside the table gets a token count, with null for cost and context window. Claude 5.1 to 5.6 were added to the shared table, and a Claude version can be written with a dot in both tools. Claude is counted at 2.5 characters per token from 4.7 on and 3.5 before, both from Anthropic's documentation. |
| `port-lookup` | Eleven codes corrected, and Yantian separated from Shenzhen. Terminals (Ambarlı, Khalifa, Cat Lai, Nansha, Cristóbal) have their own codes and their cities a row each; Itajaí and Navegantes are two ports. A country named in full gives that country only. Finds names without accents, codes with a space and "Port of Hamburg, Germany". Two letters are read as a country code. A port that is not in the list is refused, unbilled. |
| `marketplace-fee-calculate` | eBay's current rates by category and price step, found by the names in eBay's own fee table. `rate_basis` says when a general rate was used, and `fees_checked_on` is null for Amazon and Etsy. Other currencies than USD are refused, unbilled. |
| `website-carbon-estimate` | Sustainable Web Design Model v4 with its own rating scale. Says that only the HTML document is measured. `cleaner_than_percent` had no source and is null. |
| `country-trade-data` | When the year asked for has no World Bank totals, the newest of the five years before it is used and named. `totals_year` is null when no totals are given. The trading partners had no usable source, so `top_partners` is always empty. The product figures are called rough estimates without a recorded source. |
| `email-reputation-score` | Shares the disposable-domain list of `email-validate`, subdomains included. A null MX or a domain that does not exist cannot receive mail; without MX records the domain's own address counts (RFC 7505, RFC 5321 section 5.1). Providers are not ranked, and domain age is no longer mentioned. |

Sources are named next to each table and in `config/reference-data.yaml`.

## Open

- **UN/LOCODE.** UNECE's site is behind a browser check, and no licence for the code list was found, so the list was not imported. Someone has to read the terms before it can replace the built-in table.
- **Chinese port codes.** Shanghai, Shenzhen, Ningbo, Qingdao, Tianjin, Dalian and Xiamen keep the older codes (such as CNSHA), and the tool says so. Whether to move to the seaport codes (such as CNSGH) is a product choice.
- **Port rows without a port in the mirror.** Tanjung Priok (IDTPP) is listed there for road only and Vienna (ATVIE) without a port function. No other code was found, so both stay.
- **llm-cost-calculate** still estimates tokens from a text at 4 characters each for every model. `token-count` does not.
- **Amazon and Etsy fees.** amazon.com is on the blocklist and Etsy's fee page answers 403. A person has to read both.
- **Haiku 5.5** is not in the price table: its price depends on the length of the prompt, and the table holds one price per model.
- **website-carbon-estimate** would need a browser to weigh a whole page. That costs more per call.
- **Products in country-trade-data** still have no source. UN Comtrade could replace them, if its terms allow it.
- **Disposable domains.** The shared list is from 2026-04-11, and the community list has more than doubled since.

`shipping-cost-estimate` is not part of this change; see PR 1351. The rows to correct in `container-track` are in the note of PR 1349.

After the merge: manifest texts reach the database at boot, but test inputs and expected values do not. Run the `onboard-capability` workflow for `port-lookup`, whose test input changed, and for `country-trade-data`, whose checks on `totals_year` are now `common`. The other four kept theirs.
