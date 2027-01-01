import sharp, { type Metadata } from "sharp";
import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { extractJsonObject } from "./lib/llm-json.js";
import type Anthropic from "@anthropic-ai/sdk";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import {
  MAX_DECODED_IMAGE_BYTES,
  checkedBase64,
  readBodyWithLimit,
} from "../lib/resource-limits.js";
import { messageText } from "../lib/llm-response.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { OWN_AI_ACCOUNT_RE } from "../lib/transaction-failure-taxonomy.js";
import { assertNotBlockStatus } from "../lib/site-access.js";

// URL inputs are fetched by US via safeFetch and sent to Anthropic as base64.
// Two reasons (P1, 2026-08-12): (a) Anthropic's own URL fetcher fails on
// hosts that gate unknown UAs (observed: upload.wikimedia.org → "Unable to
// download the file"), which made results depend on a third party's fetch
// policy; (b) the previous 'type: url' source meant Anthropic fetched from
// their network, outside our SSRF controls — the old F-0-006 Bucket D
// residual risk, now closed instead of accepted.

// The 4 MiB cap is the shared MAX_DECODED_IMAGE_BYTES, the value this
// capability originally declared. It is about 5.6 MB once base64-encoded; the
// provider takes 10 MB (platform.claude.com, "Vision", read 2026-12-24).

/** The provider refuses an image with a longer side (same page). */
const MAX_IMAGE_SIDE = 8000;

type ImageMediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/** Identify an Anthropic-supported image from its signature, never its label. */
export function sniffImageMediaType(bytes: Uint8Array): ImageMediaType | null {
  const startsWith = (...signature: number[]) =>
    signature.every((byte, index) => bytes[index] === byte);

  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (
    startsWith(0x47, 0x49, 0x46, 0x38, 0x37, 0x61) ||
    startsWith(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)
  ) return "image/gif";
  if (
    startsWith(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  return null;
}

/** What a file that is not one of the four accepted types is, in the caller's words; null when unknown. */
function describeOtherFile(bytes: Buffer): string | null {
  if (bytes.length === 0) return "the file is empty";
  const head = bytes.subarray(0, 1024).toString("latin1");
  if (head.slice(4, 8) === "ftyp") {
    const brands = head.slice(8, 40);
    if (/avi[fs]/.test(brands)) return "this is an AVIF file";
    if (/hei[cxms]|hev[cxms]|mif1|msf1/.test(brands)) return "this is a HEIC file";
    return null;
  }
  if (head.startsWith("II*\0") || head.startsWith("MM\0*")) return "this is a TIFF file";
  if (head.startsWith("BM") && head.slice(6, 10) === "\0\0\0\0") return "this is a BMP file";
  if (head.startsWith("%PDF-")) return "this is a PDF file, which 'pdf-extract' reads";
  if (/<(?:!doctype html|html|head|body)[\s>]/i.test(head)) return "this is a web page";
  if (/<svg[\s>]/i.test(head)) return "this is an SVG file";
  return null;
}

/**
 * Settle whether the provider can take this file before paying for a call. The
 * type and the size in pixels are read from the bytes, never from a label.
 * Only the header is parsed, and only after the signature check, so none of
 * sharp's SVG or HEIF code sees a caller's file (see resource-limits.ts).
 * Damage further into the file is left to the provider, which refuses it with
 * a 400 that costs nothing.
 *
 * Returns the type, or the problem in words that follow the field's name.
 */
async function checkImage(bytes: Buffer): Promise<{ mediaType: ImageMediaType } | { problem: string }> {
  const mediaType = sniffImageMediaType(bytes);
  if (!mediaType) {
    const found = describeOtherFile(bytes);
    return { problem: `must be a PNG, JPEG, GIF or WebP image${found ? `; ${found}` : ""}.` };
  }

  let header: Metadata;
  try {
    // `failOn`: reading a GIF's header also walks its later blocks, and damage
    // there must not refuse a file whose first frame is complete.
    header = await sharp(bytes, { limitInputPixels: false, failOn: "none" }).metadata();
  } catch (err) {
    // degraded-ok: nothing is swallowed; both callers throw the returned problem as an uncharged refusal, and any other error is rethrown
    if (!/^Input buffer (?:has corrupt header|contains unsupported image format)/.test((err as Error).message)) throw err;
    return { problem: "must be a complete image; this file is damaged or cut off." };
  }
  if (Math.max(header.width, header.height) > MAX_IMAGE_SIDE) {
    return {
      problem: `must be an image of ${MAX_IMAGE_SIDE} pixels or less per side; ` +
        `this one is ${header.width}x${header.height}, so resize it or split it.`,
    };
  }
  return { mediaType };
}

function hasValidBase64Syntax(data: string): boolean {
  if (!data || data.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return false;
  const paddingAt = data.indexOf("=");
  if (paddingAt < 0) return true;
  return data.length % 4 === 0 && paddingAt >= data.length - 2;
}

registerCapability("image-to-text", async (input: CapabilityInput) => {
  const imageUrl = (input.image_url as string) ?? (input.url as string) ?? undefined;
  const base64Input = (input.base64 as string) ?? undefined;

  if (!imageUrl && !base64Input) {
    throw new Error("'image_url' or 'base64' is required.");
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  // Build image content block
  let imageContent: Anthropic.ImageBlockParam;

  if (base64Input) {
    // #412: this path used to be entirely unchecked — the 4 MiB cap applied
    // only to the URL branch, and only after the bytes were buffered.
    // Normalised, measured, and refused-if-oversized in one step; the returned
    // string is the one that was measured.
    const data = checkedBase64(base64Input, MAX_DECODED_IMAGE_BYTES);
    const checked = data && !hasValidBase64Syntax(data)
      ? { problem: "must be a PNG, JPEG, GIF or WebP image." }
      : await checkImage(Buffer.from(data, "base64"));
    if ("problem" in checked) {
      throw inputRefusal(
        `'base64' ${checked.problem}`,
        "base64",
        "Send 'base64' as a whole PNG, JPEG, GIF or WebP image of at most 8000 pixels per side, base64-encoded, with or without a data: header.",
      );
    }

    imageContent = {
      type: "image",
      source: { type: "base64", media_type: checked.mediaType, data },
    };
  } else {
    const resp = await safeFetch(imageUrl!, {
      headers: { Accept: "image/*" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
      await discardBody(resp, "image-to-text: non-2xx");
      // The site refusing automated access is its rule, not a bad address.
      assertNotBlockStatus(imageUrl!, resp.status);
      throw new Error(
        `Could not fetch image: HTTP ${resp.status} from the provided image_url.` +
          (resp.status >= 400 && resp.status < 500 ? " Check the URL is correct and publicly accessible." : ""),
      );
    }
    // #412: streamed with a cap, not arrayBuffer() — the old check here ran
    // AFTER the full response was buffered, so it reported the limit without
    // enforcing it.
    const buf = await readBodyWithLimit(
      resp,
      MAX_DECODED_IMAGE_BYTES,
      input.image_url ? "image_url" : "url",
    );
    const checked = await checkImage(buf);
    if ("problem" in checked) {
      throw inputRefusal(
        `'image_url' ${checked.problem}`,
        "image_url",
        "Send 'image_url' as the direct URL of a whole PNG, JPEG, GIF or WebP image of at most 8000 pixels per side, not of the page that shows it.",
      );
    }
    imageContent = {
      type: "image",
      source: {
        type: "base64",
        media_type: checked.mediaType,
        data: buf.toString("base64"),
      },
    };
  }

  const client = createAnthropicClient({ apiKey });
  const ask = () =>
    client.messages.create({
      model: MODELS.capability_default.id,
      max_tokens: 4000,
      messages: [
        {
          role: "user",
          content: [
            imageContent,
            {
              type: "text",
              text: `Extract ALL text from this image. This is an OCR task.

Return ONLY valid JSON:
{
  "text": "the full extracted text, preserving layout where possible",
  "confidence": "high/medium/low",
  "language_detected": "primary language of the text",
  "text_type": "printed/handwritten/mixed/screenshot"
}

If no text is found, return {"text": "", "confidence": "high", "language_detected": null, "text_type": null}.`,
            },
          ],
        },
      ],
    });

  // One plain retry when the model's answer is not JSON: that is a model slip,
  // not a property of the image, and a second ask usually parses.
  let output: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt < 2 && !output; attempt++) {
    let r: Awaited<ReturnType<typeof ask>>;
    try {
      r = await ask();
    } catch (err) {
      // Anthropic rejecting the image itself (damaged past the header, say) is
      // the caller's image. Our account being out of money is also a 400, and
      // stays ours: the taxonomy and the alert read it from the raw error.
      const { status, message = "" } = err as { status?: number; message?: string };
      if (status === 400 && !OWN_AI_ACCOUNT_RE.test(message) && /image/i.test(message)) {
        throw base64Input
          ? inputRefusal("'base64' must be an image the model can read.", "base64", "Send 'base64' as an undamaged PNG, JPEG, GIF or WebP image, base64-encoded. Check that it opens in an image viewer.")
          : inputRefusal("'image_url' must be an image the model can read.", "image_url", "Send 'image_url' as the URL of an undamaged PNG, JPEG, GIF or WebP image. Check that it opens in an image viewer.");
      }
      throw err;
    }
    output = extractJsonObject(messageText(r).trim());
  }
  // "Failed to extract" is the wording the failure taxonomy counts against the
  // capability: the image was fine and our extraction did not produce a result.
  if (!output) throw new Error("Failed to extract text from the image: the model's answer was not valid JSON.");

  return {
    output,
    provenance: { source: "claude-vision", fetched_at: new Date().toISOString() },
  };
});
