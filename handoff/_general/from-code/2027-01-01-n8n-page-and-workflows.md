Intent: give n8n users a page with the install steps and three workflows they can copy, now that n8n has verified our node.

- Page: `/docs/n8n` (`apps/web/src/pages/docs/n8n.astro`), linked from the docs menu, the docs front page, llms.txt and the sitemap; `/n8n` redirects to it.
- Workflows: `apps/web/public/n8n/supplier-check.json`, `vat-recheck.json`, `website-check.json`. They hold no key and no credential. `apps/web/src/content/n8n-workflows.ts` has the words and works out the cost from the catalogue's prices. `apps/web/test/n8n-workflows.test.ts` keeps the two in step.
- If a tool goes off sale, the page drops the workflow that needs it, and the supplier check's text drops the country. The country is still in the workflow's form, so remove it there too.
- Sweden is not offered (the tool is off sale). Britain is left out because its VAT check may be unavailable, and Belgium because its register's "active" includes bankrupt companies.
- Every call carries `src=n8n`. The API has no separate mark for each workflow, so usage shows n8n as a whole.
- The supplier check holds unless the registration number, the VAT number and the full names agree. The registers of Estonia and Slovakia give no VAT number, so there only the names tie the VAT number to the company. The Slovak tool returns the number it was asked for.
- Our tools can read one number out of a longer text. So in all three workflows an answer counts only when what the tool says it checked is everything that was typed; if it does not say, the result is hold or "could not check". Only the country letters or zeros in front of a registration number may differ. A 14-digit French office number passes only when it is the head office the register gives; for another office the form asks for the nine digits of the company. `apps/api/src/capabilities/n8n-supplier-check.test.ts` runs the supplier check on the real IBAN and VAT tools.
- A legal form on the invoice that a register leaves out is listed under "Not checked". It does not change the suggestion.
- The website list refuses a line with a second address after a slash or another sign, such as `one.example/two.example`. Usual file endings (`index.html`) do not count.
- `vat-validate` refuses a Liechtenstein number with more than nine digits. It used to look up the last nine and answer about the whole.
- Deploy the `ssl-check` change for `www.` addresses first. Before it, the website check reports them as "could not check the certificate".
- `apps/web/test/n8n-workflow-code.test.ts` runs the code inside the workflows, one test per case. n8n turns a blank number setting into 0, so 0 counts as blank.
- The Strale node shows an old VAT answer only in its `source` field ("stale cache"). The re-check reads it there.
- Checked in n8n 2.49.9 with recorded answers. Not run: paid calls to production, a real mail server, n8n Cloud.
- The distribution register now says that n8n has verified the node, and what the Claude connector directory needs before we can submit there.
- Left: submit the three as n8n templates, one at a time. Node 1.1 is a separate change.
