import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { isSiteWideBlock } from "../lib/site-access.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { assertTargetAllowed } from "./lib/tos-blocklist.js";
import {
  fetchRenderedHtml,
  htmlToText,
} from "./lib/browserless-extract.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { toFetchUrl } from "../lib/target-input.js";
import { policyLinks } from "./lib/policy-links.js";

// ─── Terms of Service extraction — Browserless + Claude ──────────────────────

const TOS_PATHS = [
  "/terms",
  "/terms-of-service",
  "/tos",
  "/legal/terms",
  "/terms-and-conditions",
  "/legal/terms-of-service",
  "/legal/tos",
];

// "tos" and "legal" only as whole words ("photos", "custos"); "terms" also at
// either end of one ("termsconditions", "generalterms"), but not in "midterms".
const TERMS_WORD = /^(?:tos|legal(?:es|notice)?|mentionslegales)$|^terms|(?<!mid)terms$/;
// "For legal teams" is not a link to the terms; "Legal" and "Legal notice" are.
const LEGAL_ASIDE = /^(?!legal(?: \w+)?$)(?!.*(?:terms|\btos\b)).*\blegal\b/i;
const hasTermsWord = (value: string) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => TERMS_WORD.test(word));

/** Try to find a ToS page by checking common paths and scanning the page for links. */
async function findTosPage(baseUrl: string): Promise<{ url: string; text: string }> {
  const parsedUrl = new URL(baseUrl);
  const origin = parsedUrl.origin;

  // First, fetch the base URL and look for terms links
  const mainHtml = await fetchRenderedHtml(baseUrl);
  const mainText = htmlToText(mainHtml);

  // Links whose address names terms; only without any, short link texts (a
  // sentence that mentions terms is usually about something else).
  const [foundLinks = []] = policyLinks(mainHtml, baseUrl,
    (where) => hasTermsWord(where),
    (_where, text) => text.length <= 40 && hasTermsWord(text) && !LEGAL_ASIDE.test(text));

  // Try found links first (most likely to be the actual ToS page)
  for (const fullUrl of foundLinks) {
    // Skip if same as base URL
    if (fullUrl === baseUrl) continue;

    try {
      const html = await fetchRenderedHtml(fullUrl);
      const text = htmlToText(html);
      if (text.length > 500) {
        return { url: fullUrl, text };
      }
    } catch (err) {
      // DEC-20261023-A: a site-wide block ends the visit; see isSiteWideBlock.
      if (isSiteWideBlock(err)) throw err;
      // Try next link
    }
  }

  // Try common paths
  for (const path of TOS_PATHS) {
    const tryUrl = `${origin}${path}`;
    if (tryUrl === baseUrl) continue;

    try {
      const html = await fetchRenderedHtml(tryUrl);
      const text = htmlToText(html);
      if (text.length > 500) {
        return { url: tryUrl, text };
      }
    } catch (err) {
      // DEC-20261023-A: a site-wide block ends the visit; see isSiteWideBlock.
      if (isSiteWideBlock(err)) throw err;
      // Try next path
    }
  }

  // Fall back to the main page if it has enough content
  if (mainText.length > 500) {
    return { url: baseUrl, text: mainText };
  }

  throw new Error(`Could not find Terms of Service page for ${baseUrl}. Tried common paths and scanned for links.`);
}

registerCapability("terms-of-service-extract", async (input: CapabilityInput) => {
  const rawUrl = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!rawUrl) {
    throw new Error("'url' is required. Provide a company website URL to extract Terms of Service.");
  }

  // Normalize URL
  const url = toFetchUrl(rawUrl);
  // Per-source ToS policy gates every arbitrary-URL fetch path (P1 review, 2026-08-12).
  assertTargetAllowed(url);

  const { url: tosUrl, text } = await findTosPage(url);

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 2000,
    prompt: `Extract key Terms of Service information from this page. Analyze carefully for important clauses, rights, and restrictions.

URL: ${tosUrl}

Page text:
${text.slice(0, 12000)}

Return ONLY valid JSON:
{
  "company_name": "Company name or null",
  "last_updated": "Date the ToS was last updated if found, or null",
  "governing_law": "Governing law jurisdiction or null",
  "arbitration_clause": true/false,
  "class_action_waiver": true/false,
  "termination_conditions": ["List of conditions under which the service/account can be terminated"],
  "liability_limitations": ["Key liability limitations and disclaimers"],
  "data_collection_practices": ["Data collection practices mentioned in the ToS"],
  "user_rights": ["Rights granted to users"],
  "intellectual_property_notes": ["Key IP-related clauses"],
  "age_restriction": "Minimum age requirement (e.g. '13+', '16+', '18+') or null",
  "key_concerns": ["Noteworthy or unusual clauses that users should be aware of"],
  "readability_score": "simple/moderate/complex"
}

Use null for fields where information is not found. Be specific and factual — extract actual clauses, don't infer.`,
    truncationGuidance: "This ToS page produced more content than fits in one call.",
    parseFailureError: () => new Error("Failed to extract Terms of Service data."),
  });

  const parsedTosUrl = new URL(tosUrl);

  return {
    output: { ...output, source_url: tosUrl },
    provenance: { source: parsedTosUrl.hostname, fetched_at: new Date().toISOString() },
  };
});
