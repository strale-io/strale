Intent: stop two public texts from saying more than they should.

- **Public example answers.** `lib/example-output-policy.ts` decides which tools may show a stored test answer. A tool
  is closed until its manifest says `acquisition_method: computed` or `licensed_bulk` and `processes_personal_data: false`.
  To close one more by name, add it to `NO_PUBLIC_EXAMPLE_OUTPUT` with the reason.
- **Errors caused by our own settings.** `lib/settings-error-text.ts` holds the setting names and the sentence a customer
  reads. Executors keep throwing the raw text: health checks and the failure classes read it. A new setting that a tool
  reads has to be added to `TOOL_SETTINGS`, and a test says so.
- **Log lines to search for:** `x402-tool-setting` and `solution-step-setting`. Those two rails keep only the customer's
  sentence in the row.
- **Left alone:** the public situations page carries advice written for operators, which names settings too.
