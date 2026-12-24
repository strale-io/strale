---
slug: beneficial-ownership-lookup-agent
title: "How do I look up beneficial ownership data for a UK company in a Python agent?"
description: "Find the persons with significant control of a UK company with the Strale beneficial ownership tool. Code included."
group: companies
framework: "Python SDK"
language: "Python"
tools: [beneficial-ownership-lookup, uk-company-data, sanctions-check, pep-check]
countries: [GB]
steps:
  - "Install the Strale Python SDK, `straleio`."
  - "Create the client with your API key."
  - "Call `beneficial-ownership-lookup` with the company name or number, and `gb` as the jurisdiction."
  - "Go through the owners in the answer."
---
Call `beneficial-ownership-lookup` with a company name or number and `"gb"` as the jurisdiction to read the register of persons with significant control at Companies House. It covers UK companies only, and costs {{price:beneficial-ownership-lookup}} a call.

## The solution

```python Python
# pip install straleio
from straleio import Strale, DoRequest

strale = Strale(api_key="sk_live_YOUR_KEY")

result = strale.do(DoRequest(
    capability_slug="beneficial-ownership-lookup",
    inputs={"company_name": "Tesco PLC", "jurisdiction": "gb"},
    max_price_cents=50,
))

print(f"Source: {result.output['data_source']}")
print(f"Owners found: {result.output['total_beneficial_owners']}")
for owner in result.output.get("beneficial_owners", []):
    print(owner)
```

## How it works

Beneficial ownership shows who ultimately controls a company. This tool reads the UK register of persons with significant control (PSC). Other jurisdictions return a coverage notice rather than owners.

The answer has `data_source`, `company_status`, `total_beneficial_owners`, a `beneficial_owners` list and `has_psc_data`. An empty list does not mean "no owners". `no_owners_reason` then says what the register holds instead: an exemption, a filed statement, former owners only, or nothing. `note` quotes it.

`owners_list_complete` says that the register's list was read to the end, not that every owner is known. `owners_reported_missing` is true when a statement on the register says that an owner is missing, unidentified or unconfirmed. `register_statements` holds those statements.

A name is answered only when exactly one of the companies the register's search returns has this name. Otherwise the call is refused, without a charge, and names close companies with their numbers. Send `company_number` to look up one exact company.

The register can lag real ownership changes, and complex ownership chains are not always fully resolved.
