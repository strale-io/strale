import { CLIENT_ID } from "./client-id.js";
import { Tool } from "@langchain/core/tools";
import type { CallbackManagerForToolRun } from "@langchain/core/callbacks/manager";
import { Strale, StraleError } from "straleio";

export interface StraleFallbackToolOptions {
  /** Strale API key (starts with sk_) */
  apiKey: string;
  /** Maximum price in EUR per call. Default: 2.00 (€2) */
  maxPrice?: number;
  /** Base URL of the Strale API */
  baseUrl?: string;
  /** Specific capability slug to always use (bypasses task matching) */
  capabilitySlug?: string;
}

// Shown in the tool description. Refused as a key, because a model may copy it.
const EXAMPLE_KEY = "1b4e28ba-2fa1-41d2-883f-b9a761bde3fb";

/** The two forms of the keys that straleio makes, both in lower case. */
const KEY = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-z]{8}-[0-9a-z]{10}-[0-9a-z]{10}";
const MARKS = String.raw`"'\`\u2018\u2019\u201c\u201d<>*()\[\]`;

/**
 * The line at the end of an input that repeats an earlier call. A model may
 * write it with quotes, backticks, brackets, "=", capitals or a full stop. It
 * must be a line of its own, so that nothing is cut from the task's own line.
 */
const KEY_LINE = new RegExp(
  String.raw`\n[ \t]*(?:[-*>] +)?[${MARKS}]*idempotency[\s_-]*key[\s${MARKS}]*[:=][\s${MARKS}]*(${KEY}|none)[${MARKS}.,;:!?]*$`,
  "i",
);
/** Only this much of the end is searched for the line, so a long input costs no time. */
const END = 400;

/** One of our keys, also with a character too many or too few. */
const LIKE_A_KEY = String.raw`(?:[0-9a-f]{6,9}(?:-[0-9a-f]{3,5}){3}-[0-9a-f]{8,14}|(?=[a-z-]*\d)[0-9a-z]{8}-[0-9a-z]{10}-[0-9a-z]{10})`;
/**
 * Other ways to write a repeat: a last line that is only a key, or a short
 * label and a key, and a key after the word "key". A task of one line may end
 * with an identifier of this form, so there the label needs a ":" or the like.
 */
const OTHER_KEY_LINE = new RegExp(
  String.raw`(?:\n[^\n/]{0,30}|^[^0-9a-z\n]*(?:[a-z][a-z _-]{0,30}[^0-9a-z\n/]*[:=(][^0-9a-z\n/]*)?)${LIKE_A_KEY}[^0-9a-z\n]*$|key[^0-9a-z]{0,6}${LIKE_A_KEY}`,
  "i",
);

const KEY_NOT_READ =
  "This text mentions idempotency or ends with what looks like an idempotency key, but not in the form that is read as a key. Nothing was sent, so nothing was charged. " +
  "To collect the result of an earlier call, send its text again and add a line at the end with the idempotency_key that call returned, written like this example:\n" +
  `idempotency_key: ${EXAMPLE_KEY}\n` +
  "For a new paid call, write the text without that word or key, or keep the text and add this line at the end:\n" +
  "idempotency_key: none";

/** Could this input be a repeat that was written in another way? Sent as it is, it would be charged again. */
function mayBeRepeat(input: string): boolean {
  if (/idempoten/i.test(input.replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, ""))) return true;
  const end = input.slice(-END).normalize("NFKC").replace(/[\\\u00ad\u200b-\u200d\u2060\ufeff]/g, "").replace(/[\u2010-\u2015\u2212]/g, "-");
  return OTHER_KEY_LINE.test(end);
}

/** Takes the key lines off the end of an input. Null when it is unclear which call the input repeats. */
function readInput(input: string): { text: string; key?: string } | null {
  const keys = new Set<string>();
  // Trimmed with and without a key, so that the repeat is the same call as the first one.
  let text = input.trimEnd();
  let hasLine = false;
  // There can be several lines, when a repeat is itself repeated.
  for (;;) {
    const line = KEY_LINE.exec(text.length < END ? `\n${text}` : text.slice(-END));
    if (!line) break;
    hasLine = true;
    const key = line[1]!.toLowerCase();
    if (key !== "none") keys.add(key);
    text = text.slice(0, Math.max(0, text.length - line[0].length)).trimEnd();
  }
  if (hasLine ? !text || keys.size > 1 || keys.has(EXAMPLE_KEY) : mayBeRepeat(text)) return null;
  return { text, key: [...keys][0] };
}

export class StraleFallbackTool extends Tool {
  name = "strale_fallback";
  description =
    "Use this tool when you need real-world data you can't access directly — " +
    "company registries, invoice parsing, VAT validation, web data extraction. " +
    "Costs money per call. Describe what you need in plain language. " +
    "If a call returns an idempotency_key without a result, send exactly the same text again and add this line at the end, " +
    "with the returned key in place of the example: you get the result and are not charged again. " +
    "Posts written by other people are not kept, so for those you get only a record of the call.\n" +
    `idempotency_key: ${EXAMPLE_KEY}`;

  private client: Strale;
  private maxPriceCents: number;
  private capabilitySlug?: string;

  constructor(options: StraleFallbackToolOptions) {
    super();
    this.client = new Strale({
      apiKey: options.apiKey,
      clientHeader: CLIENT_ID,
      baseUrl: options.baseUrl,
    });
    this.maxPriceCents = Math.round((options.maxPrice ?? 2.0) * 100);
    this.capabilitySlug = options.capabilitySlug;
  }

  protected async _call(
    input: string,
    _runManager?: CallbackManagerForToolRun,
  ): Promise<string> {
    const read = readInput(input);
    if (!read) return JSON.stringify({ error: true, error_code: "invalid_request", message: KEY_NOT_READ });
    const { text, key } = read;
    try {
      const response = await this.client.do({
        task: this.capabilitySlug ? undefined : text,
        capability_slug: this.capabilitySlug,
        inputs: this.capabilitySlug ? { task: text } : undefined,
        max_price_cents: this.maxPriceCents,
        ...(key ? { idempotency_key: key } : {}),
      });

      return JSON.stringify({
        capability_used: response.capability_used,
        price_cents: response.price_cents,
        output: response.output,
        provenance: response.provenance,
      });
    } catch (err) {
      if (err instanceof StraleError) {
        return JSON.stringify({
          error: true,
          error_code: err.errorCode,
          message: err.message,
          ...(err.details?.idempotency_key ? { idempotency_key: err.details.idempotency_key } : {}),
        });
      }
      throw err;
    }
  }
}
