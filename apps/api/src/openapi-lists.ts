/**
 * OpenAPI description of /v1/lists (routes/lists.ts). openapi.ts adds these
 * paths while CHECK_A_LIST_LIVE (lib/lists/config.ts) is 1. Limits come from the
 * constants that enforce them; prices are in the catalogue and in each answer.
 */
import {
  LIST_CHECKS,
  LIST_GROUP_SIZE,
  LIST_KEEP_DAYS,
  LIST_KEY_DAYS,
  LIST_MAX_COLUMNS,
  LIST_MAX_FILE_BYTES,
  LIST_MAX_ROWS,
  LIST_MAX_STORED_PER_ACCOUNT,
  LIST_QUOTE_KEEP_HOURS,
} from "./lib/lists/config.js";

export const listsTag = { name: "lists", description: "Check a CSV file of email addresses, IBANs or websites" };

const integer = (description: string) => ({ type: "integer", description });
const nullable = (type: string, extra: object = {}) => ({ type: [type, "null"], ...extra });
const json = (schema: object) => ({ content: { "application/json": { schema } } });
const ok = (description: string, schema: object) => ({ description, ...json(schema) });

const listProperties = {
  id: { type: "string", format: "uuid" },
  check: nullable("string", { description: `One of: ${LIST_CHECKS.join(", ")}.` }),
  capability_slug: { type: "string", description: "The tool each check calls. Email lists use the cheaper of two." },
  status: { type: "string", enum: ["quoted", "running", "stopped", "done"], description: "quoted: priced and not started." },
  stop_reason: nullable("string", { description: "Why it stopped, such as stopped_by_you, insufficient_balance, price_changed or free_calls_used_up. account_hourly_limit_too_low and key_hourly_limit_too_low: one call costs more than the whole hourly spend limit of the account or of the API key, so waiting does not help." }),
  waiting: nullable("object", {
    description: "Set while a running list is paused. It continues by itself.",
    properties: { reason: { type: "string" }, until: { type: "string", format: "date-time" } },
  }),
  column: { type: "object", properties: { name: nullable("string"), number: integer("Counted from 1.") } },
  rows: integer("Data rows in the file."),
  rows_to_check: integer("Rows with a value to check in the chosen column."),
  checks: integer("Different values. Each is checked once, and every row gets its answer."),
  calls: integer("What is paid for: one call per value, or one per group."),
  checks_per_call: integer(`1, or ${LIST_GROUP_SIZE} when email addresses are checked in groups.`),
  price_cents: integer("Price of one call, in EUR cents."),
  free_calls: integer("Calls that the account's free monthly calls pay for. Not in the maximum."),
  max_total_price_cents: integer("The most the whole list can cost, in EUR cents."),
  checked: integer("Values with an answer."),
  failed: integer("Values that could not be checked."),
  left: integer("Values not checked yet."),
  charged_cents: integer("Charged so far, in EUR cents."),
  created_at: { type: "string", format: "date-time" },
  started_at: nullable("string", { format: "date-time" }),
  finished_at: nullable("string", { format: "date-time" }),
  deleted_after: { type: "string", format: "date-time", description: "When the file and its answers are deleted." },
  file_url: nullable("string", { description: "Where to download the file with the answers. Null until the list has started." }),
};
const listSchema = { type: "object", required: Object.keys(listProperties), properties: listProperties };
const envelope = (schema: object) => ({ type: "object", required: ["list"], properties: { list: schema } });
const uploaded = envelope({
  ...listSchema,
  properties: {
    ...listProperties,
    columns: { type: "array", items: { type: "string" }, description: "The file's columns. Left out when the upload was a repeat." },
    unlikely: integer("Values that do not look like what is being checked. They are checked all the same. Left out when the upload was a repeat."),
  },
});

const idParameter = { name: "id", in: "path" as const, required: true, schema: { type: "string", format: "uuid" } };
const security = [{ BearerAuth: [] }];
const maximum = "The most you accept for the whole list, in EUR cents.";

