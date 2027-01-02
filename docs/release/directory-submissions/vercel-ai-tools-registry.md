# Vercel AI SDK tools registry

**State on 2027-01-02:** open. Not submitted. The best fit of the five: the package
is on npm and works with today's AI SDK.

**Target:** a pull request to https://github.com/vercel/ai against `main`, changing
only `content/tools-registry/registry.ts`. Shown at https://ai-sdk.dev/tools-registry.

**Rules read 2027-01-02:**
[add-new-tool-to-registry.md](https://github.com/vercel/ai/blob/main/contributing/add-new-tool-to-registry.md)
and the entries in `registry.ts`.

## What it asks for

- A GitHub account. No fee and no terms to accept.
- The package on npm: `strale-ai-sdk` 0.1.0.
- A page on our website that explains use with the AI SDK, linked directly:
  https://strale.io/docs/sdks#ai-sdk. **It goes live with the change that added this
  file. Open the pull request only after that.**
- A tested, complete example with current AI SDK patterns.

## Exact entry

Add at the end of the `tools` array:

```ts
  {
    slug: 'strale',
    name: 'Strale',
    description:
      'Pay-per-call tools for agents through two AI SDK tools: strale_search finds a tool for the task and returns its price and inputs, and strale_execute runs it. Covers company records, EU VAT and IBAN checks, sanctions and PEP screening, and web page reading. Search and the free tools need no key; paid tools take an API key and a price limit per call.',
    packageName: 'strale-ai-sdk',
    tags: ['company-data', 'validation', 'compliance', 'web', 'x402'],
    apiKeyEnvName: 'STRALE_API_KEY',
    installCommand: {
      pnpm: 'pnpm add strale-ai-sdk ai zod',
      npm: 'npm install strale-ai-sdk ai zod',
      yarn: 'yarn add strale-ai-sdk ai zod',
      bun: 'bun add strale-ai-sdk ai zod',
    },
    codeExample: `import { generateText, isStepCount } from 'ai';
import { straleTools } from 'strale-ai-sdk';

// Reads STRALE_API_KEY. Without a key, search and the free tools still run.
const { text } = await generateText({
  model: 'openai/gpt-5-mini',
  prompt:
    'Look up UK company 00445790 and tell me its status and registered address.',
  tools: straleTools({ maxPriceCents: 50 }), // at most EUR 0.50 per call
  stopWhen: isStepCount(5),
});

console.log(text);`,
    docsUrl: 'https://strale.io/docs/sdks?src=ai-sdk-registry#ai-sdk',
    apiKeyUrl: 'https://strale.io/signup?src=ai-sdk-registry',
    websiteUrl: 'https://strale.io?src=ai-sdk-registry',
    npmUrl: 'https://www.npmjs.com/package/strale-ai-sdk',
  },
```

**PR title:** `feat(tools-registry): add strale`

**PR body:**

> Adds Strale to the tools registry. `strale-ai-sdk` gives a model two tools:
> `strale_search` finds a pay-per-call tool and returns its price and input
> schema, and `strale_execute` runs it. Search and the free tools work without a
> key. Paid tools take `STRALE_API_KEY` and stay under `maxPriceCents`.
>
> The example was run with `strale-ai-sdk` 0.1.0 and `ai` 7.1.23.

## Steps

1. Wait until https://strale.io/docs/sdks#ai-sdk shows the AI SDK section.
2. Put the 72-hour notice: the message to Petter in chat and its line in
   `docs/company/DECISION-QUEUE.md` on `main`, with the exact text above (standing
   permissions, "A notice"). Go on only when 72 hours have passed without an objection.
3. From a GitHub account outside this cloud session: fork `vercel/ai`, branch
   `feat/add-tool-strale`, add the entry, and run the repository's formatter on the file.
4. Open the pull request, then set the register row to `open` with its address.

## Checked here

On 2027-01-02, in an empty folder with the published `strale-ai-sdk` 0.1.0,
`ai` 7.1.23 and `zod` 4.6.7, `generateText` ran with a scripted model (no language
model was paid for): `strale_search` and a free `strale_execute` answered from
production without a key. The paid lookup in the example was not run on production.

## DEC-20260422-A pre-flight

1. Imports resolve against the published package: `straleTools` from
   `strale-ai-sdk`; `generateText` and `isStepCount` from `ai`. **Pass.**
2. Approved package: `strale-ai-sdk` is added to the list in
   `docs/governance/protocols/DISTRIBUTION_PR_PREFLIGHT.md` by the same change, on
   the production smoke test of 2026-11-12 and today's run. The reviewer should
   confirm that line. **Pass, conditional on that.**
3. Description matches the code: two tools, a search that returns price and inputs,
   and a price limit on API-key calls. **Pass.**
4. Neighbours: `github-tools` and `clawfetch`, the two newest. Same length and
   fields. **Pass.**
