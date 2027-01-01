import { createAnthropicClient } from "../lib/anthropic-client.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { MODELS } from "../lib/models.js";
import type Anthropic from "@anthropic-ai/sdk";
import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { extractJsonObject, isEmptyExtraction } from "./lib/llm-json.js";
import {
  MAX_DECODED_DOCUMENT_BYTES,
  checkedBase64,
  readBodyWithLimit,
} from "../lib/resource-limits.js";
import { messageText } from "../lib/llm-response.js";
import { unreadablePdfRefusal } from "../lib/unreadable-pdf.js";

registerCapability("pdf-extract", async (input: CapabilityInput) => {
  const url = input.url as string | undefined;
  const base64Input = input.base64 as string | undefined;
  const extract = (input.extract as string) || (input.task as string) || "";

  if (!url && !base64Input) {
    throw inputRefusal("'url' or 'base64' is required. Provide a URL to a PDF or a base64-encoded PDF.", "url", "Send 'url' as an HTTP or HTTPS PDF URL or 'base64' as a base64-encoded PDF.");
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required for pdf-extract.");

  // Get PDF content as base64
  let pdfBase64: string;
  let sourceInfo: string;

  if (url) {
    // F-0-006: safeFetch validates scheme + IP (including redirect hops)
    // and refuses DNS rebinding. The old local URL/scheme check was
    // redundant with safeFetch's own validation.
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw inputRefusal(`Invalid URL: "${url}".`, "url", "Send 'url' as an absolute HTTP or HTTPS URL to a PDF.");
    }

    const response = await safeFetch(url, {
      signal: AbortSignal.timeout(20000),
      headers: { "User-Agent": "Strale/1.0 pdf-extract" },
    });
    if (!response.ok) {
      await discardBody(response, "pdf-extract: non-2xx");
      throw new Error(`Failed to fetch PDF: HTTP ${response.status}`);
    }
    // #412: streamed with a cap, not arrayBuffer() — by the time arrayBuffer
    // resolves the bytes are already resident, so a length check afterwards
    // bounds nothing.
    const buf = await readBodyWithLimit(response, MAX_DECODED_DOCUMENT_BYTES, "url");
    pdfBase64 = buf.toString("base64");
    sourceInfo = `pdf-extract:url:${parsedUrl.hostname}`;
  } else {
    // #412: normalised, measured, and refused-if-oversized in one step; the
    // returned string is the one that was measured.
    pdfBase64 = checkedBase64(base64Input!, MAX_DECODED_DOCUMENT_BYTES);
    sourceInfo = "pdf-extract:base64";
  }

  const extractionPrompt = extract
    ? `Extract the following data from this PDF document and return it as structured JSON:\n\n${extract}`
    : "Extract the main content and key data from this PDF document and return it as structured JSON.";

  const client = createAnthropicClient({ apiKey });

  const response = await client.messages.create({
    model: MODELS.capability_default.id,
    max_tokens: 4000,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "document",
            source: { type: "base64", media_type: "application/pdf", data: pdfBase64 },
          } as any,
          {
            type: "text",
            text: `${extractionPrompt}\n\nReturn ONLY valid JSON. No markdown, no explanation, no code fences. Just the JSON object.`,
          },
        ],
      },
    ],
  }).catch((err: unknown) => {
    throw unreadablePdfRefusal(err, url ? "url" : "base64") ?? err;
  });

  const responseText =
    messageText(response);

  const parsed = extractJsonObject(responseText);
  if (!parsed) {
    throw new Error(`Failed to parse extraction result as JSON. Raw: ${responseText.slice(0, 300)}`);
  }

  if (isEmptyExtraction(parsed)) {
    throw new Error(
      `No data could be extracted from this PDF. It may be unreadable (scanned or ` +
        `low-quality), or contain nothing matching the requested extraction.`,
    );
  }

  return {
    output: {
      data: parsed,
      source_url: url || null,
    },
    provenance: {
      source: sourceInfo,
      fetched_at: new Date().toISOString(),
    },
  };
});
