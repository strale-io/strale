Intent: correct what the first weekly listings check found wrong in our own texts, and the small faults in the check itself.

- **Our texts:** the package READMEs, the compliance rule file, the examples and two customer mails no longer suggest
  `swedish-company-data` or `kyb-essentials-se`, which are off sale. The capabilities catalogue is regenerated from the live list.
- **The places outside** change only when a package is released or somebody edits them. The list with ready texts is with the
  coordinator, not in the repository.
- **Also off the Swedish tool:** the suggestions after a free call, the Cursor guide and the smoke test for bundles. The Zapier
  app and the n8n node still offer SE in code: a test keeps the two equal, and the lookup may come back. The home page port and the guides that name it are hidden by the website itself
  while the tool is off sale, so they are left for its return.
- **The check:** a "not found" page is unread, not right, also when only its heading says so; a refusal halfway through a search or a list of articles reaches a
  person; a cut line is always valid text; the "did not run" notice is taken off also when GitHub trimmed it; the issue puts
  what an agent can fix apart from what needs a person.

Left:
- Only `strale-capabilities` has nothing but text and data waiting. Every other package with a wrong page also has code
  waiting, so its text goes out with that release.
- The two examples that used the Swedish tool now use the Finnish one. They are checked for syntax and types, not run.
- The n8n node's texts are in PR 1510 and the MCP server's in PR 1535, so neither is touched here.
- mcp.so refused the first weekly run (403) and answered the second read on 1 January. If it refuses again, add it to `refused_sites`.
