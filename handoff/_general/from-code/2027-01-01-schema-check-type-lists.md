Intent: let a tool's input schema list several types without our own checks refusing it.

The scheduled schema check read `type` as one word, so `us-bank-check`
(`certificate_number: [integer, string]`) failed every run while in its hidden test period. It now
accepts a list. Over 777 stored inputs in 377 manifests, only that tool's two results change, from
fail to pass. The x402 GET route had the same mistake (405 after the payment was checked, before it
was taken) and is fixed too.

**Open, before `us-bank-check` is shown to customers:** `langchain-strale` and `crewai-strale` look
up `type` in a Python dict. A list raises `TypeError: unhashable type: 'list'` while the toolkit
loads, so one such tool in the public catalogue stops every tool from loading in versions already
installed. A package fix needs a release, which is Petter's. Until then, declare one type in the
manifest (`string`, with its test inputs quoted; the tool reads both) or keep the tool hidden.

Left alone, no one is refused: the MCP server's per-tool schema shows no type for such a field and
accepts any value; `test-input-generator.ts` and the `db/generate-*-tests.ts` scripts make no value
for it; `gate4b-solution-dryrun.ts` uses a text stand-in.
