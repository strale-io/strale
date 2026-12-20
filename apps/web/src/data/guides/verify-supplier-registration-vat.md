---
slug: verify-supplier-registration-vat
title: "Verify a supplier's registration and VAT number before you pay"
description: "Two API calls before a new supplier is paid: confirm the company is registered and active in the official register, then confirm its VAT number is valid and belongs to the same company."
group: companies
framework: "REST API"
language: "cURL"
tools: [french-company-data, vat-validate]
countries: [FR]
steps:
  - "Look the supplier up in its country's company register, by registration number or by name."
  - "Stop if the company is not active."
  - "Check the VAT number on the invoice with `vat-validate`."
  - "Compare the name the VAT service returns with the registered name before approving payment."
---
Before a new supplier is paid, check two things: that the company exists and is active in its official register, and that the VAT number on its invoice is valid and belongs to that company. With a French supplier that is {{name:french-company-data}} at {{price:french-company-data}} and {{name:vat-validate}} at {{price:vat-validate}}.

## Look up the registration

Set `STRALE_API_KEY` to your API key, then run:

```bash cURL
curl -X POST https://api.strale.io/v1/do \
  -H "Authorization: Bearer $STRALE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "capability_slug": "french-company-data",
    "inputs": { "siren": "542051180" },
    "max_price_cents": 10
  }'
```

Use the SIREN from the supplier's invoice or contract when you have it. A name also works, but names are often shared: when more than one registered company matches, the call is refused without charge and `details.candidates` lists the matching companies with their `id` and the input field to resend it in (`siren` here). Pick the right one and call again; never let an agent guess.

In `output`, read `company_name`, `status`, `address` and `vat_number`. Stop here if `status` is not `active`. For a French company, `vat_number` is the intra-community number worked out from the SIREN; it tells you which number to expect, not that it is registered for VAT.

## Check the VAT number

Send the VAT number printed on the invoice:

```bash cURL
curl -X POST https://api.strale.io/v1/do \
  -H "Authorization: Bearer $STRALE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "capability_slug": "vat-validate",
    "inputs": { "vat_number": "FR59542051180" },
    "max_price_cents": 10
  }'
```

`valid` says whether the VAT service recognises the number. When it does, `company_name` and `company_address` are what that service has on record.

## Decide

Approve the supplier when all of these hold:

- the register shows the company as `active`;
- the VAT number on the invoice matches the one you expected from the register;
- `vat-validate` returns `valid: true`;
- the name from the VAT service is the same company as the registered name.

Compare names loosely: VIES often returns names in capitals, with or without the legal form. If the names point to different companies, or the invoice number differs from the registered one, hold the payment and ask the supplier. That pattern is a common sign of invoice fraud.

## Know the limits

VIES, which `vat-validate` uses for EU numbers, is sometimes unavailable or limits requests; treat an error as "not checked yet" and retry later, not as invalid. Some EU countries do not share the company name or address through VIES, so those fields can be empty for a valid number. UK VAT numbers cannot be checked this way without HMRC access. Other countries have their own register tools; see [company data by country](/company-data). To run the full set of checks in one call, the KYB Essentials solutions bundle checks per country; the French one runs the register lookup, the VAT check, a sanctions check and an LEI lookup.
