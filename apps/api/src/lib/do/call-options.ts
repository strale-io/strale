/**
 * The options by which a caller says "do not charge me", or "only if".
 *
 * Each paid route reads them here, so that one of them sent to any route is
 * honoured or refused. Read leniently, `"dry_run": "true"` meant a run, and a
 * condition the route does not know meant none: the caller paid for what they
 * had asked not to buy.
 */
import { apiError, type ApiError } from "../errors.js";

/** What each option must be. null means left out, as elsewhere on these routes. */
const VALID = {
  dry_run: ["true or false", (v: unknown) => typeof v === "boolean"],
  require_fresh: ["true or false", (v: unknown) => typeof v === "boolean"],
  max_latency_ms: ["a positive number of milliseconds", (v: unknown) => typeof v === "number" && v > 0],
} as const;

type Option = keyof typeof VALID | "max_price_cents" | "max_total_price_cents";

/** For finding these options where they are not read, as inside `inputs`. `dryRun` is the spelling of camelCase clients. */
export const CALL_OPTION_KEYS: readonly string[] = [
  "dry_run", "dryRun", "require_fresh", "max_latency_ms", "max_price_cents", "max_total_price_cents",
] satisfies (Option | "dryRun")[];

/** Ends every refusal here. "You were not charged" alone could be read as being about an earlier call with the same key. */
export const NOT_RUN = "This request did not run and was not charged. An earlier request with the same Idempotency-Key is not affected.";

/** null is left out, and `false` asks for nothing, so neither needs refusing. */
export const asksForSomething = (value: unknown): boolean => value !== undefined && value !== null && value !== false;

export interface CallOptions {
  dryRun: boolean;
  requireFresh: boolean;
  maxLatencyMs: number | undefined;
}

/** What one route cannot honour: the options, what it runs, and what to do instead. */
export interface Unsupported {
  options: readonly Option[];
  what: string;
  fix: (option: Option) => string;
}

/** The options in a request body, or the 400 that refuses it before anything runs. */
export function readCallOptions(
  body: Record<string, unknown>,
  unsupported: Unsupported,
): { options: CallOptions; refusal?: undefined } | { options?: undefined; refusal: ApiError } {
  // Ignored, it was a run and a charge. Not read as dry_run either: the route has one spelling.
  if (asksForSomething(body.dryRun)) {
    return { refusal: apiError("invalid_request", `'dryRun' is not an option here; its name is 'dry_run'. ${NOT_RUN}`, {
      fix: "Send 'dry_run': true for a quote, or leave 'dryRun' out.",
      charged: false,
    }) };
  }
  for (const [name, [expected, valid]] of Object.entries(VALID)) {
    if (body[name] === undefined || body[name] === null || valid(body[name])) continue;
    return { refusal: apiError("invalid_request", `'${name}' must be ${expected}. ${NOT_RUN}`, {
      fix: `Send '${name}' as ${expected}, without quotes, or leave it out.`,
      charged: false,
    }) };
  }
  const option = unsupported.options.find((name) => asksForSomething(body[name]));
  if (option) {
    return { refusal: apiError("invalid_request", `'${option}' is not supported for ${unsupported.what}. ${NOT_RUN}`, {
      fix: unsupported.fix(option),
      charged: false,
    }) };
  }
  return { options: {
    dryRun: body.dry_run === true,
    requireFresh: body.require_fresh === true,
    maxLatencyMs: typeof body.max_latency_ms === "number" ? Math.round(body.max_latency_ms) : undefined,
  } };
}
