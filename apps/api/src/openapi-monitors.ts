/**
 * OpenAPI description of /v1/monitors (routes/monitors.ts).
 *
 * Kept apart from openapi.ts because publishing it is part of launching paid
 * monitors: openapi.ts adds these paths to the public document only when
 * STRALE_MONITORS_ENABLED is "true" (lib/monitors/config.ts), never in the
 * internal mode. Limits come from the code that enforces them.
 */
import {
  MAX_INTERVAL_SECONDS,
  MAX_MONITORS_PER_ACCOUNT,
  MAX_MONTHLY_CAP_CENTS,
  MIN_INTERVAL_SECONDS,
  monitorableSlugs,
} from "./lib/monitors/config.js";

export const monitorsTag = { name: "monitors", description: "Paid recurring checks with a monthly spending cap" };

const nullable = (type: string, extra: object = {}) => ({ type: [type, "null"], ...extra });
const json = (schema: object) => ({ content: { "application/json": { schema } } });
const ok = (description: string, schema: object) => ({ description, ...json(schema) });

const capability_slug = { type: "string", enum: monitorableSlugs(), description: "The tool to run. Only these tools can be monitored, and only while GET /v1/capabilities lists them." };
const inputs = { type: "object", additionalProperties: true, description: "The tool's input, the same on every run. See the tool's input_schema at GET /v1/capabilities/{slug}." };
const interval_seconds = {
  type: "integer", minimum: MIN_INTERVAL_SECONDS, maximum: MAX_INTERVAL_SECONDS,
  description: "Seconds between runs. Some tools have a longer minimum (whois-lookup: 86400).", example: 86_400,
};
const monthly_cap_cents = {
  type: "integer", minimum: 1, maximum: MAX_MONTHLY_CAP_CENTS,
  description: "The most this monitor may be charged in one calendar month (UTC), in EUR cents. At least the price of one run. A run that would pass it is skipped, not charged, and the monitor pauses.",
  example: 500,
};
const webhookDescription = "HTTPS URL told when a watched value changes or the monitor pauses. Signed with the account's secret from GET /v1/jobs/webhook-secret; carries ids and the names of the changed fields, never the tool's output.";

const monitorProperties = {
  id: { type: "string", format: "uuid" },
  name: nullable("string"),
  capability_slug: { type: "string" },
  inputs: { type: "object", additionalProperties: true },
  interval_seconds: { type: "integer" },
  price_cents: { type: "integer", description: "The most one run costs, in EUR cents: the tool's price when the monitor was created. If the tool's price rises above it, the monitor pauses instead." },
  monthly_cap_cents: { type: "integer" },
  webhook_url: nullable("string", { format: "uri" }),
  status: { type: "string", enum: ["active", "paused"] },
  pause_reason: nullable("string", {
    description: "Why it is paused: paused_by_user, monthly_cap_reached, insufficient_balance, api_key_revoked, key_total_cap_reached, price_changed, capability_unavailable or invalid_input.",
  }),
  next_run_at: nullable("string", { format: "date-time", description: "Null while paused." }),
  last_run_at: nullable("string", { format: "date-time" }),
  created_at: { type: "string", format: "date-time" },
};
const monitorSchema = { type: "object", required: Object.keys(monitorProperties), properties: monitorProperties };
const monitorWithSpend = {
  type: "object", required: [...monitorSchema.required, "billed_this_month_cents"],
  properties: { ...monitorProperties, billed_this_month_cents: { type: "integer", description: "Charged so far this calendar month (UTC), in EUR cents." } },
};
const envelope = (schema: object) => ({ type: "object", required: ["monitor"], properties: { monitor: schema } });

const runSchema = {
  type: "object",
  properties: {
    id: { type: "string", format: "uuid" },
    scheduled_for: { type: "string", format: "date-time" },
    state: { type: "string", enum: ["dispatching", "completed", "failed", "skipped"] },
    outcome: nullable("string", { description: "ok, or why the run failed or was skipped." }),
    transaction_id: nullable("string", { description: "The run's transaction; read its output at GET /v1/transactions/{id}." }),
    billed_cents: { type: "integer", description: "0 unless the run completed." },
    changed_fields: { type: "array", items: { type: "string" }, description: "Watched fields that differ from the previous successful run. Empty on the first run." },
    alert_state: { type: "string", enum: ["none", "pending", "delivered", "failed", "cancelled", "expired"], description: "expired: not sent within a day of the run, so dropped. The alert of a pause that still lasts is kept." },
    finished_at: nullable("string", { format: "date-time" }),
  },
};

const idParameter = { name: "id", in: "path" as const, required: true, schema: { type: "string", format: "uuid" } };
const security = [{ BearerAuth: [] }];

