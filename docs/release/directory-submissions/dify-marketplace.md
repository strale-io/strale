# Dify marketplace

**State on 2027-01-02:** open, but it takes plugins and we have none. Nothing can be
submitted until Petter says yes to a new public package and one is built.

**Target:** a pull request to https://github.com/langgenius/dify-plugins that adds one
packaged file.

**Rules read 2027-01-02:**
[Publish a plugin](https://docs.dify.ai/en/develop-plugin/publishing/marketplace-listing/submit-plugin-to-marketplace),
[development guidelines](https://docs.dify.ai/en/develop-plugin/publishing/standards/contributor-covenant-code-of-conduct),
[submission requirements](https://github.com/langgenius/dify-plugins/blob/main/docs/plugin-submission-requirements.md)
and the curation policy in the same repository.

## What it asks for

- A GitHub account, and a tick that we follow their guidelines. Accepting those is
  Petter's. No fee.
- One file, `strale/strale/strale-0.1.0.difypkg`, built with their tool, with
  `dify-plugin` 0.9.0 or later, an icon, an English README, a privacy text and one to
  three tags from their list.
- A test on Dify Community Edition and on Dify Cloud.
- A risk level. Ours would be **High**: reading pages a user names, and screening
  people.

## Where it meets our rules

- Plugins may not make financial transactions: payments, asset or token transfers. So
  the plugin may **not pay over x402**. It would take an API key only.
- Nothing it asks for conflicts with DEC-20261023-A.

## What a Dify user can do today, without a plugin

Dify can add an MCP server by address
([Tools, MCP](https://docs.dify.ai/en/cloud/use-dify/workspace/tools#mcp)). Ours would be
`https://api.strale.io/mcp?src=dify`. Not tried: it needs a Dify account.

## Recommendation

Wait. First try the MCP route in a Dify account. Build the plugin only if that shows a
need, because it is one more package to keep up to date.

## Text ready for the day there is a plugin

**Manifest description:** Pay-per-call tools for agents: company records, EU VAT and IBAN
checks, sanctions and PEP screening, and web page reading.

**Tags:** `business`, `search`, `finance`

**Privacy text (`PRIVACY.md`):**

> The plugin sends the search text and the inputs of the tools you run to Strale
> (api.strale.io), with your Strale API key. Some tools pass the input on to a data
> source to get the answer. The plugin itself stores and logs nothing. What Strale keeps,
> and for how long, is in https://strale.io/privacy.

**PR title:** `Add strale 0.1.0`

**PR body** (their template; every box stays empty until it is true):

> ## Plugin information
>
> - **Author**: strale
> - **Plugin name**: strale
> - **Version**: 0.1.0
> - **Source repository**: (does not exist yet)
> - **Contact**: hello@strale.io
>
> ## Submission type
>
> - [x] New plugin
> - [ ] Version update
>
> ## What changed
>
> Two tools. Search finds a Strale tool for a task and returns its price and inputs.
> Run calls it, under a price limit the workflow author sets.
>
> ## Risk level
>
> - [ ] Low risk
> - [ ] Medium risk
> - [x] High risk
>
> ## Required checks
>
> (copy the nine boxes from the template, and tick each only after doing it)
>
> ## Security and privacy notes
>
> The plugin contacts one host, api.strale.io. Some Strale tools read a public web page
> the user names, and some screen a person's name against sanctions and PEP lists; both
> happen on Strale's servers. The API key is stored as a Dify credential. The plugin
> makes no payment and holds no wallet.

## Still missing

1. Petter's yes to a new public package and to Dify's guidelines.
2. The plugin, its tests and its icon.
3. A Dify account, for the two test runs.
4. The pre-flight of DEC-20260422-A, which needs a published package to check.
