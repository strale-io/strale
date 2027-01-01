# Claude connector directory: submission contents

The exact text for each step of the developer portal at
claude.ai/directory/manage (**Submit new → MCP connector**), as the
[requirements record](research/2026-10-29-claude-connector-directory-requirements.md)
lists them. That record is from 29 October 2026; this file was checked against
Anthropic's pages again on 1 January 2027, and wins where the two differ. It is
scanned by `npm run claims:check`. Change listing text here first, then paste
it.

Petter does the submission (DEC-20261027-B §9 item 2): a paid Claude plan,
the directory terms for Moonlighter AB, and the seven acknowledgements in
step 9.

## 1. Connection

- **How users connect:** Universal URL. Leave "Users connect to different
  URLs" unselected.
- **Server URL:** `https://api.strale.io/mcp/connector`

## 2. Tools

Synced from the server. Eight tools, each with a title. Read-only:
`strale_search`, `strale_getting_started`, `strale_methodology`,
`strale_trust_profile`, `strale_transaction`, `strale_balance`,
`strale_ping`. Write (spends from the wallet): `strale_execute`. The portal
should flag nothing. If it flags a tool, stop and fix the server.

## 3. Listing

- **Server name:** Strale
- **One-liner:**

  Company registry lookups, VAT and IBAN checks, sanctions screening and web page reading for Claude, paid per call.

- **Description:**

  Strale is a library of pay-per-call tools that Claude can find and run in a conversation. It covers company registry lookups in many countries, VAT, IBAN and email validation, sanctions, PEP and adverse-media screening, web page reading, and bundles that run several checks in one call, such as checking the VAT number and IBAN on an invoice. Each tool's price is shown in the search results. A run never costs more than the maximum set for it, or the listed price at that moment when none is set.

  Searching the library works without an account. So do some free tools, within a shared monthly allowance: IBAN, email and DNS checks, JSON repair, and web page reading. Paid tools are priced per call in EUR and charged to your Strale wallet. The first time Claude runs one, you connect your Strale account by pasting your API key on a Strale page. Strale then creates a separate key for Claude with a spending limit of €5 an hour. If you paste an additional key you made yourself, Claude uses that key and its limits instead. With a connected account, free tools have a monthly allowance, and each call after that costs the tool's price.

  Claude can run tools and read your balance and past calls. It cannot top up your wallet or manage your keys, and you can revoke its access at any time.

  Results from tools show their source and when the data was fetched. Screening results are signals for a person to review, not decisions about anyone.

- **Categories (1–5):** pick the closest matches in the portal's list, in
  this order: data or research, finance, business operations. The list is
  only visible inside the portal.
- **Documentation URL:** https://github.com/strale-io/strale/blob/main/docs/claude-connector.md
- **Privacy policy URL:** https://strale.io/privacy
- **Support contact:** hello@strale.io
- **Icon:** the Strale mark. SVG: https://strale.io/favicon.svg. PNG, 400×400:
  `packages/cursor-plugin/assets/logo.png`. If the portal asks for 512×512,
  export the SVG at that size.
- **Listing slug (permanent once published):** `strale`

## 4. Use cases

- **Primary use cases:**
  1. Check a supplier or customer before paying or onboarding: registry status, VAT number, sanctions screening.
  2. Validate an IBAN, VAT number or email address found in an invoice or a form.
  3. Read a web page and return its text for Claude to summarise.
- **What users need before connecting:** nothing for search and the free
  tools. For paid tools, a Strale API key from https://strale.io/signup
  and a wallet balance.
- **Reads or writes:** both. The portal groups `strale_execute` as write. If
  there is a text box:

  The tools look up and check data. They do not change records in other systems. Running a paid tool debits the user's own prepaid Strale wallet.

- **Example prompts** (policy §3E asks for at least three):

  1. "Check whether the VAT number SE556703748501 is valid and which company it belongs to."
  2. "Look up the UK company with company number 00445790 and tell me its status and registered address."
  3. "Screen the company name 'Rosneft' against sanctions lists and tell me which lists matched."
  4. "Is DE89370400440532013000 a well-formed IBAN?"
  5. "Read https://example.com and summarise the page."

## 5. Company

- **Company name:** Moonlighter AB
- **Website:** https://strale.io
- **Primary contact for review updates:** petter@strale.io. Reviewers write to
  this address, so it must be read daily.

## 6. Authentication

- **Authentication requirement:** Required when the server asks
- **Authentication method:** OAuth sign-in, with Claude registering itself
  (Client ID Metadata Document, or Dynamic Client Registration as the
  fallback). Enter no client ID or secret. Do **not** choose Anthropic-held
  client credentials: the server has no client secret to hold.

## 7. Data handling

- **Underlying API:** our own. If there is a text box:

  Every tool calls Strale's own API at api.strale.io. That API gets data from official registries, data vendors and public web pages, and runs Strale's own checks.

- **Personal health data:** no.
- **Sponsored content:** no.

## 8. Test and launch

Before this step, Petter adds the server as a custom connector in Claude
(**Customize → Connectors → Add custom connector**, URL above), runs each of
the eight tools and the example prompts in step 4, and connects an account
once.

**Do not paste an API key anywhere in the portal.** Anthropic's page says not
to put credentials there. If a reviewer needs an account, they ask by email.
If there is a notes box:

  Search and the free tools work without an account. When Claude first runs a paid tool, it shows a Connect button that opens a Strale page. We can provide a funded test account by email on request.

Tick "I have run every tool" only after the custom-connector test.

## 9. Compliance

Seven acknowledgements: directory guidelines, first-party API usage,
financial transactions, AI media generation, prompt injection, conversation
data collection, public documentation. Petter decides and ticks each one.
The facts behind them:

- **Directory guidelines:** read the policy and the terms first. The terms
  include an indemnity to Anthropic.
- **Financial transactions:** the connector does not move money or crypto.
  A paid call debits a prepaid EUR wallet that the user tops up outside
  Claude, through Stripe Checkout. `strale_execute` is marked destructive, so
  Claude can ask first, but whether it asks depends on the user's settings. Do
  not claim that Claude asks before every paid call. The connector leaves out
  Strale's x402 payment route and its cryptocurrency tools.
- **First-party API:** every tool calls `api.strale.io`.
- **AI media generation:** none. Image tools resize, read or check images.
- **Prompt injection:** tool descriptions say what each tool does. Results
  carry no instructions to call other software.
- **Conversation data:** tools receive only the inputs Claude passes, not the
  conversation. Strale stores those inputs and the results with the call
  record, and redacts that content after 90 days. Do not say that only the
  tool name is logged.
- **Public documentation:** the documentation URL above.

## 10. Review and submit

Read any quality warning, fix it, then submit. The statuses are Draft, In
review, then Changes requested or Not approved (open **View feedback**, fix,
submit again) or Approved.

## 11. Publish after approval

Approval does not list the connector. Open claude.ai/directory/manage again,
open Strale, and when it says **Approved**, click **Publish**. Editing the
listing before that sends it back to draft for another review.

Stuck: mcp-review@anthropic.com, with the listing name, the organization and
the status.