/** `errorResponse` is openapi.ts's helper, passed in so the two files do not import each other. */
export function monitorPaths(errorResponse: (code: string, message: string) => object) {
  const errors = {
    "401": errorResponse("unauthorized", "Invalid API key."),
    "429": errorResponse("rate_limited", "Monitor requests are limited to 5 per second per API key."),
  };
  const missing = { "404": errorResponse("not_found", "Monitor not found.") };
  return {
    "/v1/monitors": {
      post: {
        tags: ["monitors"], summary: "Create a paid recurring monitor",
        description:
          "Runs one tool with a fixed input on an interval and reports when a watched value changes. Each run is an ordinary paid call: it is charged at the tool's price from the wallet when it completes, and a failed or skipped run is not charged. " +
          `The first run is due at once. Creating the monitor makes a check that is not charged. At most ${MAX_MONITORS_PER_ACCOUNT} monitors per account. A monitor created with an additional key spends under that key's caps.`,
        security,
        requestBody: { required: true, ...json({
          type: "object", additionalProperties: false,
          required: ["capability_slug", "inputs", "interval_seconds", "monthly_cap_cents"],
          properties: {
            capability_slug, inputs, interval_seconds, monthly_cap_cents,
            webhook_url: nullable("string", { format: "uri", description: webhookDescription }),
            name: { type: "string", maxLength: 120 },
          },
        }) },
        responses: {
          ...errors,
          "201": ok("Monitor created", envelope(monitorSchema)),
          "400": errorResponse("invalid_request", "'monthly_cap_cents' is below the price of one run (2)."),
          "404": errorResponse("not_found", "Tool 'uptime-check' is not available."),
        },
      },
      get: {
        tags: ["monitors"], summary: "List your monitors",
        description: "Newest first. An additional key sees only the monitors it created; the primary key sees all of the account's.",
        security,
        responses: { ...errors, "200": ok("Your monitors", { type: "object", required: ["monitors"], properties: { monitors: { type: "array", maxItems: MAX_MONITORS_PER_ACCOUNT, items: monitorSchema } } }) },
      },
    },
    "/v1/monitors/{id}": {
      get: {
        tags: ["monitors"], summary: "Read one monitor and what it has cost this month",
        parameters: [idParameter], security,
        responses: { ...errors, ...missing, "200": ok("The monitor", envelope(monitorWithSpend)) },
      },
      patch: {
        tags: ["monitors"], summary: "Change a monitor's cap, interval, webhook or name",
        description:
          "Omitted fields stay unchanged. The tool, its input and the price per run cannot be changed; create a new monitor instead. " +
          "Lowering the cap below what is already charged this month refunds nothing: the next due run is skipped and the monitor pauses. A run already started still finishes and is charged if it completes. " +
          "A new interval counts from the last run. A paused monitor stays paused; resume it with POST /v1/monitors/{id}/resume.",
        parameters: [idParameter], security,
        requestBody: { required: true, ...json({
          type: "object", additionalProperties: false, minProperties: 1,
          properties: {
            monthly_cap_cents, interval_seconds,
            webhook_url: nullable("string", { format: "uri", description: `${webhookDescription} Null removes it and cancels alerts not yet sent.` }),
            name: nullable("string", { maxLength: 120, description: "Null removes it." }),
          },
        }) },
        responses: {
          ...errors, ...missing,
          "200": ok("The changed monitor", envelope(monitorWithSpend)),
          "400": errorResponse("invalid_request", "'monthly_cap_cents' is below the price of one run (2)."),
        },
      },
      delete: {
        tags: ["monitors"], summary: "Delete a monitor",
        description: "Stops it for good and clears its input, name, watched values and webhook URL. A run already started still finishes and is charged if it completes.",
        parameters: [idParameter], security,
        responses: { ...errors, ...missing, "200": ok("Deleted", { type: "object", required: ["deleted", "id"], properties: { deleted: { type: "boolean" }, id: { type: "string", format: "uuid" } } }) },
      },
    },
    "/v1/monitors/{id}/runs": {
      get: {
        tags: ["monitors"], summary: "List a monitor's runs",
        description: "Newest first, with what each run was charged and which watched fields changed.",
        parameters: [idParameter, { name: "limit", in: "query" as const, required: false, schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } }],
        security,
        responses: { ...errors, ...missing, "200": ok("The runs", { type: "object", required: ["runs"], properties: { runs: { type: "array", maxItems: 200, items: runSchema } } }) },
      },
    },
    "/v1/monitors/{id}/pause": {
      post: {
        tags: ["monitors"], summary: "Pause a monitor",
        description: "No further run starts until it is resumed.",
        parameters: [idParameter], security,
        responses: { ...errors, ...missing, "200": ok("The paused monitor", envelope(monitorSchema)) },
      },
    },
    "/v1/monitors/{id}/resume": {
      post: {
        tags: ["monitors"], summary: "Resume a paused monitor",
        description: "The next run is due at once. Resuming does not change the price per run: if the tool now costs more, the monitor pauses again with price_changed.",
        parameters: [idParameter], security,
        responses: { ...errors, ...missing, "200": ok("The monitor", envelope(monitorSchema)) },
      },
    },
  };
}
