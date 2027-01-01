Intent: a company name from the EU VAT register reads as it is written. The register answers in XML, and `vat-validate` passed "&amp;" on as it came, so "Pumps & Valves" became "Pumps &amp; Valves" and did not match the name on an invoice.

- `apps/api/src/capabilities/lib/vat-providers/vies.ts` turns the XML marks in the name and the address back into characters. Nothing else in the answer changes, and answers without such marks are the same as before.
- Not run against the real register.
