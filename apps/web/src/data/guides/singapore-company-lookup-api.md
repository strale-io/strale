---
slug: singapore-company-lookup-api
title: "Singapore company lookup API: find an entity by UEN"
description: "Look up Singapore entities by UEN using ACRA open data. Match the returned identity, understand monthly updates and use the available address fields correctly."
group: companies
framework: "REST API"
language: "cURL"
tools: [singapore-company-data, sanctions-check]
countries: [SG]
---
Use `singapore-company-data` to retrieve an ACRA open-data record by UEN or name. A successful API-key call costs {{price:singapore-company-data}}. The response gives your app or agent the entity’s identity, status and available address fields from a monthly snapshot.

## Look up a UEN

Set `STRALE_API_KEY` to your API key, then run:

```bash cURL
curl -X POST https://api.strale.io/v1/do \
  -H "Authorization: Bearer $STRALE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "capability_slug": "singapore-company-data",
    "inputs": { "uen": "197200078R" },
    "max_price_cents": 5
  }'
```

Compare `output.uen` and `output.entity_name` with the supplier or customer details you already have. Prefer a UEN when it is available. A missing match or failed request does not prove that the entity has been deregistered.

## Search by name when needed

Replace the inputs with `{"company_name":"DBS BANK"}`. Supply one lookup input at a time; `uen` takes priority if both are provided. A name search returns a record only when one company matches the name. `match_confidence` is `exact` when that company has the name you sent, give or take a left-out legal form such as Pte Ltd. When no company has that name and one has a near name, that one is returned with `match_confidence` set to `high`: “DBS Group” gives DBS GROUP HOLDINGS LTD. A near name is not enough when you send one word, or one word with Singapore or Asia, such as “Nestle Asia”. When several have the name you sent and only one of them is Registered, that one is returned. When more than one company still matches, the request is refused and `details.candidates` lists up to five of them with their UENs; send the right one as `uen`. When none matches well enough, the request is refused too. The same happens for a name with very common words, unless we find a Registered company with exactly the name you sent, and for a name of more than 300 characters. The data does not hold former names. Check that the returned entity is the one you intended, above all when `match_confidence` is `high`. A UEN lookup has no `match_confidence`.

`uen` is only looked up as a UEN: a value without one, or with two different ones, gives no match. Text in `company_name` is looked up as a UEN when all of it is one, with or without spaces, dots and hyphens. Anything else there is a name search, also when a UEN stands next to a name. Use the UEN when you know it, and do not interpret a failed name lookup as evidence that the company is absent.

## Read the source fields

`status` comes from the source; `is_active` is true when that value is Registered. This is not a solvency or compliance assessment. `uen_issue_date` is the source’s UEN issue date. Missing source details can be null.

`registered_address` combines the available street and postal code. It lacks building and unit numbers, so do not treat it as a complete mailing address. The registered name is in `entity_name`. `company_name` repeats it, but is left out when a name search found a company with another name than the one you sent, or when more than one company can have that name. A missing legal form such as Pte Ltd does not count as another name. The tool does not return a `vat_number` field or check GST registration.

The [Entities Registered with ACRA dataset](https://data.gov.sg/datasets/d_3f960c10fed6145404ca7b821f263b87/view) is updated monthly. Fetching the API today does not make every record current today. Directors, beneficial owners and financial statements are outside this lookup.

## Continue with the matched identity

Resolve differences between the returned identity and your own records first. You can then use [Sanctions Check](/tools/sanctions-check) to look for potential name matches requiring review.

See [Singapore Company Data](/tools/singapore-company-data) for the fields and current limitations, or [company records for Singapore](/company-data/singapore) for related tools.
