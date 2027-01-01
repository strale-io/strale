/**
 * How long each input of an AI tool may be. Every character of these inputs goes
 * into the request we pay for, so without a limit one very long input costs more
 * than the call earns.
 *
 * `registerCapability` (../index.ts) checks these before the tool runs, so a
 * longer input is refused before any AI or supplier call and is not charged.
 * ai-input-cost.test.ts sends every AI tool its longest accepted input and fails
 * when that costs more than 70% of the price in the manifest: a new tool, a new
 * input or a lower price without a fitting limit does not pass.
 *
 * Keys are input names. "a|b" are names for the same input, in the order the tool
 * reads them: only the first one present counts. "*" is every text input of the
 * tool. Lists, objects, numbers and switches are measured as JSON.
 *
 * Tools not listed here check their main text themselves (whole-text.ts).
 */
import { inputRefusal } from "../../lib/capability-refusal.js";

const URL = 2_048;
const NAME = 300;
/** A word or two: a language, a tone, a country. */
const OPTION = 200;
/** A number or a switch, which a caller can also send as text. */
const SCALAR = 20;
const COMPANY = { "*": 1_000 };

export const INPUT_LIMITS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "address-parse": { "address|text|task": 1_000 },
  "annual-report-extract": { "org_number|task": URL, year: SCALAR },
  "api-mock-response": { "url|endpoint": URL, method: SCALAR, status_code: SCALAR },
  "australian-company-data": COMPANY,
  "blog-post-outline": { "topic|task": 2_000, keywords: 2_000, target_audience: 1_000, tone: OPTION },
  "brand-mention-search": { "brand_name|brand|name": NAME, exclude_own_domain: URL },
  "business-license-check-se": COMPANY,
  "canadian-company-data": COMPANY,
  "code-convert": { "to_language|target_language": OPTION, "from_language|source_language": OPTION },
  "code-review": { focus: 1_000, language: OPTION },
  "commit-message-generate": { style: OPTION },
  "company-enrich": { "domain|email|company_name|task": URL },
  "company-industry-classify": { "company_name|name": NAME, "description|task": 8_000 },
  "competitor-compare": { "domain1|company1": URL, "domain2|company2": URL },
  "context-window-optimize": { query: 1_000, max_tokens: SCALAR },
  "cookie-scan": { "url|task": URL },
  "crontab-generate": { "description|schedule|task": 2_000 },
  "curl-to-code": { "target_language|language": OPTION },
  "cz-company-data": COMPANY,
  "danish-company-data": COMPANY,
  "dockerfile-generate": { "language|task": 1_000, framework: 1_000, multi_stage: SCALAR, alpine: SCALAR },
  "docstring-generate": { style: OPTION },
  "email-draft": { "context|task": 6_000, recipient_context: 2_000, intent: OPTION, tone: OPTION },
  "employer-review-summary": { "company|company_name|task": 1_000, country: OPTION },
  "error-explain": { context: 3_000, language: OPTION },
  "estonian-company-data": COMPANY,
  "eu-court-case-search": { "query|task": 1_000, court: OPTION },
  "eu-trademark-search": { "query|trademark|name|task": 1_000, "nice_class|class": OPTION },
  "fake-data-generate": { locale: OPTION, count: SCALAR },
  "finnish-company-data": COMPANY,
  "french-company-data": COMPANY,
  "gdpr-fine-lookup": { "company|task": 1_000, country_code: OPTION },
  "github-actions-generate": {
    "language|task": 2_000, framework: OPTION, triggers: 2_000, steps: 4_000,
    node_version: OPTION, python_version: OPTION, deploy_target: OPTION,
  },
  "hs-code-lookup": { "product|description|task": 2_000 },
  "landing-page-roast": { "url|task": URL },
  "nginx-config-generate": {
    "domain|task": 500, upstream_port: SCALAR, rate_limit: SCALAR, ssl: SCALAR, www_redirect: SCALAR, gzip: SCALAR,
  },
  "norwegian-company-data": COMPANY,
  "patent-search": { "query|keyword|task": 1_000, max_results: SCALAR },
  "pdf-extract": { "extract|task": 2_000 },
  "pr-description-generate": { title: 500 },
  "price-compare": { "product|query|ean|task": 1_000, country: OPTION },
  "pricing-page-extract": { "url|task": URL },
  "product-reviews-extract": { "url|product_url|task": URL },
  "product-search": { "query|product|task": 1_000, country: OPTION },
  "prompt-optimize": { task_description: 3_000, good_examples: 10_000, bad_examples: 10_000 },
  "readme-generate": { "project_name|name": OPTION, tech_stack: 1_000 },
  "regex-explain": { "regex|pattern|task": 3_000, test_strings: 5_000 },
  "regex-generate": { "description|task": 3_000, test_strings: 5_000 },
  "release-notes-generate": { version: OPTION },
  "return-policy-extract": { "url|task": URL },
  "salary-benchmark": { "job_title|title|task": 1_000, city: OPTION, country_code: OPTION, experience_level: OPTION },
  "schema-migration-generate": { orm: OPTION },
  "social-post-generate": { "content|topic|task": 8_000, url: URL, platform: OPTION, tone: OPTION },
  "sql-explain": { dialect: OPTION },
  "sql-generate": { "natural_language_query|query|task": 3_000, dialect: OPTION },
  "sql-optimize": { dialect: OPTION },
  "structured-scrape": { url: URL, "schema|extract_schema|fields": 5_000 },
  "test-case-generate": { language: OPTION, include_edge_cases: SCALAR },
  "uk-company-data": COMPANY,
  "us-company-data": COMPANY,
  "web-extract": { url: URL },
  "webhook-test-payload": { service: 100, "event_type|event": OPTION },
};

/** Length of an input as it reaches the prompt: text without the spaces around it, anything else as JSON. */
function lengthOf(value: unknown): number {
  if (typeof value === "string") return value.trim().length;
  return value === undefined ? 0 : (JSON.stringify(value) ?? "").length;
}

function check(field: string, value: unknown, max: number): void {
  const length = lengthOf(value);
  if (length <= max) return;
  const unit = typeof value === "string" ? "characters or less" : "characters or less as JSON";
  throw inputRefusal(
    `'${field}' must be ${max} ${unit}, and what was sent is ${length}. Shorten it, or send the part you need.`,
    field,
    `Send '${field}' with ${max} ${unit}: shorten it, or send only the part you need.`,
  );
}

/** Refuses, unbilled, an input over the tool's limit. */
export function refuseLongInputs(slug: string, input: Record<string, unknown> | null | undefined): void {
  const limits = INPUT_LIMITS[slug];
  if (!limits || !input) return;
  for (const [names, max] of Object.entries(limits)) {
    if (names === "*") {
      for (const [field, value] of Object.entries(input)) if (typeof value === "string") check(field, value, max);
      continue;
    }
    const field = names.split("|").find((n) => input[n] !== undefined && input[n] !== null && input[n] !== "");
    if (field) check(field, input[field], max);
  }
}
