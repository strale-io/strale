Intent: let a tool's input schema list several types without our own checks refusing it.

The scheduled schema check read `type` as one word, so `us-bank-check`
(`certificate_number: [integer, string]`) failed every run while in its hidden test period. It now
accepts a list. Over 777 stored inputs in 377 manifests, only that tool's two results change, from
fail to pass. The x402 GET route had the same mistake (405 after the payment was checked, before it
was taken) and is fixed too.

**One type per input field.** `langchain-strale` and `crewai-strale` look up `type` in a Python
dict. A list raised `TypeError: unhashable type: 'list'` while the toolkit loaded, so one such tool
in the public catalogue would stop every tool from loading. Their source now reads a list, but
versions already installed do not, and a release is Petter's. So `us-bank-check` declares
`certificate_number` as text, and a test refuses a list type on a top-level input field of any
manifest. The packages read nothing deeper and no output schema, so those may list types.

The tool still reads a number. In report mode the API logs the mismatch and runs the call. **If
`INPUT_VALIDATION_MODE` is ever set to `enforce`, a number here gets 400 `invalid_input`** (not
charged).

The boot sync writes the new input schema to the tool's row, but nothing syncs stored test inputs.
Startup block 0226 (M165) turns this tool's stored numbers into text, once. After the deploy, check
that `us-bank-check`'s suites hold `"24735"` and `"628"` and that its next schema check passes.

Left alone, no one is refused: the MCP server's per-tool schema shows no type for such a field and
accepts any value; `test-input-generator.ts` and the `db/generate-*-tests.ts` scripts make no value
for it; `gate4b-solution-dryrun.ts` uses a text stand-in.
