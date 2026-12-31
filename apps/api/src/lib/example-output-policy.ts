/**
 * Tools that never get a public example output, whatever their test results say.
 *
 * GET /v1/public/ops/tests/capabilities/:slug/example-output shows anyone the
 * newest passed answer of a tool on sale. The question of that test is reviewed.
 * The answer is not: when a tool reads pages that a search picked at that moment,
 * nobody has seen their text, and it can hold a stranger's phone number or email.
 *
 * Add a tool here when its answer holds text from pages that are picked while it
 * runs. example-output-policy.test.ts fails when a tool that uses the reading
 * rules for search results (capabilities/lib/search-page-rules.ts) is not listed.
 */
export const NO_PUBLIC_EXAMPLE_OUTPUT: Readonly<Record<string, string>> = {
  "search-and-read": "The answer holds the text of web pages that a search picks during the call.",
};

export const mayPublishExampleOutput = (slug: string): boolean => !Object.hasOwn(NO_PUBLIC_EXAMPLE_OUTPUT, slug);
