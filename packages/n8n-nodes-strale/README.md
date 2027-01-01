# n8n-nodes-strale

Strale for n8n. Look up a company in its national business registry, check a
VAT number, an IBAN or a website, read a web page, or screen a person's name,
as a step in your workflow. Each check is paid per call from your prepaid
Strale wallet.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/)
workflow automation platform.

[Installation](#installation) · [Operations](#operations) ·
[Credentials](#credentials) · [Usage](#usage) · [Example workflows](#example-workflows) ·
[Compatibility](#compatibility) · [Resources](#resources) · [Version history](#version-history)

## Installation

n8n has verified this node. In the n8n editor, select **+**, search for
"Strale" and install it. Only the owner or an admin of the n8n instance can do
this. n8n offers the latest version it has verified, which can be older than the
latest on npm. The [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/)
has the other ways to install `n8n-nodes-strale`.

## Operations

| Resource | Operation | What it does | Strale tools used |
|---|---|---|---|
| Company | Look Up | Finds a company by registration number or name. The list shows the countries on sale now, out of Finland, Norway, Sweden and the United Kingdom. Returns its name, registration number, status and registered address. | `uk-company-data`, `swedish-company-data`, `norwegian-company-data`, `finnish-company-data` |
| IBAN | Check | Checks the length and check digits of an IBAN and returns its country and, for some countries, its bank code. It does not show whether the account is open or who owns it. | `iban-validate` |
| VAT Number | Check | Checks an EU VAT number through VIES and returns whether it is valid, with the name and address where VIES supplies them. | `vat-validate` |
| Person | Screen Name | Screens a person's name against sanctions lists, then against politically exposed person lists. Returns potential matches for you to review. | `sanctions-check`, then `pep-check` |
| Website | Check Certificate | Checks whether the security certificate is valid and when it expires. | `ssl-check` |
| Website | Check Uptime | Checks whether the website answers now, with its status code and response time. | `uptime-check` |
| Website | Test Speed | Tests how fast a page loads on a simulated phone or desktop computer. Returns a score from 0 to 100, the timings and what to improve. | `page-speed-test` |
| Web Page | Read | Reads a public web page and returns its title and its text as Markdown. | `url-to-markdown` |

Every result includes the source and the time it was fetched, and the Strale
transaction ID of each check.

The node offers these fixed operations only. It does not run arbitrary Strale
tools.

## Credentials

You need a Strale API key.

1. Create an account at [strale.io/signup](https://strale.io/signup) and keep
   the API key it shows you.
2. Top up your wallet at [strale.io/topup](https://strale.io/topup).
3. In n8n, create a **Strale API** credential and paste the key.

n8n tests the credential with an authenticated read of your wallet balance,
which costs nothing. Checks that give an answer are billed to the wallet of the
key you use. Some tools are free for a number of calls each month. Each tool's
page on [strale.io/tools](https://strale.io/tools) says so and shows its price.

## Usage

- **Billing and reruns.** Each item runs one check (two for Screen Name),
  each capped at 100 cents. Retrying a failed node, rerunning a workflow or
  turning on **Retry On Fail** repeats the checks and their charges, unless you
  fill in the Idempotency Key of the earlier run.
- **Items without a result.** When a check may have been charged and no result
  came back, the error gives an **Idempotency Key**. Paste it in the node's
  Idempotency Key field, keep the other fields the same and run that item
  again. A key belongs to one item: with several items, run only that item.
  Checks that were already paid for are not charged again, and a check
  that failed without a charge runs anew. A key works for 90 days, or until you
  delete the transaction or close the account. Empty the field afterwards.
- **Name lookups.** In the United Kingdom, Norway and Finland, a name lookup
  returns the best match from the registry. Check the returned
  `registration_number` before you rely on it. Swedish lookups, when they are on
  sale, need a registration number.
- **Websites.** A site that does not answer is a result (`status` is `down`), not
  an error, and is charged. `status` is `up` for any answer, so read
  `status_code` too: a site can be up and answer with error 500. Certificate and
  speed checks give an error when they cannot reach the site, and then cost
  nothing. Speed scores vary from run to run.
- **Web pages.** Read works on public pages. A page that blocks automated reading
  gives an error and costs nothing.
- **Screening.** Screen Name returns `name` and two objects, `sanctions` and
  `pep`, each with `match_count`, the potential `matches`, the `lists` checked,
  `source`, `checked_at` and `transaction_id`. A potential match does not
  establish identity; a person reviews it. The optional country is returned as
  context and does not narrow the matches.
- **Missing data.** Fields the source did not supply are returned empty
  (`null` or an empty string) rather than as a negative result.
- **Slow checks.** A check still running after 20 seconds is followed by its
  transaction ID, without resubmitting it, for up to 90 seconds per item. A
  check is only started with at least 30 seconds of that left. If a check is
  still running at the limit, the item fails with its transaction ID and the
  key to collect the result with. A speed test gets 60 seconds to run and is
  followed for up to 140 seconds.
- **Errors.** Invalid input fails before any call is made. Errors from Strale
  show its message and, where it gives one, the fix. With **Continue On Fail**
  on, a failed item returns `error`, `description`, the `transaction_ids`
  already submitted for it and, when a check may have been charged, the
  `idempotency_key` to repeat it with. The rest of the items run.
- **AI agents.** The node can be used as a tool by n8n's AI Agent.

Requests go to `https://api.strale.io` with your key as a bearer token, the
header `X-Strale-Client: n8n-nodes-strale/<version>` and `?src=n8n`.

## Example workflows

Three complete workflows to copy are on
[strale.io/docs/n8n](https://strale.io/docs/n8n). Smaller examples to import are
in the `workflows` folder:

- [`look-up-company.json`](workflows/look-up-company.json): look up a United
  Kingdom company by its company number.
- [`check-vat-number.json`](workflows/check-vat-number.json): check an EU VAT
  number.

- [`monthly-vat-recheck.json`](workflows/monthly-vat-recheck.json): on the
  first of each month, read a supplier sheet with a `vat_number` column, check
  each number and pass the ones VIES reports as not valid to a review step.
  Rows whose check could not run (an `error` field) or got no answer from VIES
  (`valid` empty) take the other branch, to be re-checked rather than treated as
  invalid. Each row is one paid check a month.

In the first two, replace the manual trigger with the step that brings in the
supplier or customer, for example a form submission, a new spreadsheet row or
a new CRM record.

## Compatibility

Built and tested against `n8n-workflow` 2.11 and linted with n8n's community
node rules (`@n8n/eslint-plugin-community-nodes` 0.38, the version n8n's
package scanner uses). Uses n8n nodes API version 1; needs an n8n release
whose `n8n-workflow` exports `NodeConnectionTypes`.

## Development

From the root of the Strale repository:

```sh
npm ci
npm test --workspace=packages/n8n-nodes-strale
npm run lint --workspace=packages/n8n-nodes-strale
node apps/api/scripts/check-framework-packages.mjs
```

The tests run offline against recorded responses and make no paid calls. They
drive the node through `n8n-workflow`'s parameter resolution and error classes,
and check that the operations it shares with the Strale Zapier app match.

Releases are published to npm with provenance from this repository's GitHub
Actions release workflow.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Strale API documentation](https://strale.io/docs)
- [Source](https://github.com/strale-io/strale/tree/main/packages/n8n-nodes-strale)

## Version history

### 1.1.0

New operations: check an IBAN, check a website's uptime, certificate and speed,
and read a web page. The company look-up now lists only the countries that are
on sale. Workflows made with 1.0.0 work as before.

### 1.0.0

Rebuilt from scratch. Breaking: the previous Search, Execute, Trust Profile,
Execute Solution and Balance operations are removed. The node now offers three
fixed operations (Look Up a Company, Check an EU VAT Number, Screen a Name),
requires an API key, follows pending checks without resubmitting them and
identifies itself to Strale. Source moved to the Strale repository.

### 0.1.x

Earlier releases from `strale-io/n8n-nodes-strale`. They call endpoints that
no longer exist; upgrade to 1.0.0.
