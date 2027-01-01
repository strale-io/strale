import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { extractJsonObject } from "./lib/llm-json.js";
import type Anthropic from "@anthropic-ai/sdk";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import {
  MAX_DECODED_DOCUMENT_BYTES,
  checkedBase64,
  readBodyWithLimit,
} from "../lib/resource-limits.js";
import { messageText } from "../lib/llm-response.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("contract-extract", async (input: CapabilityInput) => {
  const pdfUrl = (input.pdf_url as string)?.trim() ?? (input.url as string)?.trim();
  const rawBase64 = (input.base64 as string)?.trim();
  const text = (input.text as string)?.trim();

  if (!pdfUrl && !rawBase64 && !text) {
    throw new Error("'pdf_url', 'base64', or 'text' is required.");
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const client = createAnthropicClient({ apiKey });
  const messages: Anthropic.MessageParam[] = [];

  if (rawBase64) {
    // #412: normalised, measured, and refused-if-oversized in one step; the
    // returned string is the one that was measured — sniffed and sent as-is.
    const base64 = checkedBase64(rawBase64, MAX_DECODED_DOCUMENT_BYTES);
    const mediaType = detectMediaType(base64);
    if (mediaType === "application/pdf") {
      messages.push({
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } },
          { type: "text", text: EXTRACT_PROMPT },
        ],
      });
    } else {
      messages.push({
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType as "image/png" | "image/jpeg", data: base64 } },
          { type: "text", text: EXTRACT_PROMPT },
        ],
      });
    }
  } else if (pdfUrl) {
    // F-0-006: safeFetch validates + refuses DNS-rebinding and redirect-to-private.
    const res = await safeFetch(pdfUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      await discardBody(res, "contract-extract: non-2xx");
      throw new Error(`Failed to fetch document: HTTP ${res.status}`);
    }
    // #412: streamed with a cap, not arrayBuffer() — a post-buffer length
    // check bounds nothing because the bytes are already resident. The refusal
    // names the field the caller actually used.
    const buf = await readBodyWithLimit(
      res,
      MAX_DECODED_DOCUMENT_BYTES,
      input.pdf_url ? "pdf_url" : "url",
    );
    const contentType = res.headers.get("content-type") ?? "";

    if (contentType.includes("pdf")) {
      messages.push({
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } },
          { type: "text", text: EXTRACT_PROMPT },
        ],
      });
    } else {
      const mediaType = contentType.includes("jpeg") ? "image/jpeg" : "image/png";
      messages.push({
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: buf.toString("base64") } },
          { type: "text", text: EXTRACT_PROMPT },
        ],
      });
    }
  } else {
    messages.push({ role: "user", content: `${EXTRACT_PROMPT}\n\nContract text:\n${wholeText(text!, 100000, "text", "the contract text")}` });
  }

  const r = await client.messages.create({
    model: MODELS.capability_default.id,
    max_tokens: 4000,
    messages,
  });

  // Cut off mid-JSON: the input was too much for one answer, not a fault of ours.
  if (r.stop_reason === "max_tokens") {
    throw new CapabilityRefusalError(
      "Extraction result too large for one call: the output exceeded the per-call budget before completing. Send the contract in shorter parts.",
    );
  }
  const responseText = messageText(r).trim();
  const output = extractJsonObject(responseText);
  if (!output) throw new Error("Failed to extract contract data.");
  output.disclaimer = "AI-extracted summary. Not legal advice. Verify all terms against the original document.";

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});

function detectMediaType(b64: string): string {
  if (b64.startsWith("JVBERi")) return "application/pdf";
  if (b64.startsWith("/9j")) return "image/jpeg";
  return "image/png";
}

const EXTRACT_PROMPT = `Extract structured data from this contract/legal document. Return ONLY valid JSON.

{
  "document_type": "string (e.g. NDA, SaaS Agreement, Employment Contract, Service Agreement)",
  "parties": [{"name": "party name", "role": "role (e.g. Provider, Client, Employer)"}],
  "effective_date": "date or null",
  "termination_date": "date or null",
  "key_obligations": [{"party": "who", "obligation": "what"}],
  "payment_terms": {"amount": "string or null", "frequency": "string or null", "due_date": "string or null"},
  "liability_caps": ["liability limitations"],
  "termination_clauses": ["how the contract can be terminated"],
  "governing_law": "jurisdiction or null",
  "renewal_terms": "auto-renewal details or null",
  "confidentiality": "summary of confidentiality terms or null",
  "unusual_clauses": ["anything non-standard or noteworthy"],
  "summary": "2-3 sentence summary of the contract"
}`;
