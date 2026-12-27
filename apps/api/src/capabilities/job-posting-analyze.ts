import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { readPageHtml, ResourceLimitError } from "../lib/resource-limits.js";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { toFetchUrl } from "../lib/target-input.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("job-posting-analyze", async (input: CapabilityInput) => {
  const url = (input.url as string)?.trim();
  let text = (input.text as string)?.trim();

  if (!url && !text) throw new Error("'url' or 'text' is required.");
  // Only the caller's own text is here; a fetched page is cut below.
  if (text) wholeText(text, 8000, "text", "the job posting");

  // Fetch job posting if URL provided
  if (url && !text) {
    const fullUrl = toFetchUrl(url);
    try {
      // F-0-006: safeFetch handles redirect re-validation; the old
      // `redirect: "follow"` was the classic SSRF bypass.
      const res = await safeFetch(fullUrl, {
        headers: { "User-Agent": "Strale/1.0", Accept: "text/html,*/*" },
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        let html = await readPageHtml(res);
        html = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
        html = html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
        html = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
        text = html.trim().slice(0, 10000);
      } else {
        // Body unread on the non-2xx path (#434) — cancel it.
        await discardBody(res, "job-posting-analyze: non-2xx");
      }
    } catch (err) {
      // A size refusal must not become "Could not fetch job posting from URL"
      // (#432). That message is inaccurate — the fetch succeeded — and it is
      // not a recognised refusal, so three oversized pages in a row would
      // open the circuit breaker on a capability that is working correctly.
      if (err instanceof ResourceLimitError) throw err;
      /* fall through */
    }
    if (!text) throw new Error("Could not fetch job posting from URL.");
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 1500,
    prompt: `Analyze this job posting. Return ONLY valid JSON.

Job posting:
"""
${text!.slice(0, 8000)}
"""

Return JSON:
{
  "title": "job title",
  "company": "company name or null",
  "location": "location or null",
  "remote_policy": "remote/hybrid/onsite/not-specified",
  "salary_range": {"min": <number or null>, "max": <number or null>, "currency": "string or null", "period": "annual/monthly/hourly"},
  "salary_source": "stated/estimated",
  "required_skills": ["hard requirements"],
  "preferred_skills": ["nice to haves"],
  "experience_years": {"min": <number or null>, "max": <number or null>},
  "education_requirement": "string or null",
  "benefits": ["listed benefits"],
  "red_flags": ["concerning aspects of the posting"],
  "culture_signals": ["what the posting reveals about company culture"],
  "seniority_level": "entry/mid/senior/lead/principal/executive",
  "employment_type": "full-time/part-time/contract/freelance",
  "summary": "2-3 sentence assessment of this role"
}`,
    truncationGuidance: "Provide a shorter job posting excerpt.",
    parseFailureError: () => new Error("Failed to analyze job posting."),
  });
  if (url) output.source_url = url;

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
