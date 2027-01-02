import { apiError, type ApiError } from "../errors.js";

/** The documented call: a body that works as it stands. */
const EXAMPLE = { capability_slug: "iban-validate", inputs: { iban: "DE89370400440532013000" }, max_price_cents: 5 };

/** Compared without case and punctuation: dryRun, dry-run. The same names as in packages/mcp-server. */
const DRY_RUN = /^(is)?dryrun$/;
/** maxPriceCents, max_price, max-cost-eur, price_limit. */
const PRICE_LIMIT =
  /^(max(imum)?(total)?(price|cost|spend)|(price|cost|spend(ing)?)(max|limit|cap))(in)?(eur|euros?)?(cents?)?$/;
/** Names sent for `capability_slug`. */
const SLUG_NAMES = ["slug", "capability", "capabilitySlug", "capability-slug"];

const NOT_RUN = "Nothing ran and nothing was charged.";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function kindOf(value: unknown): string {
  return Array.isArray(value) ? "a list" : typeof value === "string" ? "text" : `a ${typeof value}`;
}

const refuse = (message: string, fix: string, more: Record<string, unknown> = {}): { refusal: ApiError } => ({
  refusal: apiError("invalid_request", `${message} ${NOT_RUN}`, { fix, ...more }),
});

/**
 * The JSON body of POST /v1/do or POST /v1/solutions/{slug}/execute, or the
 * HTTP 400 answer for one that cannot mean what its caller wrote.
 *
 * `null` counts as left out for every field. Other unknown fields are ignored,
 * as before: only a misspelt `dry_run` or `max_price_cents` is refused, because
 * ignoring it runs or charges a call the caller meant to hold back.
 */
export function readRunBody(text: string): { body: Record<string, any> } | { refusal: ApiError } {
  if (text.trim() === "") {
    return { refusal: apiError("invalid_request", "Request body is required.", { fix: "Send a JSON object in the request body with Content-Type: application/json." }) };
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // The parser's own message quotes the body, so it is not passed on.
    return refuse("The request body is not valid JSON.", "Check the body for a missing quote or bracket, a comma after the last field, or single quotes.");
  }
  if (!isObject(body)) {
    return refuse(`The request body must be a JSON object, not ${body === null ? "null" : kindOf(body)}.`, "Send one JSON object, as in 'example'.", { example: EXAMPLE });
  }

  for (const [name, value] of Object.entries(body)) {
    if (name === "dry_run" || name === "max_price_cents" || value === null) continue;
    const plain = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const right = DRY_RUN.test(plain) && value !== false ? "dry_run" : PRICE_LIMIT.test(plain) ? "max_price_cents" : null;
    if (right) {
      const sent = name.slice(0, 40);
      return refuse(`'${sent}' is not a field here. Use '${right}'.`,
        right === "dry_run" ? "Send 'dry_run': true to get the price without running anything." : "Send 'max_price_cents' as a positive integer number of euro cents.");
    }
  }
  if (body.dry_run != null && typeof body.dry_run !== "boolean") {
    return refuse(`'dry_run' must be true or false, not ${kindOf(body.dry_run)}.`, "Send 'dry_run': true, without quotes, or leave it out.");
  }
  for (const name of ["task", "capability_slug"]) {
    if (body[name] != null && typeof body[name] !== "string") {
      return refuse(`'${name}' must be text, not ${kindOf(body[name])}.`,
        name === "task" ? "Describe the work in one string." : "Send the slug of one tool from GET /v1/capabilities.");
    }
  }
  if (body.inputs != null && !isObject(body.inputs)) {
    return refuse(`'inputs' must be a JSON object, not ${kindOf(body.inputs)}.`,
      typeof body.inputs === "string" ? "Send 'inputs' as an object, not as text that holds JSON." : "Send 'inputs' as an object with the tool's input fields by name.",
      { example: { inputs: EXAMPLE.inputs } });
  }
  return { body };
}

/** The refusal for a call that names no tool: says which field was sent instead, if one was. */
export function noToolNamed(body: Record<string, unknown>): ApiError {
  const sent = SLUG_NAMES.find((name) => typeof body[name] === "string");
  return sent
    ? apiError("invalid_request", `You sent '${sent}'. Use 'capability_slug'.`, { fix: `Rename '${sent}' to 'capability_slug'.` })
    : apiError("invalid_request", "Either 'task' or 'capability_slug' is required.", { fix: "Send either 'task' describing the work or 'capability_slug' from GET /v1/capabilities." });
}
