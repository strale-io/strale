import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { extractJsonObject } from "./lib/llm-json.js";
import { assertTargetAllowed } from "../lib/tos-blocklist.js";
import { fetchRenderedHtml, htmlToText } from "./lib/browserless-extract.js";
import { getBrowserlessConfig } from "./lib/browserless-extract.js";
import type Anthropic from "@anthropic-ai/sdk";
import { buildBrowserlessRequestUrl } from "../lib/browserless-launch.js";
import { browserlessFetch } from "../lib/metered-vendor-fetch.js";
import { STRALE_USER_AGENT } from "../lib/site-access.js";
import { assertRenderedTargetAllowed } from "./lib/web-provider.js";
import { MAX_DECODED_IMAGE_BYTES, readBodyWithLimit } from "../lib/resource-limits.js";
import { messageText } from "../lib/llm-response.js";
import { toFetchUrl } from "../lib/target-input.js";

registerCapability("landing-page-roast", async (input: CapabilityInput) => {
  const url = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!url) throw new Error("'url' is required.");

  const fullUrl = toFetchUrl(url);
  // ToS gate BEFORE the screenshot leg — it fired ahead of the gated render
  // path (legal audit 2026-08-12).
  assertTargetAllowed(fullUrl);

  // Page text first (DEC-20261023-A): fetchRenderedHtml checks robots.txt and
  // stops at a site's block, so a refused page is never screenshotted.
  const html = await fetchRenderedHtml(fullUrl);
  const pageText = htmlToText(html).slice(0, 6000);

  // Get screenshot via Browserless
  const { url: blessUrl, key } = getBrowserlessConfig();
  // unguarded-fetch-ok: our Browserless /screenshot endpoint; caller URL gated by assertTargetAllowed above
  const screenshotRes = await browserlessFetch(buildBrowserlessRequestUrl(blessUrl, "/screenshot", key), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: fullUrl,
      // DEC-20261023-A: honest identification on the Browserless route.
      userAgent: STRALE_USER_AGENT,
      gotoOptions: { waitUntil: "networkidle0", timeout: 20000 },
      options: { fullPage: false, type: "png" },
    }),
    signal: AbortSignal.timeout(30000),
  });

  if (!screenshotRes.ok) throw new Error(`Browserless screenshot failed: HTTP ${screenshotRes.status}`);
  await assertRenderedTargetAllowed(fullUrl, screenshotRes);
  // #426: streamed with a cap. This is a viewport-only screenshot (fullPage:
  // false at a fixed viewport), so it is naturally small — and it is sent to
  // Anthropic as a base64 image block, whose effective limit is ~3.75 MiB
  // binary. The platform image cap (4 MiB) is marginally looser, so a render
  // in the 3.75-4 MiB sliver still fails upstream with a vendor error; the
  // cap's job is bounding the buffer and naming the caller's field for
  // everything beyond it.
  const screenshotBuf = await readBodyWithLimit(
    screenshotRes,
    MAX_DECODED_IMAGE_BYTES,
    "url",
    "a page whose screenshot is",
  );
  const screenshotB64 = screenshotBuf.toString("base64");


  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const client = createAnthropicClient({ apiKey });
  const r = await client.messages.create({
    model: MODELS.capability_default.id,
    max_tokens: 1500,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: screenshotB64 },
          },
          {
            type: "text",
            text: `You are a conversion rate optimization expert. Analyze this landing page screenshot and text content. Return ONLY valid JSON.

URL: ${fullUrl}

Page text (first 6000 chars):
${pageText}

Return JSON:
{
  "overall_score": <1-100>,
  "headline_effectiveness": <1-100>,
  "cta_clarity": <1-100>,
  "value_proposition_score": <1-100>,
  "trust_signals": ["list of trust signals found"],
  "issues": ["list of conversion-killing issues"],
  "suggestions": ["prioritized improvement suggestions"],
  "mobile_readiness": "good/fair/poor",
  "summary": "2-3 sentence overall assessment"
}`,
          },
        ],
      },
    ],
  });

  const responseText = messageText(r).trim();
  const output = extractJsonObject(responseText);
  if (!output) throw new Error("Failed to analyze landing page.");
  output.url = fullUrl;
  output.disclaimer = "AI-generated analysis. Results reflect automated assessment, not guaranteed conversion outcomes.";

  return {
    output,
    provenance: { source: "claude-vision", fetched_at: new Date().toISOString() },
  };
});
