Intent: the site, OpenAPI, llms.txt, SKILL.md, the MCP server card and the MCP package stop saying the account limit "starts on 1 January 2027" now that it has.

- The texts go through `limitStartNotice(new Date())` (`apps/api/src/lib/free-calls-start.ts`), which is "" from the start on. A later start date set there shows them again.
- `packages/mcp-server` carries a copy of the sentence and the date; the installed package changes only with its next release.
- Left as they are: "Price changes from 1 January 2027" on /pricing (a dated record) and the dated decision and handoff files.
