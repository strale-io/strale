Intent: the public help page for the Claude connector and its tool descriptions are true on the day Petter submits the connector.

# Claude connector: help page, form texts and example tools (1 January 2027)

- `docs/claude-connector.md`: the free-call rule is written as it is since 1 January, the second example prompt is a UK company, "Claude can ask you" replaces "Claude asks", and the table says when `strale_transaction` needs a connected account. It also says that some bundles cost more than the default maximum of €2.00.
- `docs/claude-connector-listing.md`: the form texts as checked on 1 January, no API key in the portal, and the Publish click after approval.
- `packages/mcp-server/src/tools.ts`: three input descriptions named tools that answer "not found" (`swedish-company-data`, `eu-company-due-diligence`). They now name `uk-company-data` and `invoice-verify-uk`. The hosted server has this after the deploy; the npm package has it from its next release. No version was changed.
- `README.md`, `docs/api-quickstart.md` and `packages/mcp-server/README.md`: the sentence about when the free-call limit starts is gone, because that day has come. Only the published package's copy is left, and `free-calls-start.docs.test.ts` reads that one. Examples that named Swedish tools off sale now use UK ones.
- `docs/company/claims.yaml`: both connector documents are now scanned for typed counts.
- Open, not changed here: the bundle `vendor-onboard` says it does "company verification" for a Swedish vendor, but its four steps are VAT, IBAN, sanctions and address.
