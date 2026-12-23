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
 * write it with quotes, backticks, brackets, "=", capitals or a full stop. If
 * that were not read, the repeat would be a new paid call.
 */
const KEY_LINE = new RegExp(
  String.raw`(?:^|\s)(?:(?<=(?:^|\n)[ \t]*)[-*>] +)?[${MARKS}]*idempotency[\s_-]*key[\s${MARKS}]*[:=][\s${MARKS}]*(${KEY}|none)[${MARKS}.,;:!?]*\s*$`,
  "i",
);
const MENTIONS_KEY = /idempotency[\s_-]*key/i;

const KEY_NOT_READ =
  "This text mentions an idempotency key but does not end with one key from an earlier call. Nothing was sent, so nothing was charged. " +
  "To collect the result of an earlier call, send its text again and add the idempotency_key that call returned as the last line, written like this example:\n" +
  `idempotency_key: ${EXAMPLE_KEY}\n` +
  "For a new paid call whose text only mentions these words, add this last line instead:\n" +
  "idempotency_key: none";

/** Takes the key lines off the end of an input. Null when it is unclear which call the input repeats. */
function readInput(input: string): { text: string; key?: string } | null {
  const keys = new Set<string>();
  let text = input;
  let hasLine = false;
  // There can be several lines, when a repeat is itself repeated.
  for (let line = KEY_LINE.exec(text); line; line = KEY_LINE.exec(text)) {
    hasLine = true;
    const key = line[1]!.toLowerCase();
    if (key !== "none") keys.add(key);
    text = text.slice(0, line.index);
  }
  if (keys.size > 1 || keys.has(EXAMPLE_KEY) || (!hasLine && MENTIONS_KEY.test(input))) return null;
  // Trimmed with and without a key, so that the repeat is the same call as the first one.
  return { text: text.trimEnd(), key: [...keys][0] };
}

export class StraleFallbackTool extends Tool {
  name = "strale_fallback";
  description =
    "Use this tool when you need real-world data you can't access directly — " +
    "company registries, invoice parsing, VAT validation, web data extraction. " +
    "Costs money per call. Describe what you need in plain language. " +
    "If a call returns an idempotency_key without a result, send exactly the same text again and add that key " +
    "as the last line: you get the result and are not charged again. With an example key, the line is:\n" +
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