/** `errorResponse` is openapi.ts's helper, passed in so the two files do not import each other. */
export function listPaths(errorResponse: (code: string, message: string) => object) {
  const errors = {
    "401": errorResponse("unauthorized", "Invalid API key."),
    "429": errorResponse("rate_limited", "List requests are limited to 5 per second per API key."),
  };
  const missing = { "404": errorResponse("not_found", "List not found.") };
  const refusals = {
    "402": errorResponse("insufficient_balance", "This list can cost up to €15.00 and your balance is €2.00. Nothing was charged."),
    "503": errorResponse("capability_unavailable", "This check is not available right now. Nothing was charged."),
  };
  return {
    "/v1/lists": {
      post: {
        tags: ["lists"], summary: "Upload a CSV file to check",
        description:
          "Send the file itself as the body. With max_total_price_cents the list starts at once; if it can cost more, nothing runs and nothing is charged (402 budget_exceeded). Without it the list is only priced. " +
          "Each check is an ordinary paid call at the tool's own price, paid from the balance, free monthly calls first. A call that fails is not charged. " +
          `At most ${LIST_MAX_ROWS} rows, blank ones included, ${LIST_MAX_COLUMNS} columns and ${LIST_MAX_FILE_BYTES} bytes a file, one running list and ${LIST_MAX_STORED_PER_ACCOUNT} stored lists per account. ` +
          `The file and its answers are deleted ${LIST_KEEP_DAYS} days after upload, and a list that was not started after ${LIST_QUOTE_KEEP_HOURS} hours.`,
        security,
        parameters: [
          { name: "check", in: "query" as const, required: true, schema: { type: "string", enum: [...LIST_CHECKS] } },
          { name: "column", in: "query" as const, required: false, description: "Name of the column to check, or its number counted from 1. Found by itself when left out.", schema: { type: "string" } },
          { name: "max_total_price_cents", in: "query" as const, required: false, description: `${maximum} Starts the list.`, schema: { type: "integer", minimum: 0 } },
          { name: "Idempotency-Key", in: "header" as const, required: false, description: `The same key with the same file, check, column and max_total_price_cents returns the same list. With anything else, or once that list is deleted, the key is refused (409 idempotency_key_reused) until ${LIST_KEY_DAYS} days after the upload.`, schema: { type: "string", minLength: 1, maxLength: 255 } },
        ],
        requestBody: { required: true, content: { "text/csv": { schema: { type: "string" }, example: "Name,Email\nStrale,hello@strale.io\n" } } },
        responses: {
          ...errors, ...refusals,
          "200": ok("The list an earlier upload with this Idempotency-Key made", uploaded),
          "201": ok("List made, and started if a maximum was given", uploaded),
          "400": errorResponse("invalid_request", "The file is empty."),
          "409": {
            ...errorResponse("idempotency_key_reused", "This Idempotency-Key was already used for another list. Use a new key. Nothing was run or charged."),
            description: `Nothing was run or charged. The Idempotency-Key was used for another upload (idempotency_key_reused), another list is running (request_in_progress), or the account has ${LIST_MAX_STORED_PER_ACCOUNT} lists stored, the most it can have: delete one and upload again (invalid_request).`,
          },
          "413": { ...errorResponse("invalid_request", "Request body is too large."), description: `The file is larger than ${LIST_MAX_FILE_BYTES} bytes.` },
        },
      },
      get: {
        tags: ["lists"], summary: "List your lists",
        description: "Newest first. An additional key sees only the lists it uploaded; the primary key sees all of the account's.",
        security,
        responses: { ...errors, "200": ok("Your lists", { type: "object", required: ["lists"], properties: { lists: { type: "array", maxItems: LIST_MAX_STORED_PER_ACCOUNT, items: listSchema } } }) },
      },
    },
    "/v1/lists/{id}": {
      get: {
        tags: ["lists"], summary: "Read a list's progress and what it has cost",
        parameters: [idParameter], security,
        responses: { ...errors, ...missing, "200": ok("The list", envelope(listSchema)) },
      },
    },
    "/v1/lists/{id}/start": {
      post: {
        tags: ["lists"], summary: "Start a priced list, or continue a stopped one",
        description: "If the list can cost more than your maximum, or the price has gone up since it was priced, nothing runs and nothing is charged.",
        parameters: [idParameter], security,
        requestBody: { required: true, ...json({
          type: "object", required: ["max_total_price_cents"],
          properties: { max_total_price_cents: { type: "integer", minimum: 0, description: maximum } },
        }) },
        responses: {
          ...errors, ...missing, ...refusals,
          "200": ok("The list", envelope(listSchema)),
          "400": errorResponse("invalid_request", "Send {\"max_total_price_cents\": n}, the most you accept for the whole list in euro cents."),
          "409": {
            ...errorResponse("request_in_progress", "Another list of yours is running. Wait for it or stop it, then start this one."),
            description: "Nothing was charged. Another list is running (request_in_progress), or the price has gone up or fewer free calls are left than when the list was priced: upload the file again (budget_exceeded).",
          },
        },
      },
    },
    "/v1/lists/{id}/stop": {
      post: {
        tags: ["lists"], summary: "Stop a running list",
        description: "No new call starts. Calls already on their way finish, and are charged if they succeed.",
        parameters: [idParameter], security,
        responses: { ...errors, ...missing, "200": ok("The list", envelope(listSchema)) },
      },
    },
    "/v1/lists/{id}/delete": {
      post: {
        tags: ["lists"], summary: "Delete a list, its file and its answers",
        description: "Works in every status. Deleting a running list stops it: no new call starts, but calls already on their way finish and are charged if they succeed. To see what they cost, stop the list and wait for them before deleting it.",
        parameters: [idParameter], security,
        responses: { ...errors, ...missing, "200": ok("Deleted", { type: "object", required: ["id", "deleted"], properties: { id: { type: "string", format: "uuid" }, deleted: { type: "boolean" } } }) },
      },
    },
    "/v1/lists/{id}/file": {
      get: {
        tags: ["lists"], summary: "Download the file with the answers so far",
        description: "The uploaded file with the answers in added columns.",
        parameters: [idParameter], security,
        responses: {
          ...errors, ...missing,
          "200": { description: "The CSV file", content: { "text/csv": { schema: { type: "string" } } } },
          "400": errorResponse("invalid_request", "This list has not been started, so there are no answers to download yet."),
        },
      },
    },
  };
}
