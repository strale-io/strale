Intent: growth research and a cleanup of how Strale is presented, approved by Petter on 2026-12-19.

## Done in this branch
- Block 0157 delists `test-solution-delete-me` from /v1/solutions (guarded on exact slug, name, description, no steps; runs once).
- MCP server card: no `compliance` claim; source links strale-io/strale. llms.txt and the strale-capabilities README link the same repository.
- Privacy page: no "Payee Assurance", Dilisense located in Switzerland, company-enrich described as reading the public website at the domain the caller gives.
- uptime-check output example replaced with real executor output that validates, so its x402 listing carries an example.
- Directory guide: Docker MCP registry closed (archived by its owner 2026-12-16).
- Decision page: docs/strategy/2026-12-19-growth-decisions.md (proposal, awaiting Petter). Seven decisions and a ten-step founder click-list.

## Verify after deploy (DEC-20260504-C)
- /v1/solutions has no test-solution-delete-me.
- /.well-known/mcp.json has no compliance field; links.source is strale-io.
- /llms.txt GitHub line.
- payment-required header of /x402/v2/uptime-check carries extensions.bazaar.info.output.example.
- strale.io/privacy text after the web deploy.

## Left open
- uptime-check's down path returns status_code null against an integer schema (older than this change).
- strale-mcp and strale-capabilities need a republish for their README text.
- Everything in the decision page waits for Petter's answers.
