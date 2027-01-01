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

registerCapability("resume-parse", async (input: CapabilityInput) => {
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
    if (base64.startsWith("JVBER")) {
      // %PDF- magic: send as a document, not an image.
      messages.push({
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } },
          { type: "text", text: EXTRACT_PROMPT },
        ],
      });
    } else {
      // Use vision for image-based resumes
      const mediaType = base64.startsWith("/9j") ? "image/jpeg" : "image/png";
      messages.push({
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
          { type: "text", text: EXTRACT_PROMPT },
        ],
      });
    }
  } else if (pdfUrl) {
    // F-0-006: safeFetch guards SSRF when fetching a user-supplied PDF URL.
    const res = await safeFetch(pdfUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      await discardBody(res, "resume-parse: non-2xx");
      throw new Error(`Failed to fetch PDF: HTTP ${res.status}`);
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
      // Treat as image
      const mediaType = contentType.includes("jpeg") || contentType.includes("jpg") ? "image/jpeg" : "image/png";
      messages.push({
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: buf.toString("base64") } },
          { type: "text", text: EXTRACT_PROMPT },
        ],
      });
    }
  } else {
    messages.push({ role: "user", content: `${EXTRACT_PROMPT}\n\nResume text:\n${wholeText(text!, 100000, "text", "the resume text")}` });
  }

  const r = await client.messages.create({
    model: MODELS.capability_default.id,
    max_tokens: 4000,
    messages,
  });

  // Cut off mid-JSON: the input was too much for one answer, not a fault of ours.
  if (r.stop_reason === "max_tokens") {
    throw new CapabilityRefusalError(
      "Extraction result too large for one call: the output exceeded the per-call budget before completing. Send a shorter resume.",
    );
  }
  const responseText = messageText(r).trim();
  const parsedOutput = extractJsonObject(responseText);
  if (!parsedOutput) throw new Error("Failed to parse resume.");

  return {
    // Only a name that was returned: adding the key would hide a missing one, and
    // would make a bare {"error": ...} reply look like an answer worth charging for.
    output: "name" in parsedOutput ? { ...parsedOutput, name: candidateName(parsedOutput.name) } : parsedOutput,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});

/** What a model or a template writes where a name should be. */
const NO_NAME = new RegExp(
  "^(?:" +
    "n/?a|none|null|unknown|unnamed|unspecified|anonymous|anonymi[sz]ed|redacted|confidential|not applicable" +
    "|(?:(?:your|full|candidate|candidate's|applicant|first|last) ?)*name(?: here| withheld| redacted| unknown| missing)?" +
    "|no (?:candidate )?name(?: (?:provided|available|specified|given|stated|found|mentioned))?" +
    "|(?:(?:candidate |full )?name )?(?:is )?not (?:provided|available|specified|given|stated|found|mentioned|disclosed)" +
  ")$",
  "i",
);

/**
 * The candidate's name, or null when the text holds none. hr-candidate-screen
 * screens this name and charges for it, so a placeholder must not pass as one.
 */
export function candidateName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  const letters = name.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 2) return null;
  // No placeholder is this long, and trimming a very long run of dots is slow.
  if (name.length > 100) return name;
  return NO_NAME.test(name.replace(/^[\s[(<]+|[\s\])>.]+$/g, "")) ? null : name;
}

const EXTRACT_PROMPT = `Extract structured data from this resume/CV. Return ONLY valid JSON.

{
  "name": "full name, or null if the text gives none",
  "email": "email or null",
  "phone": "phone or null",
  "location": "location or null",
  "linkedin": "LinkedIn URL or null",
  "website": "personal website or null",
  "summary": "professional summary or null",
  "experience": [
    {
      "company": "company name",
      "title": "job title",
      "start_date": "start date",
      "end_date": "end date or 'Present'",
      "highlights": ["key achievements/responsibilities"]
    }
  ],
  "education": [
    {
      "institution": "school name",
      "degree": "degree type and field",
      "start_date": "start or null",
      "end_date": "end or null",
      "gpa": "GPA or null"
    }
  ],
  "skills": ["list of skills"],
  "certifications": ["list of certifications"],
  "languages": ["list of languages"],
  "total_experience_years": <estimated number>
}`;
