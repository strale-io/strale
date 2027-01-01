Intent: a company name from the EU VAT and EORI registers reads as it is written. Both answer in XML, and the tools passed "&amp;" on as it came, so "Pumps & Valves" became "Pumps &amp; Valves" and did not match the name on an invoice.

- `apps/api/src/lib/xml-text.ts` is the one function that reads XML escapes here. `vat-validate` (EU register) and `eori-validate` use it for names and addresses. Answers without escapes are the same as before.
- It reads each escape once. `invoice-counterparty-check` used to do it for the VAT answer and now takes that answer as it is. It still does it for registry and screening names.
- A number that is no character, such as `&#0;`, stays as it came: the database refuses such text.
- Not run against the real registers.
