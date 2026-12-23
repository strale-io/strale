Intent: build official-economic-indicators (€0.03), headline economic figures for the UK, Canada and the US read straight from their official publishers, with the exact series, unit, period, seasonal adjustment and source beside each value.

## What is here

- Ten fixed series. GB: inflation, unemployment, gdp_growth, public_debt. CA: inflation, unemployment, gdp_growth, policy_rate. US: public_debt, average_debt_interest_rate. Any other pair is refused, unbilled, with the list of what there is.
- `periods` (1 to 60, default 12) and `up_to` (a month, quarter or day) give recent or past values.
- Stale data shows: `period_end`, `released_on`, `days_since_period_end`, and `older_than_expected` when a newer figure should be out by now. At twice the normal wait the call fails unbilled (`stale_data`). `newer_period_without_figure` and `note` say when the newest listed period is blank.
- `country` also takes three-letter codes and names, `country_code` works as an alias, and `indicator` takes spaces, hyphens and `CPI`. A future `up_to` is refused, unbilled.
- No startup block. Onboarding is started by hand; after that the daily promotion job lists the tool once it has a green week.

## Conditions to keep

- **Canada's statistics agency:** its licence lets us sell the figures but bars its name and web address from anything about our product. Its name appears only in `source_notice`, in the licence's own wording. Do not add it to the description, website, listings or packages. A test checks the manifest and the answers.
- **Bank of Canada:** buyers must be told before paying that the data comes from bankofcanada.ca and is free there. The description says so, and it is the text every sales channel shows. Do not shorten it away.
- **Left out:** Bank of Canada bond yields (marked proprietary to CanDeal) and exchange rates (a commercial supplier); US Treasury auction yields (the feed's newest row was from 30 October 2026).

## Known inputs to try after launch

| Input | Expect |
|---|---|
| `{"country":"CA","indicator":"policy_rate","periods":2,"up_to":"2024-07-25"}` | 4.5, then 4.75 for 2024-07-24 |
| `{"country":"GB","indicator":"inflation","periods":1,"up_to":"2022-10"}` | 11.1 |
| `{"country":"CA","indicator":"inflation","periods":1,"up_to":"2026-11"}` | 2.4 |
| `{"country":"US","indicator":"public_debt","periods":1,"up_to":"2024-12-31"}` | 36218605311689.91 |
| `{"country":"GB","indicator":"gdp_growth"}` | latest quarter; check against the newest ONS release |
| `{"country":"US","indicator":"inflation"}` | refused, not charged |
| `{"country":"GB","indicator":"inflation","up_to":"2099-12"}` | refused, not charged |
| `{"country_code":"USA","indicator":"national debt","periods":1}` | latest US public debt |

## Search

- The name leaves out the US on purpose. With it, "US inflation", "US CPI", "US GDP growth" and "US unemployment rate" ranked this tool above `country-economic-indicators`, which is the one that answers them.
- For the same reason `country-economic-indicators` now says "CPI inflation" and "unemployment rate" in its description; it had neither "CPI" nor "rate".
- The cost: "US national debt" finds this tool third, not first. The ranking multiplies a tool that names other countries by 0.15, so no name, tag or description fixes both.
- `search_tags` reach the database only through pull request 1278. Onboard after it merges, or the tags stay empty and "UK CPI" finds `country-economic-indicators` first.

## Known limits

- The policy rate shows a change from the business day after the announcement (2.75, announced 9 December 2026, shows from 10 December) and runs about a day behind. The definition, a limitation and `note` say so.

- The Canadian 12-month inflation rate is worked out from the published index, because no all-items percentage series was found. It matched the official releases for October and November 2026.
- UK GDP growth is in two ONS datasets; the tool reads both and uses the one released last. If either fails, the call fails unbilled.
- `older_than_expected` uses a fixed longest normal wait per series (`max_age_days`). The UK ones were checked against the ONS's next release dates; the Canadian and US ones are estimates from the latest release dates, so watch them after the next releases.
- The series list is in `config/reference-data.yaml`, next due in a year.
- `docs/release/pending-tool-releases.yaml` also exists on other open branches; whichever merges second keeps all rows.

Tests: `archive/receipts/2026-12-23-test-run-official-economic-indicators.json`.
