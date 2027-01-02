import { captureX402RecordingFailure } from "../lib/x402-recording.js";
import { confirmedEnd } from "../lib/do/late-call.js";
import { assertNoFilesOffAsyncPath } from "../lib/jobs/files.js";
import { settleX402Execution } from "../lib/x402-settle.js";
import { validateDispatchInput } from "../lib/input-validation.js";
import { claimX402Payment, beginX402Execution, recordedForSettlement, releaseX402Claim, findCachedX402Response, x402PaymentBoundElsewhere, type X402Answer } from "../lib/x402-payment-claims.js";
import { persistCallCost } from "../lib/persist-call-cost.js";
import { setCostDeadline } from "../lib/call-cost.js";
import { defaultTimeoutSeconds, x402CallBudgetMs } from "../lib/do/timeout.js";
import { openBreaker, recordFailedCall, recordServedAnswer } from "../lib/answer-health.js";
/**
 * x402 Scalable Gateway — DB-driven capability exposure via USDC payments.
 *
 * Replaces the hardcoded 5-endpoint gateway with a single wildcard handler.
 * Adding a new capability to x402 requires only a DB UPDATE — no code change,
 * no deployment.
 *
 * Route: /x402/:slug    — execute any x402-enabled capability
 * Route: /x402/catalog  — discover all available x402 capabilities
 */

import { refusalDetails } from "../lib/capability-refusal.js";
import { sourceBlockDetails } from "../lib/site-access.js";
import { callerKeyForRequest, runAsCaller } from "../lib/caller-scope.js";

import { Hono } from "hono";
import { deployCommitOrNull } from "../lib/receipt/deploy-identity.js";
import { settleExecutionReceipt } from "../lib/receipt/settle.js";
import { x402Cors } from "../lib/x402-cors.js";
import { eq, and, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, solutionSteps, solutions, transactions } from "../db/schema.js";
import { getExecutor } from "../capabilities/index.js";
import { hasMissingRequiredCredential } from "../lib/dependency-manifest.js";
import { apiError, recoveryDetails, type ApiError } from "../lib/errors.js";
import { CALL_OPTION_KEYS, asksForSomething } from "../lib/do/call-options.js";
import { envelopeKeysIn } from "../lib/do/envelope-keys.js";
import {
  assertGuardedAllow,
  CapabilityInvocationRefusedError,
  CapabilityNotClassifiedError,
  BudgetExhaustedError,
} from "../capabilities/guarded-executor.js";
import {
  isX402Configured,
  verifyX402PaymentOnly,
  hashPaymentHeader,
  extractPaymentHeader,
  extractPayerAddress,
  eurCentsToUsd,
  eurCentsToUsdFixed,
  eurCentsToUsdcAtomic,
  encodePaymentResponseHeader,
  getFacilitatorUrl,
  networkToCaip2,
  x402ChallengeVersion,
  type X402VerifiedPayment,
} from "../lib/x402-gateway.js";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { listingName, listingServiceName } from "../lib/x402-listing-words.js";
import { discoverySchema, exampleFailure, getDiscoveryMetadata, metadataFromSolution, publishedInputExample, setSolutionDiscoveryMetadata, type DiscoveryMetadata, type DiscoverySolutionComponent } from "../lib/x402-discovery-metadata.js";
import { sellerRevenueBySlug, rankBySales } from "../lib/seller-rank.js";
import { encodePaymentRequiredHeader } from "@x402/core/http";
import { extractClientMeta, recordDiscoveryHit, hashX402Payer } from "../lib/attribution.js";
import { markVerifiedX402Payer, rateLimitByIp } from "../lib/rate-limit.js";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { anyStepRetryable, stepFailureEntries } from "../lib/solution-step-failure.js";
import { executeSolution, stepsThatRan } from "../lib/solution-executor.js";
import { storedBundleProvenance, type BundleProvenance } from "../lib/source-notices.js";
import { redactedStepError } from "../lib/solution-replay.js";
import * as settlementIntent from "../lib/x402-settlement-intent.js";
import { isX402RailEligible } from "../lib/x402-eligibility.js";
import {
  assertBillableOutput,
  outcomeFromError,
  outcomeFromOutput,
  outcomeOfBundleRun,
} from "../lib/execution-outcome.js";
import { recordPaidInvocation } from "../lib/invocation-facts.js";
import { logFailedExecution } from "../lib/failed-execution-log.js";
import { logError, logWarn } from "../lib/log.js";
import { namesOurSetting, storedBundleOutput } from "../lib/settings-error-text.js";
import { getProcessingJurisdictions } from "../lib/provenance-builder.js";
import { getProcessingLocation } from "../lib/processing-location.js";
import { getShareableUrl } from "../lib/audit-token.js";
import { AUDIT_REGULATION_TEXT } from "../lib/audit-regulation-text.js";
import { TRANSACTION_RETENTION_DAYS } from "../lib/data-retention.js";
import { validateX402Input } from "../lib/x402-input-validation.js";
import { NESTS_TOO_DEEP, nestsTooDeep } from "../lib/storable-json.js";
import { recordX402Miss } from "../lib/x402-demand.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import { createHash } from "node:crypto";
import { inputForPersistence } from "../lib/never-persist-inputs.js";
import { outputForPersistence } from "../lib/not-kept-outputs.js";
import { clientIpOrNull } from "../lib/client-ip.js";

// ─── Types ──────────────────────────────────────────────────────────────────

interface X402Capability {
  id: string; // UUID — needed for transaction FK
  slug: string;
  name: string;
  description: string;
  x402PriceUsd: number;
  x402Method: string;
  inputSchema: Record<string, unknown> | null;
  outputSchema: Record<string, unknown> | null;
  priceCents: number;
  transparencyTag: string | null;
  // CCO #3 / F-AUDIT-01: previously stored capabilities.geography here
  // and passed it as dataJurisdiction at record time. Conceptual error:
  // geography is "where the data is about" (a property of the dataset);
  // dataJurisdiction is "where the call was processed" (a property of
  // the runtime). The two are unrelated under GDPR Art. 30/44–49.
  // dataJurisdiction is now computed at record time from Strale's region
  // + transparencyTag — see recordX402Transaction.
  // CRIT-8: extra fields needed to build a full-shape audit body. Pre-fix
  // the audit_trail JSONB on x402 rows had only payment+latency fields;
  // these extras let buildX402AuditTrail produce parity with buildFullAudit.
  capabilityType: string | null;
  dataSource: string | null;
  dataClassification: string | null;
  processesPersonalData: boolean;
  personalDataCategories: string[];
  /** capabilities.is_free_tier: also runs free at POST /v1/do, which the 402 body says. */
  isFreeTier: boolean;
}

interface X402Solution {
  id: string;
  slug: string;
  name: string;
  description: string;
  x402PriceUsd: number;
  priceCents: number;
  inputSchema: Record<string, unknown> | null;
  outputSchema: Record<string, unknown> | null;
}

// ─── Cache ──────────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 60_000;
let _capCache: Map<string, X402Capability> = new Map();
let _solCache: Map<string, X402Solution> = new Map();
let _cacheExpiry = 0;

/**
 * Drop the catalogue cache so a test that seeds a solution can reach it.
 *
 * The cache holds for 60s, which is correct in production and makes any test
 * seeding more than one slug per minute silently 404 on everything after the
 * first — a failure that reads like a broken route rather than a stale cache.
 * Named with the `__…ForTests` convention already used in guarded-executor.ts.
 */
export function __resetX402CacheForTests(): void {
  _capCache = new Map();
  _solCache = new Map();
  setSolutionDiscoveryMetadata(new Map());
  _cacheExpiry = 0;
}

async function ensureCache(): Promise<void> {
  if (Date.now() < _cacheExpiry) return;
  try {
    const db = getDb();

    // Capabilities
    //
    // x402PriceUsd is derived at load time from priceCents × EUR_USD_RATE
    // (see eurCentsToUsd in lib/x402-gateway.ts). The capabilities.x402_price_usd
    // DB column is a stored cache only — runtime never trusts it. Per
    // DEC-20260502-A: x402 uses the same catalog price as the wallet path;
    // there is no separate USD tier. Free-tier capabilities are signalled by
    // priceCents === 0 and bypass payment regardless of the column.
    const capRows = await db
      .select({
        id: capabilities.id,
        slug: capabilities.slug,
        name: capabilities.name,
        description: capabilities.description,
        x402Method: capabilities.x402Method,
        inputSchema: capabilities.inputSchema,
        outputSchema: capabilities.outputSchema,
        priceCents: capabilities.priceCents,
        transparencyTag: capabilities.transparencyTag,
        capabilityType: capabilities.capabilityType,
        dataSource: capabilities.dataSource,
        dataClassification: capabilities.dataClassification,
        processesPersonalData: capabilities.processesPersonalData,
        personalDataCategories: capabilities.personalDataCategories,
        isFreeTier: capabilities.isFreeTier,
      })
      .from(capabilities)
      .where(and(
        eq(capabilities.x402Enabled, true),
        eq(capabilities.isActive, true),
        // strale.dev surfacing per DEC-20260503-A — the x402 manifest
        // mirrors the marketplace, so non-eligible capabilities are
        // hidden from the facilitator/discovery layer too.
        eq(capabilities.marketplaceEligible, true),
        // Only serve active or probation capabilities via x402
        // Block degraded/suspended to prevent serving known-broken capabilities
        inArray(capabilities.lifecycleState, ["active", "probation"]),
        // The platform's primary withdrawal action. This rail was blind to it:
        // POST /v1/internal/capabilities/:slug/unpublish sets visible = false
        // and touches neither x402_enabled nor lifecycle_state, so an
        // unpublished capability that was already on the rail stayed listed
        // AND payable. No row satisfied that combination on 2026-09-03, so the
        // gap was latent — but it is an execution and billing path, not a
        // disclosure one, and isServableCapability one file over already
        // carries a comment saying that omitting this made a predicate blind
        // to exactly this action.
        eq(capabilities.visible, true),
      ));

    const newCapCache = new Map<string, X402Capability>();
    for (const row of capRows) {
      newCapCache.set(row.slug, {
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description ?? "",
        x402PriceUsd: eurCentsToUsd(row.priceCents),
        x402Method: row.x402Method ?? "POST",
        inputSchema: row.inputSchema as Record<string, unknown> | null,
        outputSchema: row.outputSchema as Record<string, unknown> | null,
        priceCents: row.priceCents,
        transparencyTag: row.transparencyTag ?? null,
        capabilityType: row.capabilityType ?? null,
        dataSource: row.dataSource ?? null,
        dataClassification: row.dataClassification ?? null,
        processesPersonalData: row.processesPersonalData,
        personalDataCategories: row.personalDataCategories ?? [],
        isFreeTier: row.isFreeTier === true,
      });
    }

    // Solutions — same derivation rule as capabilities.
    const solRows = await db
      .select({
        id: solutions.id,
        slug: solutions.slug,
        name: solutions.name,
        description: solutions.description,
        priceCents: solutions.priceCents,
        inputSchema: solutions.inputSchema,
        // Bazaar discovery only (metadataFromSolution); never read on a money path.
        category: solutions.category,
        exampleInput: solutions.exampleInput,
      })
      .from(solutions)
      .where(and(eq(solutions.x402Enabled, true), eq(solutions.isActive, true)));

    // Each solution's components, for the discovery example screen. Its own
    // try: a failure here withholds every solution's example (fail closed)
    // and never takes the payment catalogue down with it.
    const componentsBySolution = new Map<string, DiscoverySolutionComponent[]>();
    try {
      const solutionIds = solRows.map((row) => row.id).filter((id): id is string => typeof id === "string");
      const stepRows = solutionIds.length === 0 ? [] : await db
        .select({ solutionId: solutionSteps.solutionId, capabilitySlug: solutionSteps.capabilitySlug })
        .from(solutionSteps)
        .where(inArray(solutionSteps.solutionId, solutionIds));
      const steps = stepRows.filter((row) => typeof row.solutionId === "string" && typeof row.capabilitySlug === "string");
      const stepSlugs = [...new Set(steps.map((row) => row.capabilitySlug))];
      const componentRows = stepSlugs.length === 0 ? [] : await db
        .select({
          slug: capabilities.slug,
          name: capabilities.name,
          category: capabilities.category,
          processesPersonalData: capabilities.processesPersonalData,
        })
        .from(capabilities)
        .where(inArray(capabilities.slug, stepSlugs));
      const componentBySlug = new Map(componentRows.map((row) => [row.slug, row]));
      for (const step of steps) {
        // A step whose capability row is missing stays in the list as unknown,
        // which withholds the solution's example.
        const row = componentBySlug.get(step.capabilitySlug);
        const list = componentsBySolution.get(step.solutionId) ?? [];
        list.push({
          slug: step.capabilitySlug,
          name: row?.name ?? null,
          category: row?.category ?? null,
          processesPersonalData: typeof row?.processesPersonalData === "boolean" ? row.processesPersonalData : null,
        });
        componentsBySolution.set(step.solutionId, list);
      }
    } catch (err) {
      componentsBySolution.clear();
      logError("x402-solution-discovery-components-failed", err);
    }

    const newSolCache = new Map<string, X402Solution>();
    const newSolDiscovery = new Map<string, DiscoveryMetadata>();
    let discoveryBuildFailures = 0;
    for (const row of solRows) {
      // Discovery is never allowed to stop the payment catalogue refreshing:
      // a throw here withholds this solution's example and nothing else.
      try {
        newSolDiscovery.set(row.slug, metadataFromSolution({
          slug: row.slug,
          name: row.name,
          description: row.description ?? "",
          category: row.category ?? null,
          inputSchema: row.inputSchema as Record<string, unknown> | null,
          exampleInput: row.exampleInput ?? undefined,
        }, componentsBySolution.get(row.id)));
      } catch (err) {
        newSolDiscovery.set(row.slug, { name: row.name, description: row.description ?? "", tags: [], inputOmission: "discovery metadata failed", outputOmission: "solutions publish no output schema" });
        if (discoveryBuildFailures++ === 0) logError("x402-solution-discovery-metadata-failed", err, { slug: row.slug });
      }
      newSolCache.set(row.slug, {
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description ?? "",
        x402PriceUsd: eurCentsToUsd(row.priceCents),
        priceCents: row.priceCents,
        inputSchema: row.inputSchema as Record<string, unknown> | null,
        outputSchema: null, // solutions table has no output_schema column
      });
    }

    _capCache = newCapCache;
    _solCache = newSolCache;
    setSolutionDiscoveryMetadata(newSolDiscovery);
    _cacheExpiry = Date.now() + CACHE_TTL_MS;
  } catch (err) {
    logError("x402-cache-refresh-failed", err);
  }
}

// ─── Configuration ──────────────────────────────────────────────────────────

// Network uses x402 v1 simple names ("base", "base-sepolia") for compatibility
// with the canonical x402-fetch client. CAIP-2 format ("eip155:8453") is v2 and
// not yet supported by the reference client as of 2026-04.
const NETWORK = process.env.X402_NETWORK ?? "base-sepolia";
const WALLET_ADDRESS = process.env.X402_WALLET_ADDRESS ?? "";
const BASE_URL = process.env.API_BASE_URL ?? "https://api.strale.io";

const USDC_CONTRACTS: Record<string, string> = {
  "base": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "base-sepolia": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
};
const USDC_ADDRESS = USDC_CONTRACTS[NETWORK] ?? USDC_CONTRACTS["base-sepolia"];

function usdToUsdcAtomic(usd: number): string {
  // `usd` always originates from eurCentsToUsd (an exact multiple of 1e-6);
  // round() inverts the /1e6 exactly. ceil() here re-created the +1
  // atomic-unit artifact through float error (ceil(n/1e6*1e6) = n+1 for ~3%
  // of cent values) — the P1 pricing fix's review caught the round-trip.
  return Math.round(usd * 1_000_000).toString();
}

// ─── Input extraction ───────────────────────────────────────────────────────

const SCALAR_TYPES = ["string", "number", "integer", "boolean"];

/** A property's declared types: JSON Schema allows one name or a list of them. */
function typesOf(prop: unknown): string[] {
  return ([] as string[]).concat((prop as { type?: string | string[] } | undefined)?.type ?? []);
}

/** Whether every input can be sent in a query string. */
function isSimpleSchema(schema: Record<string, unknown> | null): boolean {
  if (!schema) return true;
  const props = (schema as any).properties;
  if (!props) return true;
  return Object.values(props).every((p) => {
    const types = typesOf(p).filter((t) => t !== "null");
    return types.length > 0 && types.every((t) => SCALAR_TYPES.includes(t));
  });
}

/**
 * Exported for `x402-body-limit.test.ts`, which asserts the body-cap abort is
 * rethrown rather than swallowed. Reaching this through a full request needs a
 * populated capability cache and therefore a database; the swallow is a
 * property of this function alone, so it is tested on this function alone.
 */
export async function extractInputs(
  c: any,
  schema: Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  // POST or JSON content-type → try JSON body first
  if (c.req.method === "POST" || c.req.header("content-type")?.includes("json")) {
    try {
      return await c.req.json();
    } catch (err) {
      // A body-cap abort is NOT a parse failure and must not fall through.
      //
      // Hono's bodyLimit has two paths. With a Content-Length header it
      // rejects up front and this catch never runs. Without one — a chunked
      // request, which is what a client streaming a large upload sends — it
      // instead wraps the body in a counting stream and ERRORS THAT STREAM
      // once the cap is crossed, then converts the error to 413 only if it
      // reaches `c.error`.
      //
      // This catch used to eat it. Measured against a real HTTP socket before
      // the fix: an oversized chunked POST returned `200 OK` with the body
      // silently treated as empty, so the request continued past payment
      // verification into input validation with no inputs. Memory was bounded
      // — the stream did abort — but the caller was told the request
      // succeeded, and a capability with no required fields would have
      // executed on empty input.
      //
      // Rethrowing lets Hono finish the job: bodyLimit sees the error and
      // emits its 413, which app.ts's onError maps to the platform's
      // { error_code: "invalid_request" } shape.
      if ((err as { name?: string })?.name === "BodyLimitError") throw err;
      // Fall through to query params
    }
  }

  // GET or fallback: extract from query params with type coercion
  const query = Object.fromEntries(Object.entries(c.req.query() as Record<string, string>)
    .filter(([key]) => key !== "src" && !key.startsWith("utm_")));
  if (!schema) return query;

  const props = (schema as any).properties ?? {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(query)) {
    const types = typesOf(props[key]);
    if (types.includes("string")) {
      result[key] = value; // the text already fits, and keeps a leading zero
    } else if (types.includes("number") || types.includes("integer")) {
      result[key] = Number(value);
    } else if (types.includes("boolean")) {
      result[key] = value === "true" || value === "1";
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * The 400 for a paid request that carries an option this rail does not read,
 * such as `dry_run`, or null. Dropped, the option left a caller paying for what
 * they had asked not to buy. Called after the payment is verified, like every read
 * of the body, and before it is claimed, so nothing is taken. An unpaid request
 * never gets here and keeps its 402, which is the quote. A field that the tool itself declares is an input, not an option.
 */
function unreadCallOption(query: Record<string, string>, inputs: unknown, schema: Record<string, unknown> | null): ApiError | null {
  const sent: Record<string, unknown> = { ...query, ...(inputs && typeof inputs === "object" && !Array.isArray(inputs) ? inputs : {}) };
  const unread = envelopeKeysIn(sent, new Set(CALL_OPTION_KEYS), schema?.properties as Record<string, unknown> | undefined)
    .filter((key) => asksForSomething(sent[key]) && !["", "0", "false"].includes(sent[key] as string)); // A query has only text.
  if (unread.length === 0) return null;
  const names = unread.map((key) => `'${key}'`).join(", ");
  return apiError("invalid_request", `Nothing reads ${names} on a call paid over x402. This request did not run and no payment was taken for it.`, {
    fix: `Leave out ${names}. To see the price first, send the request without a payment: the 402 answer states it.`,
    confused_keys: unread,
    charged: false,
  });
}

// ─── Bazaar discovery extension builder ─────────────────────────────────────

/**
 * The example a 400 carries: the screened manifest example when one is
 * published, else a request built only from values the schema itself declares
 * (enum, default), else none.
 *
 * It never invents a value. This used to emit `example_<field>` for every
 * string, 0 for every number. Agents substitute nothing into a template they
 * treat as valid, so paid calls arrived as `example_name`, `example_abn`,
 * `example_country_code` and were refused by the executor ('Invalid label
 * "example_name"', 'Invalid ABN format: "example_abn"'; probe402, October 2026).
 * Booleans without a declared default are still omitted: `true` for an opt-in
 * flag taught agents to set it (us-company-data `allow_low_confidence`).
 */
function exampleForBadRequest(
  identity: { kind: "capability" | "solution"; slug: string } | undefined,
  schema: Record<string, unknown> | null,
): Record<string, unknown> | undefined {
  const published = publishedInputExample(identity, schema);
  if (published !== undefined) return published as Record<string, unknown>;
  const props = (schema as any)?.properties;
  if (!props || typeof props !== "object") return undefined;
  const branches = ((schema as any).anyOf ?? (schema as any).oneOf) as Array<{ required?: string[] }> | undefined;
  const firstBranch = Array.isArray(branches) ? branches.find((b) => Array.isArray(b?.required) && b.required.length > 0) : undefined;
  const include = firstBranch?.required ? new Set(firstBranch.required) : null;
  const example: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(props)) {
    if (include && !include.has(key)) continue;
    const p = prop as any;
    if (Array.isArray(p?.enum) && p.enum.length > 0) example[key] = p.enum[0];
    else if (p?.default !== undefined) example[key] = p.default;
  }
  return exampleFailure(schema ?? undefined, example) ? undefined : example;
}

/**
 * Convert a JSON Schema "properties" map into Bazaar's bodyFields/queryParams shape.
 *
 * JSON Schema format:
 *   { properties: { vat_number: { type: "string", description: "..." } }, required: ["vat_number"] }
 *
 * Bazaar format (each field carries its own required flag):
 *   { vat_number: { type: "string", description: "...", required: true } }
 */
function toBazaarFields(
  schema: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!schema) return {};
  const props = (schema as any).properties ?? {};
  const required = new Set<string>((schema as any).required ?? []);
  const out: Record<string, unknown> = {};
  for (const [name, prop] of Object.entries(props)) {
    const p = prop as any;
    const field: Record<string, unknown> = { type: p.type ?? "string" };
    if (p.description) field.description = p.description;
    if (p.default !== undefined) field.default = p.default;
    if (p.enum) field.enum = p.enum;
    if (required.has(name)) field.required = true;
    out[name] = field;
  }
  return out;
}

/**
 * Build the Bazaar discovery extension for a capability route.
 *
 * Uses `declareDiscoveryExtension` from `@x402/extensions/bazaar` to produce
 * the canonical extension (schema + info). We then emit two shapes so the
 * facilitator indexes regardless of the client's protocol version:
 *
 *  - `v2Extensions`: Goes on `PaymentRequired.extensions` at the 402 top
 *    level. x402-fetch v2 clients relay this into `paymentPayload.extensions`
 *    and the facilitator reads it at settle time.
 *  - `v1OutputSchema`: Goes on each `paymentRequirement.outputSchema`.
 *    The facilitator's `extractDiscoveryInfoV1` reads this when the payment
 *    is x402Version=1.
 *
 * Note: `declareDiscoveryExtension` deliberately omits `method` from the
 * input — it's normally enriched by `bazaarResourceServerExtension` at
 * request time when running inside an `x402ResourceServer`. Because we run
 * the facilitator client directly from a DB-driven wildcard route, we fill
 * method in ourselves.
 */
function buildBazaarDiscovery(
  method: string,
  inputSchema: Record<string, unknown> | null,
  outputSchema: Record<string, unknown> | null,
  metadata?: DiscoveryMetadata,
): { v2Extensions: Record<string, unknown>; v1OutputSchema: Record<string, unknown> } {
  const httpMethod = method.toUpperCase();
  const isBodyMethod = ["POST", "PUT", "PATCH"].includes(httpMethod);
  const example = metadata?.inputExample ?? (isBodyMethod && !(inputSchema?.required as unknown[] | undefined)?.length && !exampleFailure(inputSchema ?? {}, {}) ? {} : undefined);
  // Bazaar requires both info and schema; POST info requires body. Do not
  // advertise an incomplete extension when no safe required-body example exists.
  if (isBodyMethod && example === undefined) return { v2Extensions: {}, v1OutputSchema: {} };
  const outputExample = metadata?.outputExample;
  // Primary sources (read 2026-10-27):
  // https://github.com/x402-foundation/x402/blob/main/specs/extensions/bazaar.md
  // https://docs.cdp.coinbase.com/x402/seller/get-discovered
  // resource carries provider metadata; info.input.body/queryParams are examples,
  // schema.properties.input carries the actual input contract. Omitted examples
  // stay absent (privacy/invalid fixture), never fabricated placeholder objects.

  const config: Record<string, unknown> = {
    input: example,
    ...(inputSchema ? { inputSchema: discoverySchema(inputSchema) } : {}),
    ...(outputSchema ? { output: { schema: discoverySchema(outputSchema), example: outputExample } } : {}),
  };
  if (isBodyMethod) config.bodyType = "json";

  const extensionRecord = declareDiscoveryExtension(config as any) as Record<string, any>;
  const extension = extensionRecord.bazaar;

  // Patch in method (enrichDeclaration would do this inside an x402 server).
  const enrichedInfo = {
    ...extension.info,
    input: { ...extension.info.input, method: httpMethod },
  };
  const inputProperty = isBodyMethod ? "body" : "queryParams";
  if (example === undefined) {
    delete enrichedInfo.input[inputProperty];
  }
  // Output format and contract remain useful when its example is withheld.
  enrichedInfo.output = { type: "json", ...(outputExample !== undefined ? { example: outputExample } : {}) };
  extension.schema.properties.output = {
    type: "object", properties: { type: { const: "json" }, example: discoverySchema(outputSchema ?? {}) }, required: ["type"],
  };
  const enrichedExtension = { ...extension, info: enrichedInfo };

  // v1 outputSchema: match the shape of working indexed entries in the live
  // CDP catalog (e.g. Heurist, Questflow) — field-descriptor maps keyed by
  // `bodyFields`/`queryParams`, not the SDK's `body: { field: "example" }`
  // form. The v1 extractor accepts both, but observed entries that actually
  // survive CDP's indexing pipeline on Base mainnet all use the descriptor
  // shape. Cheap hedge while #1982 (CDP drops v2 extensions on mainnet) is
  // unresolved upstream.
  const fieldDescriptors = toBazaarFields(discoverySchema(inputSchema));
  const v1Input: Record<string, unknown> = {
    type: "http",
    method: httpMethod,
    discoverable: true,
  };
  if (isBodyMethod) {
    v1Input.bodyType = "json";
    v1Input.bodyFields = fieldDescriptors;
  } else {
    v1Input.queryParams = fieldDescriptors;
  }
  const v1Output = outputSchema ? toBazaarFields(discoverySchema(outputSchema)) : undefined;
  const v1OutputSchema: Record<string, unknown> = {
    input: v1Input,
    ...(v1Output ? { output: v1Output } : {}),
  };

  return {
    v2Extensions: { bazaar: enrichedExtension },
    v1OutputSchema,
  };
}

// ─── 402 Response builder ───────────────────────────────────────────────────

/**
 * Appended to the JSON body's error on a free-tier capability's challenge, so
 * an agent that met the tool on the x402 rail learns it need not pay. Body
 * only: the PAYMENT-REQUIRED header is encoded before this is added, so its
 * 8192-byte budget, the price and the payment requirements are unchanged.
 */
export const X402_FREE_TIER_NOTE =
  "This tool is also free without payment at POST https://api.strale.io/v1/do within a monthly per-IP allowance.";

const oversizedDiscoverySlugs = new Set<string>();

/** A schema or field list without its notes. Field names, a field called "description" included, stay. */
function withoutDescriptions(value: any): any {
  if (Array.isArray(value)) return value.map(withoutDescriptions);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => !(key === "description" && typeof item === "string")).map(([key, item]) => [key, withoutDescriptions(item)]));
}

/** Apply the budget to the final challenge, including verification failures. */
export function encodeBudgetedPaymentRequiredHeader(body: Record<string, any>, slug: string): string {
  const encode = () => encodePaymentRequiredHeader(body as never);
  const fits = () => Buffer.byteLength(encode()) <= 8192;
  const bazaar = body.extensions?.bazaar;
  if (!fits() && bazaar?.info?.output) delete bazaar.info.output.example;
  // The input sample shows a buyer how to call the tool, so what describes the
  // answer goes before it: the notes on its fields, then the repeated field
  // lists (paymentRequirements repeats accepts, accepts repeats the extension),
  // then the last one. GET /v1/capabilities/:slug has the whole output schema.
  const accepts = body.accepts ?? [], repeated = body.paymentRequirements ?? [];
  const answer = bazaar?.info?.input && bazaar.schema?.properties?.output?.properties;
  if (answer && !fits()) {
    answer.example = withoutDescriptions(answer.example);
    for (const requirement of [...accepts, ...repeated]) {
      const fields = requirement.outputSchema;
      if (fields?.output) requirement.outputSchema = { ...fields, output: withoutDescriptions(fields.output) };
    }
    for (const copies of [repeated, accepts]) if (!fits()) for (const requirement of copies) requirement.outputSchema = {};
    if (!fits()) answer.example = {};
  }
  if (!fits() && bazaar?.info?.input) {
    const input = bazaar.info.input;
    if (["POST", "PUT", "PATCH"].includes(input.method)) {
      const schema = bazaar.schema?.properties?.input?.properties?.body;
      if (!exampleFailure(schema ?? {}, {})) input.body = {};
      else delete body.extensions.bazaar;
    } else delete input.queryParams;
  }
  if (!fits()) {
    // These are discovery-only legacy mirrors, never payment fields.
    for (const requirement of [...accepts, ...repeated]) requirement.outputSchema = {};
  }
  if (!fits()) {
    if (!oversizedDiscoverySlugs.has(slug)) {
      oversizedDiscoverySlugs.add(slug);
      logWarn("x402-discovery-header-budget", "Discovery schemas exceed the header budget; serving payment without discovery examples", { slug });
    }
    body.extensions = {};
  }
  // Facilitator diagnostics can be arbitrarily long. Keep the actionable
  // retry instructions in details, without reflecting an oversized reason.
  if (!fits()) body.error = "Payment required. Sign a fresh payment matching accepts and retry.";
  return encode();
}

export function build402(
  name: string,
  description: string,
  priceUsd: number,
  resourceUrl: string,
  inputSchema?: Record<string, unknown> | null,
  method?: string,
  outputSchema?: Record<string, unknown> | null,
  challengeVersion?: 1 | 2,
  identity?: { kind: "capability" | "solution"; slug: string },
) {
  const version = challengeVersion ?? x402ChallengeVersion();
  const source = identity ? getDiscoveryMetadata(identity.kind, identity.slug) : undefined;
  // Check against the runtime published schemas too: DB and manifests can drift.
  const metadata = source ? {
    ...source,
    inputExample: exampleFailure(inputSchema ?? undefined, source.inputExample) ? undefined : source.inputExample,
    outputExample: exampleFailure(outputSchema ?? undefined, source.outputExample) ? undefined : source.outputExample,
  } : undefined;
  const maxAmount = usdToUsdcAtomic(priceUsd);

  const httpMethod = (method ?? "POST").toUpperCase();
  const { v2Extensions, v1OutputSchema } = buildBazaarDiscovery(
    httpMethod,
    inputSchema ?? null,
    outputSchema ?? null,
    metadata,
  );

  // CDP facilitator rejects PaymentRequirements whose description is too long
  // ("'paymentRequirements' is invalid: must match one of [x402Version 1/2
  // schemas]"). Observed limit is somewhere below 512 chars; capping at 256 is
  // safely under it and preserves the usable prefix. Keeps long descriptions
  // in the capability's input/output metadata without blocking settlement.
  const DESCRIPTION_MAX = 256;
  const finalDescription =
    description.length > DESCRIPTION_MAX
      ? `${description.slice(0, DESCRIPTION_MAX - 1).trimEnd()}…`
      : description;

  const payTo = WALLET_ADDRESS || "0x0000000000000000000000000000000000000001";

  const paymentRequirement: Record<string, unknown> = {
    scheme: "exact",
    network: NETWORK,
    maxAmountRequired: maxAmount,
    resource: resourceUrl,
    description: finalDescription,
    mimeType: "application/json",
    payTo,
    maxTimeoutSeconds: 300,
    asset: USDC_ADDRESS,
    extra: { name: "USD Coin", version: "2" },
    // v1 discovery path: facilitator's extractDiscoveryInfoV1 reads this at settle.
    outputSchema: v1OutputSchema,
  };

  const error = `Payment required. ${name} costs $${priceUsd.toFixed(4)} USDC per call.`;
  // Lists match a buyer's words against these fields, so they name the job (lib/x402-listing-words.ts).
  const listedAs = identity?.kind === "capability" ? listingName(identity.slug, metadata?.name ?? name) : metadata?.name ?? name;
  const resourceInfo = {
    url: resourceUrl,
    mimeType: "application/json",
    serviceName: listingServiceName(listedAs),
    tags: metadata?.tags ?? [],
    iconUrl: "https://strale.io/favicon-32x32.png",
    // Coinbase asks for the provider's name in the description, and a long tool name leaves no room for it above.
    description: `${listedAs} by Strale: ${metadata ? metadata.description : finalDescription}`,
  };

  // Challenge body. The /x402/v2/* alias paths always get the v2 shape
  // (x402Version 2, CAIP-2 network, `amount`, per PaymentRequiredV2 — what
  // x402scan and v2 clients validate), with the legacy v1 fields merged
  // into the accepts entry as extra keys (the v2 zod schemas are non-strict)
  // and a pure v1 mirror under the legacy `paymentRequirements` key. The
  // legacy paths serve x402ChallengeVersion() (v1 until cutover) because
  // canonical v1 clients zod-parse accepts[].network against a strict
  // bare-name enum and hard-fail on any v2 body — see the schemas note on
  // x402ChallengeVersion().
  const body =
    version === 1
      ? {
          x402Version: 1,
          error,
          resource: resourceInfo,
          accepts: [paymentRequirement],
          // A copy: the header budget can shorten it and leave accepts whole.
          paymentRequirements: [{ ...paymentRequirement }],
          extensions: v2Extensions,
        }
      : {
          x402Version: 2,
          error,
          resource: resourceInfo,
          accepts: [
            {
              scheme: "exact",
              network: networkToCaip2(NETWORK),
              amount: maxAmount,
              asset: USDC_ADDRESS,
              payTo,
              maxTimeoutSeconds: 300,
              extra: { name: "USD Coin", version: "2" },
              // Legacy v1 fields for old clients reading accepts[0] directly:
              maxAmountRequired: maxAmount,
              resource: resourceUrl,
              description: finalDescription,
              mimeType: "application/json",
              outputSchema: v1OutputSchema,
            },
          ],
          // Legacy mirror in pure v1 shape (bare network name).
          paymentRequirements: [paymentRequirement],
          // v2 discovery path: top-level `extensions` per PaymentRequired
          // schema. v2 clients relay this into paymentPayload.extensions; the
          // facilitator's extractDiscoveryInfo reads it at settle.
          extensions: v2Extensions,
        };

  Object.assign(body, { details: { fix: "Sign a fresh x402 payment matching 'accepts' and resend it in the PAYMENT-SIGNATURE header (or X-PAYMENT for v1)." } });
  encodeBudgetedPaymentRequiredHeader(body, identity?.slug ?? new URL(resourceUrl).pathname);

  // v1 backward-compat header
  const headerPayload = Buffer.from(
    JSON.stringify({ x402Version: 1, accepts: [paymentRequirement] }),
  ).toString("base64");

  return { body, headerPayload, paymentRequirement };
}

// ─── Shared 400 envelope ────────────────────────────────────────────────────
//
// Every schema-related 400 on the x402 surface carries the same shape:
// the specific error, the capability/solution's input_schema, a generated
// example, and the catalog hint. One builder so the envelope can't drift
// between the three call sites (solutions validation, capability validation,
// executor-failure catch).
//
// `error_code` (DEC-19 stable enum, same values as /v1/do) is the
// discriminator agents branch on: "invalid_request" = fix your input and
// resend; "execution_failed" = the input may be fine and the upstream
// failed — retry with backoff instead of mutating the request. `charged` is
// always false here: these 400s happen after verify but before settle, so
// the signed authorization expires unused (DEC-14).
export function schemaBadRequest(
  c: any,
  error: string | undefined,
  inputSchema: Record<string, unknown> | null,
  errorCode: "invalid_request" | "execution_failed" = "invalid_request",
  refusal?: Record<string, unknown>,
  identity?: { kind: "capability" | "solution"; slug: string },
) {
  const example = exampleForBadRequest(identity, inputSchema);
  return c.json(
    {
      error,
      error_code: errorCode,
      details: recoveryDetails(errorCode, "", {
        ...(errorCode === "invalid_request" ? {
          fix: `Send a JSON body matching 'input_schema': ${(error ?? "use the declared field types and anyOf/oneOf alternatives").replace(/[.]+\s*$/, "")}.`,
          ...(Array.isArray(inputSchema?.required) ? { required_fields: inputSchema.required } : {}),
          ...(inputSchema?.anyOf ? { any_of: inputSchema.anyOf } : {}),
          ...(inputSchema?.oneOf ? { one_of: inputSchema.oneOf } : {}),
          docs_url: `${BASE_URL}/x402/catalog`,
        } : {}),
        ...refusal,
      }),
      charged: false,
      input_schema: inputSchema,
      ...(example !== undefined ? { example } : {}),
      hint: `${BASE_URL}/x402/catalog`,
    },
    400,
  );
}

// ─── Cert-audit C9: payment-header dedup ────────────────────────────────────
//
// The x402 flow is verify → execute → settle. Between verify and settle,
// the same payment header can be replayed (client retry, proxy redelivery,
// adversarial replay). Without dedup, the second arrival would re-execute
// the capability and attempt a second on-chain settlement. The facilitator
// usually rejects the duplicate, but we'd still consume external API quota
// for the executor and produce a second transactions row.
//
// Dedup strategy: hashPaymentHeader (the verified authorization's payer and
// nonce, so every spelling of one header gets one key) → unique partial index on
// transactions.x402_payment_hash. Pre-execute lookup. If found and the
// row is `completed`, return its output as the cached response. If found
// and `failed`, return its error.

//
// A verified payment is bound to the capability or solution it was claimed
// for. Two capabilities at the same price verify the same signed authorization,
// so a replay presented for different work is refused, never served.
function paymentBoundElsewhereBody(kind: "capability" | "solution", slug: string) {
  return {
    error_code: "payment_already_used",
    error: `This payment was already used for a different capability or solution. It was not applied to this ${kind}.`,
    details: { retryable: false, fix: `Sign a fresh x402 payment authorization for '${slug}'; a payment is valid only for the capability or solution it was first presented to.` },
    [kind]: slug,
    _meta: { replayed: true },
  };
}


interface RecordX402Args {
  claimId?: string | null;
  // Exactly one of capabilityId / solutionSlug is set.
  capabilityId: string | null;
  solutionSlug: string | null;
  slug: string; // surfaced in audit_trail for both kinds
  inputs: Record<string, unknown>;
  output: Record<string, unknown> | null;
  /** A bundle's source notices, stored so a replay returns them too. */
  provenance?: BundleProvenance;
  latencyMs: number;
  priceCents: number;
  priceUsd: number;
  transparencyTag: string | null;
  // dataJurisdiction is computed inside recordX402Transaction; not passed in.
  settlementId?: string;
  payerAddress?: string | null;
  error?: string;
  /** Channel attribution signals captured at the route (design 2026-08-12). */
  clientMeta?: object | null;
  // CRIT-8: when present, the rich buildX402AuditTrail builder uses these
  // cap-side fields to produce a full-shape audit body. Capability path
  // populates this from the X402Capability cache; solution path leaves
  // it null (solutions get the leaner aggregate shape).
  capForAudit?: {
    transparencyTag: string | null;
    capabilityType: string | null;
    dataSource: string | null;
    dataClassification: string | null;
    processesPersonalData: boolean;
    personalDataCategories: string[];
    outputSchema: Record<string, unknown> | null;
  };
  // Cert-audit C9: persisted with the row so a replay returns this row.
  paymentHash?: string | null;
}

// CRIT-8: produce an audit_trail JSONB shape comparable to buildFullAudit
// (do.ts) so x402 customers get a real compliance record, not the prior
// 7-field stub. Mirrors the wallet-path body's compliance block, regulatory
// mapping, transparency marker, and schema validation.
function buildX402AuditTrail(args: {
  transactionId: string | null; // null when called pre-INSERT (we don't have one yet)
  cap: { slug: string; transparencyTag: string | null; capabilityType: string | null; dataSource: string | null; dataClassification: string | null; processesPersonalData: boolean; personalDataCategories: string[]; outputSchema: Record<string, unknown> | null };
  inputs: Record<string, unknown>;
  output: unknown;
  latencyMs: number;
  priceUsd: number;
  settlementId?: string;
  payerAddress?: string | null;
  error?: string;
}): Record<string, unknown> {
  const { cap, inputs, output, latencyMs, priceUsd, settlementId, payerAddress, error, transactionId } = args;
  const marker = cap.transparencyTag === "algorithmic" ? "algorithmic" :
                 cap.transparencyTag === "mixed" ? "hybrid" : "ai_generated";
  const aiInvolvement = marker === "algorithmic"
    ? "None — fully algorithmic (no LLM calls)"
    : marker === "hybrid"
      ? "Mixed — LLM-assisted with algorithmic validation"
      : "Fully AI — LLM generates or transforms output";
  // Hash of the PERSISTENCE form: a never-persisted field (lib/never-persist-inputs.ts)
  // is masked first, because an unsalted hash of a weak password is crackable.
  const inputHash = `sha256:${createHash("sha256").update(JSON.stringify(inputForPersistence(cap.slug, inputs))).digest("hex")}`;
  // schema_validated: same minimal "object + required fields present" check
  // do.ts uses. False when we can't verify (no schema, or output null on
  // failure path).
  const schemaValidated = (() => {
    if (!cap.outputSchema || error) return false;
    if (!output || typeof output !== "object" || Array.isArray(output)) {
      return cap.outputSchema.type !== "object";
    }
    const required = (cap.outputSchema as { required?: string[] }).required ?? [];
    for (const f of required) {
      if (!(f in (output as Record<string, unknown>)) || (output as Record<string, unknown>)[f] == null) {
        return false;
      }
    }
    return true;
  })();
  const shareable = transactionId ? getShareableUrl(transactionId) : null;
  return {
    transaction_id: transactionId,
    timestamp: new Date().toISOString(),
    capability: cap.slug,
    data_source: cap.dataSource ?? cap.slug,
    data_classification: cap.dataClassification ?? "unknown",
    transparency_marker: marker,
    ai_description: aiInvolvement,
    data_jurisdiction: getProcessingJurisdictions("stable_api", cap.transparencyTag).join(",") || "unknown",
    processing_location: getProcessingLocation(),
    execution_mode: "sync",
    latency_ms: latencyMs,
    input_hash: inputHash,
    schema_validated: schemaValidated,
    // x402-specific payment context preserved alongside the compliance shape.
    payment_method: "x402",
    settlement_id: settlementId ?? null,
    payer_address: payerAddress ?? null,
    price_usd: priceUsd,
    // Sanitised HERE, not at the callers.
    //
    // Both reviewers flagged this: the builder itself was unguarded, and the
    // solution path DID reach it with raw text (outcome.error_message traces
    // to err.message in lib/execution-outcome.ts). The capability path already
    // passed sanitised text, so the leak was one caller wide -- and one new
    // caller from reopening. Sanitising in the builder makes the write-side
    // authority true for this rail too, rather than true for one of its paths.
    ...(error ? { error: sanitizeFailureReason(error).substring(0, 500) } : {}),
    compliance: {
      ai_involvement: aiInvolvement,
      personal_data_processed: cap.processesPersonalData,
      personal_data_categories: cap.personalDataCategories,
      human_oversight: "autonomous",
      data_retention_days: TRANSACTION_RETENTION_DAYS,
      // P-035: no access_endpoint / deletion_endpoint here. x402 rows have no
      // owning account (userId null), so GET and DELETE /v1/transactions/:id
      // answer 404 for them; naming those endpoints offered access nobody has.
      ...(transactionId && shareable ? {
        shareable_url: shareable.url,
        shareable_url_expires_at: shareable.expiresAt,
      } : {}),
      // P-035: the same statements as lib/do/audit.ts, and gated the same way
      // (cert-audit Y-9). This builder claimed EU AI Act articles 12, 13 and
      // 50 on every x402 call, algorithmic ones included, so an iban-validate
      // record said "AI-generated content marked" when no AI ran.
      regulations_addressed: {
        ...(marker !== "algorithmic" ? {
          eu_ai_act: {
            article_12: AUDIT_REGULATION_TEXT.x402_ai_act_article_12,
            article_13: AUDIT_REGULATION_TEXT.ai_act_article_13,
            article_50: AUDIT_REGULATION_TEXT.ai_act_article_50,
          },
        } : {}),
        gdpr: {
          article_30: AUDIT_REGULATION_TEXT.gdpr_article_30,
        },
      },
    },
  };
}

/** Test seam: the audit body an x402 capability call records (P-035 tests). */
export const __buildX402AuditTrailForTests = buildX402AuditTrail;

/** Test seam: the insert values are only observable through this function. */
export function __recordX402TransactionForTests(args: RecordX402Args): Promise<string | null> {
  return recordX402Transaction(args);
}

/** The record of an x402 call, as it is written when the call ends. */
function x402Record(args: RecordX402Args) {
  // F-AUDIT-01 / CCO #3: dataJurisdiction is the actual processing region(s),
  // computed from Strale's region + LLM provider region based on transparencyTag.
  const jurisdictions = getProcessingJurisdictions(
    "stable_api",
    args.transparencyTag,
  ).join(",") || "unknown";
  // CRIT-8: build the rich audit_trail shape when cap-side context is
  // available (capability path); fall back to the leaner shape for
  // solutions and any path that doesn't supply capForAudit.
  // Without a claim the row has no id before the INSERT: buildX402AuditTrail's
  // shareable_url is then filled in by a follow-up UPDATE.
  const auditTrail = args.capForAudit
    ? buildX402AuditTrail({
        transactionId: args.claimId ?? null,
        cap: { slug: args.slug, ...args.capForAudit },
        inputs: args.inputs,
        output: args.output,
        latencyMs: args.latencyMs,
        priceUsd: args.priceUsd,
        settlementId: args.settlementId,
        payerAddress: args.payerAddress,
        error: args.error,
      })
    : {
        // Legacy lean shape for solution path (and any caller that doesn't
        // populate capForAudit). Rich solution-path audit is a v1.1 task.
        payment_method: "x402",
        settlement_id: args.settlementId ?? null,
        payer_address: args.payerAddress ?? null,
        price_usd: args.priceUsd,
        capability: args.slug,
        latency_ms: args.latencyMs,
        timestamp: new Date().toISOString(),
        // Same reason as the rich shape above.
        ...(args.error ? { error: sanitizeFailureReason(args.error).substring(0, 500) } : {}),
      };
  return {
    // Captured at INSERT because neither is recoverable later:
    // the rail is not a property of the row, and the deploy commit
    // drifts the moment anything redeploys (block 0110).
    receiptRail: "x402",
    receiptDeployCommit: deployCommitOrNull(),
    userId: null,
    capabilityId: args.capabilityId,
    solutionSlug: args.solutionSlug,
    status: args.error ? "failed" : "completed",
    clientMeta: args.clientMeta ?? null,
    // Never the raw value of a never-persisted field (lib/never-persist-inputs.ts).
    input: inputForPersistence(args.slug, args.inputs),
    output: outputForPersistence(args.slug, args.output) ?? undefined,
    ...(args.provenance ? { provenance: args.provenance } : {}),
    error: args.error ?? null,
    priceCents: args.priceCents,
    latencyMs: args.latencyMs,
    auditTrail,
    transparencyMarker: args.transparencyTag ?? "algorithmic",
    dataJurisdiction: jurisdictions,
    isFreeTier: false,
    paymentMethod: "x402",
    x402SettlementId: args.settlementId ?? null,
    x402PaymentHash: args.error ? null : args.paymentHash ?? null,
    complianceHashState: "pending",
    // MCP funnel P0: stable pseudonymous payer identity for distinct-payer
    // / repeat-rate analytics — see hashX402Payer's docstring. The raw
    // address stays in auditTrail.payer_address (above) for refund/
    // reconciliation; this column is the surface the weekly rollup reads.
    x402PayerHash: hashX402Payer(args.payerAddress) ?? null,
    priceUsd: args.priceUsd.toFixed(4),
    completedAt: new Date(),
  };
}

/**
 * What a payment is about to buy, for settleX402Execution to keep while the money
 * moves. `output` is the answer itself: openClaimedX402Intent keeps what may be kept.
 */
function x402Answer(args: RecordX402Args): X402Answer {
  const { status: _s, error: _e, priceCents: _p, completedAt: _c, complianceHashState: _h, x402SettlementId: _i, x402PaymentHash: _ph, ...answer } = x402Record(args);
  return { ...answer, output: args.output };
}

async function recordX402Transaction(args: RecordX402Args): Promise<string | null> {
  const db = getDb();
  try {
    const values = x402Record(args);
    const claimId = args.claimId;
    // `confirmedEnd` gives null for a claim that was finished although its write reported an error.
    const [row] = claimId
      ? await confirmedEnd(db, claimId, values.completedAt, () => db.update(transactions).set(values).where(and(eq(transactions.id, claimId),
          eq(transactions.status, "executing"))).returning({ id: transactions.id })) ?? [{ id: claimId }]
      : await db.insert(transactions).values(values).returning({ id: transactions.id });
    // No open claim left to finish: fine if the reconciler recorded this very
    // payment with its answer while the request was held up, lost in any other case.
    const alreadyRecorded = !row && !!args.claimId && !!args.settlementId && await recordedForSettlement(args.claimId, args.settlementId);
    if (!row && !alreadyRecorded) throw new Error("x402 claim finalization matched no row");
    const insertedId = row?.id ?? args.claimId ?? null;
    // CRIT-8 follow-up: now that we have the row's id, rebuild the audit
    // with the shareable_url / endpoint fields populated and overwrite.
    // Same-tx rebuild not used here because the rich shape is only
    // valuable when transactionId is real — and we get the id from the
    // INSERT's returning(). Best-effort UPDATE; failure leaves the row
    // with the pre-id audit body, which is still richer than the
    // pre-CRIT-8 stub.
    if (insertedId && args.capForAudit && !args.claimId) {
      const fullAudit = buildX402AuditTrail({
        transactionId: insertedId,
        cap: { slug: args.slug, ...args.capForAudit },
        inputs: args.inputs,
        output: args.output,
        latencyMs: args.latencyMs,
        priceUsd: args.priceUsd,
        settlementId: args.settlementId,
        payerAddress: args.payerAddress,
        error: args.error,
      });
      try {
        await db
          .update(transactions)
          .set({ auditTrail: fullAudit })
          .where(eq(transactions.id, insertedId));
      } catch (updErr) {
        logError("x402-audit-rebuild-failed", updErr, { transactionId: insertedId });
      }
    }
    // WP5: the row landed, so the intent is discharged. Best-effort — the
    // customer-facing record must never fail to land because bookkeeping did,
    // and a missed mark leaves an intent the reconciler resolves as
    // already-recorded.
    persistCallCost(insertedId);
    if (args.settlementId) {
      try {
        await settlementIntent.markRecordedBySettlement(db, {
          settlementId: args.settlementId,
          transactionId: insertedId,
        });
      } catch (intentErr) {
        logError("x402-intent-mark-recorded-failed", intentErr, {
          settlementId: args.settlementId,
        });
      }
    }
    // The row is inserted already terminal on this rail, so there is no
    // separate settlement write to wait for. For a solution, the step outputs
    // travel inside `args.output` as `{ steps, errors }` - the same shape
    // solution-execute.ts stores - so the step slugs are recoverable here.
    if (insertedId) {
      const stepMap = (args.output as { steps?: Record<string, unknown> } | null)?.steps;
      await settleExecutionReceipt(db, {
        transactionId: insertedId,
        rail: "x402",
        solutionSlug: args.solutionSlug,
        ranStepSlugs: args.solutionSlug && stepMap ? stepsThatRan(stepMap) : [],
      });
    }

    return insertedId;
  } catch (err) {
    await captureX402RecordingFailure(db, args, err);
    return null;
  }
}

// ─── Route ──────────────────────────────────────────────────────────────────

export const x402GatewayV2 = new Hono();

// Permissive CORS — payment IS the auth
x402GatewayV2.use("/*", x402Cors());

// ─── Discovery: /x402/catalog ───────────────────────────────────────────────

/**
 * Which optional projections a caller asked for: `?include=output_schema`,
 * comma-separated. Unknown names are ignored rather than refused — this is a
 * discovery endpoint, and a crawler sending a name we do not know yet should
 * still get a catalogue.
 *
 * Why `output_schema` is opt-in rather than always present: every one of the
 * 271 listed capabilities carries a populated output schema, so including it
 * unconditionally takes the response from 203 KB to 574 KB raw, and — measured
 * on the real payload rather than assumed — from 40 KB to 182 KB gzipped,
 * which is what actually crosses the wire. That is a 4.5x regression on an
 * unauthenticated endpoint that discovery crawlers poll, in exchange for
 * something a buyer already receives per-capability: the 402 challenge for a
 * given slug embeds the same schema under `accepts[].outputSchema`, at the
 * moment of authorization and in ~3.5 KB. Bulk consumers that genuinely want
 * every contract in one request ask for it; everyone else keeps the small
 * catalogue.
 */
function requestedIncludes(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

x402GatewayV2.get("/catalog", rateLimitByIp(120, 60_000), async (c) => {
  recordDiscoveryHit("/x402/catalog", c.req, {
    src: c.req.query("src"),
    ip: (clientIpOrNull(c) ?? undefined),
  });
  await ensureCache();

  const includes = requestedIncludes(c.req.query("include"));
  const withOutputSchema = includes.has("output_schema");

  const caps = [..._capCache.values()].map((cap) => ({
    slug: cap.slug,
    name: cap.name,
    description: cap.description,
    price_usd: cap.x402PriceUsd,
    method: cap.x402Method,
    endpoint: `${BASE_URL}/x402/v2/${cap.slug}`,
    input_schema: cap.inputSchema,
    // Solutions deliberately never gain this key: the solutions table has no
    // output_schema column (see ensureCache), so an absent contract must stay
    // absent rather than be rendered as null and read as "declared empty".
    ...(withOutputSchema ? { output_schema: cap.outputSchema } : {}),
  }));

  const sols = [..._solCache.values()].map((sol) => ({
    slug: sol.slug,
    name: sol.name,
    description: sol.description,
    price_usd: sol.x402PriceUsd,
    method: "POST",
    endpoint: `${BASE_URL}/x402/v2/solutions/${sol.slug}`,
    input_schema: sol.inputSchema,
  }));

  c.header("Cache-Control", "public, max-age=60");
  return c.json({
    x402: true,
    network: NETWORK,
    // Must reflect the facilitator payments actually settle through, not the
    // legacy URL env var — see getFacilitatorUrl in lib/x402-gateway.ts.
    facilitator: getFacilitatorUrl(),
    wallet: WALLET_ADDRESS || null,
    capabilities: caps,
    solutions: sols,
    total: caps.length + sols.length,
  });
});

/**
 * Does this slug name anything we sell, on any rail?
 *
 * Cached for the same reason the catalogue caches: this runs on an
 * unauthenticated route that discovery crawlers hammer, and it must not turn
 * every stray 404 into a database round-trip. A miss on the cache is a single
 * indexed lookup; the cache itself is rebuilt lazily.
 */
const KNOWN_SLUG_TTL_MS = 15 * 60 * 1000;
let _knownSlugs: Set<string> | null = null;
let _knownSlugsAt = 0;

async function isKnownSlug(slug: string): Promise<boolean> {
  const now = Date.now();
  if (!_knownSlugs || now - _knownSlugsAt > KNOWN_SLUG_TTL_MS) {
    try {
      const rows = (await getDb().execute(sql`
        SELECT slug FROM capabilities
        UNION ALL
        SELECT slug FROM solutions`)) as unknown as Array<{ slug: string }>;
      _knownSlugs = new Set(rows.map((r) => r.slug));
      _knownSlugsAt = now;
    } catch {
      // Fail toward the safer classification: an unclassified miss recorded as
      // "unknown" is a false build signal, so treat a lookup failure as
      // "probably known" and keep it out of the build queue.
      return true;
    }
  }
  return _knownSlugs.has(slug);
}

// ─── Solution execution: /x402/solutions/:slug ──────────────────────────────

x402GatewayV2.on(["GET", "POST"], ["/solutions/:slug", "/v2/solutions/:slug"], async (c) => {
  const slug = c.req.param("slug");
  // /x402/v2/* aliases always serve the v2 challenge generation; the legacy
  // path serves x402ChallengeVersion() (v1 until cutover). Discovery
  // surfaces advertise the v2 paths; existing payers keep the legacy ones.
  const isV2Path = c.req.path.startsWith("/x402/v2/");
  const challengeVersion: 1 | 2 = isV2Path ? 2 : x402ChallengeVersion();
  const resourceUrl = `${BASE_URL}${c.req.path}`;
  await ensureCache();

  const sol = _solCache.get(slug);
  // The catalogue cache is a routing hint, never the final authority on a
  // money path. Vendor suspension can disable a solution between cache
  // refreshes; re-check the two solution rail switches before presenting a
  // payment challenge, verifying a payment, or executing any step.
  if (sol) {
    const [live] = await getDb()
      .select({
        isActive: solutions.isActive,
        x402Enabled: solutions.x402Enabled,
      })
      .from(solutions)
      .where(eq(solutions.slug, slug))
      .limit(1);

    if (!live?.isActive || !live.x402Enabled) {
      _solCache.delete(slug);
      return c.json(
        { details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." },
          error: "Solution is no longer available via x402. No payment was taken.",
          hint: `${BASE_URL}/x402/catalog`,
        },
        503,
      );
    }
  }

  if (!sol) {
    const known = await isKnownSlug(slug);
    recordX402Miss({ slug, kind: known ? "x402_not_on_rail" : "x402_unknown_slug",
      detail: known ? "known solution, not enabled for x402" : "no such x402 solution",
      ...{ userAgent: c.req.header("user-agent") ?? null,
        ip: clientIpOrNull(c) } });
    return c.json(
      { details: { fix: "Choose an enabled slug from GET /x402/catalog and use its x402 URL.", docs_url: `${BASE_URL}/x402/catalog` }, error: "Solution not found or not available via x402.", hint: `${BASE_URL}/x402/catalog` },
      404,
    );
  }

  // Payment check FIRST — so Bazaar's empty-body discovery crawl gets a 402
  // (not a 400 from failed JSON parse). See capability handler for detail.
  //
  // Verify only; defer settlement until the solution has produced at least one
  // successful step (DEC-14). If the solution produces no output the caller is
  // not charged.
  let verified: X402VerifiedPayment | undefined;
  let paymentHash: string | null = null;
  let claimId: string | null = null;
  let releaseClaim = true;
  let executionStarted = false;
  if (sol.x402PriceUsd > 0) {
    const paymentHeader = extractPaymentHeader(c.req.raw.headers);

    if (!paymentHeader) {
      if (!isX402Configured()) {
        return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." }, error: "x402 payments not configured on this server." }, 503);
      }
      const { body } = build402(
        sol.name, sol.description, sol.x402PriceUsd,
        resourceUrl,
        sol.inputSchema, "POST", sol.outputSchema,
        challengeVersion,
        { kind: "solution", slug: sol.slug },
      );
      // Legacy paths: no Payment-Required header — the v1 body is the
      // canonical source, and a v1-encoded header trips v2-only header
      // decoders (e.g. @agentcash/discovery) which never fall back to body
      // parsing once any header is present. v2 paths: the header is
      // REQUIRED — @x402/core's client reads PAYMENT-REQUIRED first and its
      // body fallback is v1-only, so canonical v2 clients cannot pay a
      // header-less v2 challenge (found live-verifying the x402 example
      // template, 2026-08-13). A v2-encoded header doesn't retrigger the
      // @agentcash issue: that decoder chokes on v1 encodings, not v2.
      if (challengeVersion === 2) {
        c.header("PAYMENT-REQUIRED", encodeBudgetedPaymentRequiredHeader(body, sol.slug));
      }
      return c.json(body, 402);
    }

    if (!isX402Configured()) {
      return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." }, error: "x402 payments not configured." }, 503);
    }

    const solRebuild = build402(
      sol.name, sol.description, sol.x402PriceUsd,
      resourceUrl,
      sol.inputSchema, "POST", sol.outputSchema,
      challengeVersion,
      { kind: "solution", slug: sol.slug },
    );
    const verification = await verifyX402PaymentOnly(
      paymentHeader,
      sol.priceCents,
      sol.x402PriceUsd,
      {
        resource: resourceUrl,
        description: solRebuild.paymentRequirement.description as string,
        outputSchema: solRebuild.paymentRequirement.outputSchema as Record<string, unknown>,
      },
    );
    if (!verification.valid || !verification.verified) {
      // Spec-shaped failure: a full PaymentRequired body hands the client
      // fresh requirements to re-sign against, with the facilitator's
      // reason in the standard `error` field (v2 clients parse 402 bodies
      // strictly and would otherwise surface a parse error instead).
      const failBody = { ...solRebuild.body } as Record<string, unknown>;
      failBody.error = `Payment verification failed: ${verification.error ?? "unknown reason"}`;
      if (challengeVersion === 2) {
        c.header("PAYMENT-REQUIRED", encodeBudgetedPaymentRequiredHeader(failBody, sol.slug));
      }
      return c.json(failBody, 402);
    }
    verified = verification.verified;

    // Cert-audit C9: replay dedup. If this payment authorization was already
    // processed and recorded, return the cached row instead of re-running.
    // Only safe AFTER verify so an unverified replay can't probe for the
    // existence of cached rows.
    let schemaInputs: Record<string, unknown>;
    try {
      schemaInputs = await extractInputs(c, sol.inputSchema);
    } catch (err) {
      if ((err as { name?: string })?.name === "BodyLimitError") throw err;
      return c.json({ details: { fix: "Send a valid JSON object with Content-Type: application/json." }, error: "Invalid request body. Expected JSON." }, 400);
    }
    const unread = unreadCallOption(c.req.query(), schemaInputs, sol.inputSchema);
    if (unread) return c.json(unread, 400);
    // Before the payment is claimed: an input that cannot be recorded is never paid for.
    if (nestsTooDeep(schemaInputs)) return c.json({ details: { fix: NESTS_TOO_DEEP.fix }, error: NESTS_TOO_DEEP.message }, 400);
    const schemaFailure = validateDispatchInput(sol.slug, "x402", sol.inputSchema, schemaInputs);
    if (schemaFailure) return c.json(schemaFailure, schemaFailure.error_code === "capability_unavailable" ? 503 : 400);
    paymentHash = hashPaymentHeader(paymentHeader);
    let cached = await findCachedX402Response(paymentHash);
    if (!cached) {
      claimId = await claimX402Payment(paymentHash, null, sol.slug);
      if (!claimId) cached = await findCachedX402Response(paymentHash);
    }
    if (cached && x402PaymentBoundElsewhere(cached, { capabilityId: null, solutionSlug: sol.slug })) {
      return c.json(paymentBoundElsewhereBody("solution", sol.slug), 409);
    }
    if (!claimId) {
      if (cached?.status === "completed") {
        const { steps, errors = [] } = (storedBundleOutput(cached.output) ?? {}) as { steps?: unknown; errors?: string[] };
        return c.json({
          solution: sol.slug,
          steps: steps ?? storedBundleOutput(cached.output),
          // The first answer named the steps that were not done. Without them
          // this one reads as a complete run.
          ...(errors.length ? { errors: errors.map(redactedStepError) } : {}),
          _meta: {
            solution: sol.slug,
            replayed: true,
            note: "Returned from cache — same X-Payment header was already processed.",
            latency_ms: cached.latencyMs,
            provenance: storedBundleProvenance(cached.provenance),
            payment: cached.settlementId
              ? { method: "x402", settlement_id: cached.settlementId, price_usd: sol.x402PriceUsd }
              : { method: "x402", price_usd: sol.x402PriceUsd },
          },
        });
      }
      return c.json(
        { details: { retryable: false, fix: "Check the prior transaction, then sign a fresh payment authorization before retrying this work." }, error: "A request with this payment is already in progress or has failed", solution: sol.slug, _meta: { replayed: true } },
        502,
      );
    }
  }

  try {
  // Extract inputs (after verify, before settle — bad input returns 4xx without charging)
  let inputs: Record<string, unknown>;
  try {
    inputs = await extractInputs(c, sol.inputSchema);
  } catch (err) {
    // Reviewer-found. extractInputs rethrows a body-cap abort so the rail can
    // answer 413 -- and this catch turned it straight back into a 400, which
    // is where the first version of that fix quietly failed. Hono's bodyLimit
    // emits its 413 only when the error reaches `c.error`, so a handler that
    // absorbs it defeats the middleware no matter what extractInputs does.
    if ((err as { name?: string })?.name === "BodyLimitError") throw err;
    return c.json({ details: { fix: "Send a valid JSON object with Content-Type: application/json." }, error: "Invalid request body. Expected JSON." }, 400);
  }

  // Same input-validation guard as the wildcard capability handler. The
  // solutions handler previously had NO input validation at all — a bad
  // or empty body ran straight into executeSolution() and surfaced
  // whichever step's raw error came back first.
  if (sol.x402PriceUsd <= 0) {
    if (nestsTooDeep(inputs)) return c.json({ details: { fix: NESTS_TOO_DEEP.fix }, error: NESTS_TOO_DEEP.message }, 400);
    const failure = validateDispatchInput(sol.slug, "x402", sol.inputSchema, inputs);
    if (failure) return c.json(failure, failure.error_code === "capability_unavailable" ? 503 : 400);
  }
  const solValidation = validateX402Input(inputs, sol.inputSchema);
  if (!solValidation.ok) {
    return schemaBadRequest(c, solValidation.error, sol.inputSchema, "invalid_request", undefined, { kind: "solution", slug: sol.slug });
  }

  // Execute solution steps via shared orchestration module
  if (claimId && paymentHash) await beginX402Execution(claimId, paymentHash);
  executionStarted = true;
  const solutionPayer = verified ? extractPayerAddress(verified) : null;
  const solutionIp = clientIpOrNull(c);
  const result = await runAsCaller(callerKeyForRequest(solutionIp, solutionPayer), () => executeSolution(sol.id, inputs, {
    // x402 callers have no account — payment IS the auth. Null here is the
    // honest value, and it matches how x402 transaction rows already record
    // the payer (2,592 paid rows in a 30-day window carry a NULL user_id).
    userId: null,
  }));

  if (!result) {
    executionStarted = false; // No configured step reached an executor.
    return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." }, error: "Solution has no steps configured." }, 503);
  }

  // WP4: billability comes from the canonical outcome, not from a predicate
  // local to this rail. Before this, the token `gated` appeared zero times in
  // this file, so a solution whose gate tripped refunded the wallet customer in
  // full and settled the x402 customer in full — same execution, opposite
  // billing, decided by the caller's payment method. `result.gated` was
  // available here the whole time; nothing read it.
  const outcome = outcomeOfBundleRun(sol.slug, result);

  if (!outcome.billable) {
    // WP4 remediation. Two things the first version got wrong by returning
    // early:
    //
    // 1. Audit divergence. The wallet rail refunds a gated run AND still
    //    writes a terminal transaction row with its full audit trail, so the
    //    run appears in /v1/audit. Returning here left the x402 run invisible
    //    — a cross-rail inconsistency in exactly the dimension this package
    //    claims to unify.
    // 2. Free re-execution. Without a paymentHash row the cert-audit C9 replay
    //    cache has nothing to match, so the same signed authorization could be
    //    replayed until expiry, re-running the pre-gate steps at Strale's
    //    external-API cost with zero revenue. A gate is the deterministic
    //    repeat case — a registry that is down stays down — so this is the
    //    worst place to leave that open.
    //
    // Recorded unsettled (DEC-14): the row proves the call happened and
    // carries no payment.
    try {
      await recordX402Transaction({
        claimId,
        clientMeta: extractClientMeta(c.req, {
          src: c.req.query("src"),
          ip: (clientIpOrNull(c) ?? undefined),
        }) ?? null,
        capabilityId: null,
        solutionSlug: sol.slug,
        slug: sol.slug,
        inputs,
        output: { steps: result.steps, errors: result.errors },
        ...(result.provenance ? { provenance: result.provenance } : {}),
        // Same sources the success path uses below: the executor's own measured
        // latency, and the "mixed" transparency tag a bundle carries because
        // its steps may differ.
        latencyMs: result.latency_ms,
        priceCents: 0,
        priceUsd: sol.x402PriceUsd,
        transparencyTag: "mixed",
        settlementId: undefined,
        payerAddress: verified ? extractPayerAddress(verified) : null,
        error: outcome.error_message ?? "no step produced usable output",
        paymentHash,
      });
    } catch (recordErr) {
      logError("x402-solution-unbillable-record-failed", recordErr, { slug: sol.slug });
    }

    // Promise-audit T1 follow-up 42. This answered retryable for every
    // unbillable run, a tripped gate and an all-refusal run included, and
    // dropped each step's own advice. A retry is advised only when one could
    // change at least one failed step.
    const bundleRetryable = outcome.retryable && anyStepRetryable(result.failures);
    // The bundle's own message says only that no step answered; the first failed step says why.
    const firstFailure = result.failures[0]?.details.error;
    logFailedExecution({
      rail: "x402_solution", slug: sol.slug, failedSteps: result.failures.map((f) => f.capability_slug),
      reason: typeof firstFailure === "string" ? firstFailure : outcome.error_message,
      httpStatus: 502, durationMs: result.latency_ms, charged: false,
    });
    return c.json(
      { details: {
          retryable: bundleRetryable,
          next_step: bundleRetryable
            ? "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog."
            : "A retry with the same input gets the same answer; check the input (and each failed step's advice under 'errors'), or choose another enabled tool from GET /x402/catalog.",
          ...(result.failures.length ? { errors: stepFailureEntries(result.failures) } : {}),
        },
        error:
          outcome.failure_class === "gate_tripped" || outcome.steps_succeeded > 0
            ? `Solution could not run: ${outcome.error_message}. No payment was taken.`
            : "Solution failed — no steps produced output. No payment was taken.",
        solution: sol.slug,
        failure_class: outcome.failure_class,
        steps: result.steps,
        errors: result.errors,
        ...(result.provenance ? { _meta: { solution: sol.slug, provenance: result.provenance } } : {}),
      },
      502,
    );
  }

  const record: RecordX402Args = {
    claimId,
    clientMeta: extractClientMeta(c.req, {
      src: c.req.query("src"),
      ip: (clientIpOrNull(c) ?? undefined),
    }) ?? null,
    capabilityId: null,
    solutionSlug: sol.slug,
    slug: sol.slug,
    inputs,
    output: { steps: result.steps, errors: result.errors },
    ...(result.provenance ? { provenance: result.provenance } : {}),
    latencyMs: result.latency_ms,
    priceCents: sol.priceCents,
    priceUsd: sol.x402PriceUsd,
    transparencyTag: "mixed",
    payerAddress: verified ? extractPayerAddress(verified) : null,
    paymentHash,
  };
  let settlementId: string | undefined;
  if (verified) {
    const settled = await settleX402Execution({
      verified, paymentHash,
      intent: { slug: sol.slug, solutionSlug: sol.slug, priceCents: sol.priceCents, priceUsd: sol.x402PriceUsd },
      policy: { claimId, setReleaseClaim: (release) => { releaseClaim = release; } },
      answer: x402Answer(record),
    });
    if (!settled.valid) {
      return c.json(
        { details: { retryable: false, fix: "Check the payment status with your wallet before signing a fresh x402 payment matching the current accepts requirements." }, error: "Payment settlement failed", detail: settled.error },
        402,
      );
    }
    settlementId = settled.settlementId;
    // A settled payment burns its nonce, so it cannot be replayed to keep
    // this mark: only a caller who has actually paid gets the payer ceiling.
    markVerifiedX402Payer(c);
    if (settlementId) {
      c.header("X-Payment-Response", encodePaymentResponseHeader(settlementId));
    }
  }

  // CCO P0 #12: AWAIT the record. Settlement happened on-chain and is
  // irreversible; if the INSERT fails, recordX402Transaction writes an
  // orphan-settlement row for manual reconciliation. If we fire-and-forget
  // here, an INSERT failure has nowhere to land.
  // F-AUDIT-01 / CCO #3: dataJurisdiction is no longer passed here; it's
  // computed inside recordX402Transaction from Strale's actual region +
  // LLM reach derived from transparencyTag.
  await recordX402Transaction({ ...record, settlementId });

  return c.json({
    solution: sol.slug,
    steps: result.steps,
    errors: result.errors.length > 0 ? result.errors : undefined,
    _meta: {
      solution: sol.slug,
      step_count: result.step_count,
      latency_ms: result.latency_ms,
      provenance: result.provenance,
      payment: settlementId
        ? { method: "x402", settlement_id: settlementId, price_usd: sol.x402PriceUsd }
        : { method: "x402", price_usd: sol.x402PriceUsd },
    },
  });
  } finally {
    if (claimId && paymentHash && releaseClaim) await releaseX402Claim(claimId, paymentHash, executionStarted);
  }
});

// ─── Wildcard capability handler: /x402/:slug ───────────────────────────────

x402GatewayV2.on(["GET", "POST"], ["/:slug", "/v2/:slug"], async (c) => {
  const slug = c.req.param("slug");
  // Skip reserved paths handled by explicit routes above
  if (slug === "catalog" || slug === "solutions" || slug === "v2") return c.notFound();

  // See the solutions handler: /x402/v2/* always serves the v2 challenge.
  const isV2Path = c.req.path.startsWith("/x402/v2/");
  const challengeVersion: 1 | 2 = isV2Path ? 2 : x402ChallengeVersion();
  const resourceUrl = `${BASE_URL}${c.req.path}`;

  await ensureCache();

  const cap = _capCache.get(slug);

  if (cap && hasMissingRequiredCredential(cap.slug)) {
    return c.json(apiError("capability_unavailable", "This capability is temporarily unavailable. Contact Strale support."), 503);
  }

  // WP8: the cache is a ROUTING HINT, not an eligibility authority.
  //
  // It holds for 60 seconds, and the quality floor delists by clearing
  // x402_enabled — so a capability quarantined mid-window kept selling until
  // the cache turned over. Delisting is precisely the event that must take
  // effect immediately: the floor fires because a capability is failing real
  // customers, and up to a minute of further sales is the opposite of the
  // intent.
  //
  // One indexed read on the money path, before anything is executed or
  // settled. Checked against the same predicate every other rail uses, so a
  // capability cannot be servable here and not there.
  if (cap) {
    const [live] = await getDb()
      .select({
        isActive: capabilities.isActive,
        x402Enabled: capabilities.x402Enabled,
        marketplaceEligible: capabilities.marketplaceEligible,
        visible: capabilities.visible,
        lifecycleState: capabilities.lifecycleState,
      })
      .from(capabilities)
      .where(eq(capabilities.slug, slug))
      .limit(1);

    if (!live || !isX402RailEligible(live)) {
      // Drop the stale entry so the next caller does not pay for the same
      // lookup, and answer as the catalogue would once it refreshes.
      _capCache.delete(slug);
      return c.json(
        { details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." },
          error: "Capability is no longer available via x402. No payment was taken.",
          hint: `${BASE_URL}/x402/catalog`,
        },
        503,
      );
    }
  }

  if (!cap) {
    // Two very different things wear the same 404. Distinguish them before
    // recording, or the demand table fills with "someone wanted X" for every
    // X we already sell — see X402MissKind.
    const known = await isKnownSlug(slug);
    recordX402Miss({ slug, kind: known ? "x402_not_on_rail" : "x402_unknown_slug",
      detail: known ? "known capability, not enabled for x402" : "no such x402 capability",
      ...{ userAgent: c.req.header("user-agent") ?? null,
        ip: clientIpOrNull(c) } });
    return c.json(
      { details: { fix: "Choose an enabled slug from GET /x402/catalog and use its x402 URL.", docs_url: `${BASE_URL}/x402/catalog` }, error: "Capability not found or not available via x402.", hint: `${BASE_URL}/x402/catalog` },
      404,
    );
  }

  // Free capabilities ($0.00) skip payment
  const isFree = cap.x402PriceUsd === 0;
  let verified: X402VerifiedPayment | undefined;
  let paymentHash: string | null = null;
  let claimId: string | null = null;
  let releaseClaim = true;
  let executionStarted = false;

  // An open breaker refuses the call before the payment is verified, as POST
  // /v1/do does before it touches the wallet. Two requests still get through:
  // one without a payment gets its 402 quote (a discovery crawler drops a
  // resource that answers anything else), and one whose payment already has a
  // stored call goes on to the replay path below, so a buyer can still collect
  // an answer they paid for.
  const sentPayment = isFree ? null : extractPaymentHeader(c.req.raw.headers);
  if (isFree || (sentPayment && isX402Configured())) {
    const open = await openBreaker(cap.slug);
    if (open && !(sentPayment && await findCachedX402Response(hashPaymentHeader(sentPayment)))) {
      return c.json(apiError(
        "capability_unavailable",
        `${open.reason ?? `Capability '${cap.slug}' is temporarily suspended.`} No payment was taken.`,
        {
          circuit_state: open.state,
          next_retry_at: open.next_retry_at ?? null,
          // The signed payment sent now may have expired by then.
          ...(sentPayment ? { next_step: `Retry ${open.next_retry_at ? `after ${open.next_retry_at}` : "later"} with a freshly signed payment.` } : {}),
        },
      ), 503);
    }
  }

  // Payment check FIRST — before any input validation. CDP's Bazaar crawler
  // sends an empty request to discover endpoints and requires HTTP 402 back.
  // Returning 400 (missing required fields) on empty bodies prevents indexing:
  // https://docs.cdp.coinbase.com/x402/quickstart-for-sellers — "If your
  // server returns any other status code (e.g. 400 Bad Request), the resource
  // will not be indexed."
  //
  // We VERIFY the signed authorization here but defer SETTLE until after the
  // capability has successfully produced output (DEC-14). Input validation and
  // capability failures no longer charge the caller; the signed authorization
  // simply expires via maxTimeoutSeconds.
  if (!isFree) {
    const paymentHeader = extractPaymentHeader(c.req.raw.headers);

    if (!paymentHeader) {
      if (!isX402Configured()) {
        return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." }, error: "x402 payments not configured on this server." }, 503);
      }
      const { body } = build402(
        cap.name, cap.description, cap.x402PriceUsd,
        resourceUrl,
        cap.inputSchema, cap.x402Method, cap.outputSchema,
        challengeVersion,
        { kind: "capability", slug: cap.slug },
      );
      // See the solutions handler note: header only on v2 paths.
      if (challengeVersion === 2) {
        c.header("PAYMENT-REQUIRED", encodeBudgetedPaymentRequiredHeader(body, cap.slug));
      }
      // After the header is encoded, so the note is in the JSON body only.
      return c.json(cap.isFreeTier ? { ...body, error: `${body.error} ${X402_FREE_TIER_NOTE}` } : body, 402);
    }

    if (!isX402Configured()) {
      return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." }, error: "x402 payments not configured." }, 503);
    }

    // Rebuild the same requirement so verify carries the discovery
    // outputSchema (v1 Bazaar indexing path) and the canonical resource URL.
    // The same handle is reused at settle time below.
    const capRebuild = build402(
      cap.name, cap.description, cap.x402PriceUsd,
      resourceUrl,
      cap.inputSchema, cap.x402Method, cap.outputSchema,
      challengeVersion,
      { kind: "capability", slug: cap.slug },
    );
    const verification = await verifyX402PaymentOnly(
      paymentHeader,
      cap.priceCents,
      cap.x402PriceUsd,
      {
        resource: resourceUrl,
        description: capRebuild.paymentRequirement.description as string,
        outputSchema: capRebuild.paymentRequirement.outputSchema as Record<string, unknown>,
      },
    );
    if (!verification.valid || !verification.verified) {
      // Spec-shaped failure — see the solutions handler.
      const failBody = { ...capRebuild.body } as Record<string, unknown>;
      failBody.error = `Payment verification failed: ${verification.error ?? "unknown reason"}`;
      if (challengeVersion === 2) {
        c.header("PAYMENT-REQUIRED", encodeBudgetedPaymentRequiredHeader(failBody, cap.slug));
      }
      return c.json(failBody, 402);
    }
    verified = verification.verified;

    // Cert-audit C9: replay dedup. Same logic as the solutions handler —
    // if this payment authorization already produced a recorded transaction,
    // return the cached output and don't re-execute or re-settle.
    let schemaInputs: Record<string, unknown>;
    try {
      schemaInputs = await extractInputs(c, cap.inputSchema);
    } catch (err) {
      if ((err as { name?: string })?.name === "BodyLimitError") throw err;
      return c.json({ details: { fix: "Send a valid JSON object with Content-Type: application/json." }, error: "Invalid request body. Expected JSON." }, 400);
    }
    const unread = unreadCallOption(c.req.query(), schemaInputs, cap.inputSchema);
    if (unread) return c.json(unread, 400);
    // Before the payment is claimed: an input that cannot be recorded is never paid for.
    if (nestsTooDeep(schemaInputs)) return c.json({ details: { fix: NESTS_TOO_DEEP.fix }, error: NESTS_TOO_DEEP.message }, 400);
    const schemaFailure = validateDispatchInput(cap.slug, "x402", cap.inputSchema, schemaInputs);
    if (schemaFailure) return c.json(schemaFailure, schemaFailure.error_code === "capability_unavailable" ? 503 : 400);
    paymentHash = hashPaymentHeader(paymentHeader);
    let cached = await findCachedX402Response(paymentHash);
    if (!cached) {
      claimId = await claimX402Payment(paymentHash, cap.id, null);
      if (!claimId) cached = await findCachedX402Response(paymentHash);
    }
    if (cached && x402PaymentBoundElsewhere(cached, { capabilityId: cap.id, solutionSlug: null })) {
      return c.json(paymentBoundElsewhereBody("capability", cap.slug), 409);
    }
    if (!claimId) {
      if (cached?.status === "completed") {
        return c.json({
          ...((cached.output as Record<string, unknown>) ?? {}),
          _meta: {
            capability: cap.slug,
            replayed: true,
            note: "Returned from cache — same X-Payment header was already processed.",
            latency_ms: cached.latencyMs,
            payment: cached.settlementId
              ? { method: "x402", settlement_id: cached.settlementId, price_usd: cap.x402PriceUsd }
              : { method: "x402", price_usd: cap.x402PriceUsd },
          },
        });
      }
      return c.json(
        { details: { retryable: false, fix: "Check the prior transaction, then sign a fresh payment authorization before retrying this work." }, error: "A request with this payment is already in progress or has failed", capability: cap.slug, _meta: { replayed: true } },
        502,
      );
    }
  }

  try {
  // Method check (after verify — crawler hits with any method)
  if (c.req.method === "GET" && !isSimpleSchema(cap.inputSchema)) {
    return c.json(
      { details: { fix: "Send a POST request with Content-Type: application/json and the tool parameters in the JSON body." }, error: "This capability requires POST with JSON body.", input_schema: cap.inputSchema },
      405,
    );
  }

  // Extract inputs (after verify, before settle — bad input returns 4xx without charging)
  let inputs: Record<string, unknown>;
  try {
    inputs = await extractInputs(c, cap.inputSchema);
  } catch (err) {
    // Reviewer-found. extractInputs rethrows a body-cap abort so the rail can
    // answer 413 -- and this catch turned it straight back into a 400, which
    // is where the first version of that fix quietly failed. Hono's bodyLimit
    // emits its 413 only when the error reaches `c.error`, so a handler that
    // absorbs it defeats the middleware no matter what extractInputs does.
    if ((err as { name?: string })?.name === "BodyLimitError") throw err;
    return c.json({ details: { fix: "Send a valid JSON object with Content-Type: application/json." }, error: "Invalid request body. Expected JSON." }, 400);
  }

  // validateX402Input handles classic `required: [...]`, anyOf/oneOf
  // required-groups (either/or capabilities like tech-stack-detect and
  // image-to-text), and wholly-empty input against a properties-only
  // schema that declares no `required` at all — see
  // lib/x402-input-validation.ts for the full rationale. Runs after verify
  // (per the Bazaar-indexing constraint above) and before settle (bad
  // input never costs the caller).
  if (cap.x402PriceUsd <= 0) {
    if (nestsTooDeep(inputs)) return c.json({ details: { fix: NESTS_TOO_DEEP.fix }, error: NESTS_TOO_DEEP.message }, 400);
    const failure = validateDispatchInput(cap.slug, "x402", cap.inputSchema, inputs);
    if (failure) return c.json(failure, failure.error_code === "capability_unavailable" ? 503 : 400);
  }
  const validation = validateX402Input(inputs, cap.inputSchema);
  if (!validation.ok) {
    // Distinct from the unknown-slug case: we sell this and they could not use
    // it. A product signal, not a catalogue one.
    recordX402Miss({ slug, kind: "x402_bad_input", detail: validation.error,
      ...{ userAgent: c.req.header("user-agent") ?? null,
        ip: clientIpOrNull(c) } });
    return schemaBadRequest(c, validation.error, cap.inputSchema, "invalid_request", undefined, { kind: "capability", slug: cap.slug });
  }

  // Execute capability
  const executor = getExecutor(cap.slug);
  if (!executor) {
    return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." }, error: "Capability executor unavailable. Try again later." }, 503);
  }

  // Phase A0b dispatcher gate. x402 callers are paying via USDC settlement,
  // so the context is customer_paid (allow regardless of cost_class).
  try {
    await assertGuardedAllow(cap.slug, {
      kind: "customer_paid",
      userId: null,
      transactionId: null,
    });
  } catch (err) {
    if (
      err instanceof CapabilityInvocationRefusedError ||
      err instanceof CapabilityNotClassifiedError ||
      err instanceof BudgetExhaustedError
    ) {
      return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff or choose another enabled tool from GET /x402/catalog." }, error: err.message }, 503);
    }
    throw err;
  }

  const startMs = Date.now();
  let result: Awaited<ReturnType<typeof executor>>;
  // WP9: the fact is written from the OUTPUT assessment as soon as the executor
  // returns, before `assertBillableOutput` can throw on it. Letting that throw
  // fall through to the catch would record the invocation as an executor error,
  // which is the wrong verdict — the executor answered, its answer was unusable,
  // and those are different failures for a capability's quality record.
  let factRecorded = false;
  try {
    // Same transient-retry policy as POST /v1/do (lib/retry.ts). Inside the
    // try and before settle, so a retry that still fails takes the unpaid
    // failure path below; the 300 s authorization window absorbs the ~1 s wait.
    const payer = verified ? extractPayerAddress(verified) : null;
    const callerIp = clientIpOrNull(c);
    // A tool with a per-call budget gets ONE deadline for the whole paid
    // call, set here, before the retry, so a retry gets only what the first
    // attempt left (lib/do/timeout.ts). Other tools keep no deadline.
    const callBudgetMs = x402CallBudgetMs(cap.slug);
    if (callBudgetMs !== null) setCostDeadline(callBudgetMs);
    result = await runAsCaller(callerKeyForRequest(callerIp, payer), async () => await executeWithTransientRetry(async input => {
      if (claimId && paymentHash) await beginX402Execution(claimId, paymentHash);
      executionStarted = true;
      return executor(input);
    }, inputs, cap));
    await recordPaidInvocation({
      capabilitySlug: cap.slug,
      rail: "x402_gateway",
      // x402 callers have no account -- payment IS the auth, so never free.
      userId: null,
      latencyMs: Date.now() - startMs,
      outcome: outcomeFromOutput(cap.slug, result.output, { inputSchema: cap.inputSchema, inputs }),
    });
    factRecorded = true;
    // WP4 remediation: the capability rail was missed in the first pass while
    // the package's exit condition claimed every rail was covered. Without
    // this, `POST /x402/:slug` settles on any resolution while the same
    // capability reached through `POST /v1/do` with an X-PAYMENT header does
    // not — a NEW cross-rail asymmetry introduced by the fix for the old one.
    //
    // Raised inside the try on purpose: the catch below already records a
    // failed x402 transaction and deliberately does not settle (CRIT-9,
    // DEC-14), which is exactly the handling an unusable output needs.
    assertBillableOutput(cap.slug, result.output);
    assertNoFilesOffAsyncPath(cap.slug, (result as { files?: unknown }).files);
  } catch (err) {
    if (!executionStarted) {
      logError("x402-execution-admission-failed", err, { slug: cap.slug });
      return c.json({ details: { retryable: true, next_step: "Retry with exponential backoff." },
        error: "Execution could not start. No payment was taken." }, 503);
    }
    // CRIT-9: executor failure was previously logged-only — no transactions
    // row, no audit record, no compliance evidence the call ever happened.
    // Now record a 'failed' x402 transaction with no settlement so failed
    // executions are visible in the same /v1/audit and verify surfaces as
    // wallet-path failures. Per DEC-14 we still do NOT settle on failure;
    // the signed authorization expires unused.
    const message = err instanceof Error ? err.message : String(err);
    const latencyMs = Date.now() - startMs;
    const sanitized = sanitizeFailureReason(message, { input: inputs, inputSchema: cap.inputSchema });
    // The row below holds the customer's text, so this line is the only record of which setting it was.
    if (namesOurSetting(message)) logWarn("x402-tool-setting", message.slice(0, 300), { slug: cap.slug });
    if (!factRecorded) {
      await recordPaidInvocation({
        capabilitySlug: cap.slug,
        rail: "x402_gateway",
        userId: null,
          latencyMs,
        outcome: outcomeFromError(err, { inputSchema: cap.inputSchema, inputs }),
      });
    }
    try {
      await recordX402Transaction({
        claimId,
    clientMeta: extractClientMeta(c.req, {
      src: c.req.query("src"),
      ip: (clientIpOrNull(c) ?? undefined),
    }) ?? null,
        capabilityId: cap.id,
        solutionSlug: null,
        slug: cap.slug,
        inputs,
        output: null,
        latencyMs,
        priceCents: cap.priceCents,
        priceUsd: cap.x402PriceUsd,
        transparencyTag: cap.transparencyTag,
        // No settlement on failure (DEC-14). Orphan-settlement table only
        // catches paid-but-unrecorded; this is unpaid-and-unsettled.
        settlementId: undefined,
        payerAddress: verified ? extractPayerAddress(verified) : null,
        error: sanitized ?? message,
        // Cert-audit C9: record the failure under the same payment hash so a
        // replay is short-circuited with the failure response, not re-run.
        paymentHash,
        capForAudit: {
          transparencyTag: cap.transparencyTag,
          capabilityType: cap.capabilityType,
          dataSource: cap.dataSource,
          dataClassification: cap.dataClassification,
          processesPersonalData: cap.processesPersonalData,
          personalDataCategories: cap.personalDataCategories,
          outputSchema: cap.outputSchema,
        },
      });
    } catch (recordErr) {
      logError("x402-failure-record-failed", recordErr, { slug: cap.slug });
    }
    // Same breaker signal as the wallet rail, where a call that ran out of
    // time does not count either. The limit is the tool's own x402 budget if it
    // has one, else the time a wallet call gets by default.
    const limitMs = x402CallBudgetMs(cap.slug) ?? defaultTimeoutSeconds(cap.slug) * 1000;
    if (latencyMs < limitMs) recordFailedCall(cap.slug, err, { inputSchema: cap.inputSchema, inputs });
    logFailedExecution({ rail: "x402_gateway", slug: cap.slug, reason: message, httpStatus: 400, durationMs: latencyMs, charged: false });
    // Attach input_schema/example even on an executor-thrown error — an
    // agent that got a validation-shaped message from inside the executor
    // (e.g. "Provide 'url' or 'domain'") should still learn the schema
    // instead of guessing from prose. error_code "execution_failed" tells
    // the agent this may be an upstream failure, not necessarily bad input
    // — so it can back off instead of mutating a valid request and paying
    // to retry it.
    return schemaBadRequest(c, sanitized, cap.inputSchema, "execution_failed", refusalDetails(err) ?? sourceBlockDetails(err), { kind: "capability", slug: cap.slug });
  }

  const latencyMs = Date.now() - startMs;

  const record: RecordX402Args = {
    claimId,
    clientMeta: extractClientMeta(c.req, {
      src: c.req.query("src"),
      ip: (clientIpOrNull(c) ?? undefined),
    }) ?? null,
    capabilityId: cap.id,
    solutionSlug: null,
    slug: cap.slug,
    inputs,
    output: result.output,
    latencyMs,
    priceCents: cap.priceCents,
    priceUsd: cap.x402PriceUsd,
    transparencyTag: cap.transparencyTag,
    payerAddress: verified ? extractPayerAddress(verified) : null,
    paymentHash,
    capForAudit: {
      transparencyTag: cap.transparencyTag,
      capabilityType: cap.capabilityType,
      dataSource: cap.dataSource,
      dataClassification: cap.dataClassification,
      processesPersonalData: cap.processesPersonalData,
      personalDataCategories: cap.personalDataCategories,
      outputSchema: cap.outputSchema,
    },
  };

  // Settle now that we have a real result. If settlement fails (rare — verify
  // already passed) surface a clear error; the client can retry the paid call.
  let settlementId: string | undefined;
  if (verified) {
    const settled = await settleX402Execution({
      verified, paymentHash,
      intent: { slug: cap.slug, solutionSlug: null, priceCents: cap.priceCents, priceUsd: cap.x402PriceUsd },
      policy: { claimId, setReleaseClaim: (release) => { releaseClaim = release; } },
      answer: x402Answer(record),
    });
    if (!settled.valid) {
      return c.json(
        { details: { retryable: false, fix: "Check the payment status with your wallet before signing a fresh x402 payment matching the current accepts requirements." }, error: "Payment settlement failed", detail: settled.error },
        402,
      );
    }
    settlementId = settled.settlementId;
    // A settled payment burns its nonce, so it cannot be replayed to keep
    // this mark: only a caller who has actually paid gets the payer ceiling.
    markVerifiedX402Payer(c);
    if (settlementId) {
      c.header("X-Payment-Response", encodePaymentResponseHeader(settlementId));
    }
  }

  // CCO P0 #12: AWAIT (see recordX402Transaction for orphan-settlement
  // handling). Settlement is irreversible; an INSERT failure must land
  // in x402_orphan_settlements for reconciliation, not vanish.
  // CRIT-8: pass capForAudit so buildX402AuditTrail produces the rich
  // compliance shape (was a 7-field stub previously).
  await recordX402Transaction({ ...record, settlementId });

  // Paid for, recorded and about to be sent: the same answer check and breaker
  // signal the wallet rail records. Not awaited, and it cannot throw here.
  recordServedAnswer({ slug: cap.slug, output: result.output, outputSchema: cap.outputSchema, latencyMs });

  return c.json({
    ...result.output,
    _meta: {
      capability: cap.slug,
      latency_ms: latencyMs,
      provenance: result.provenance,
      payment: settlementId
        ? { method: "x402", settlement_id: settlementId, price_usd: cap.x402PriceUsd }
        : { method: "free" },
    },
  });
  } finally {
    if (claimId && paymentHash && releaseClaim) await releaseX402Claim(claimId, paymentHash, executionStarted);
  }
});

// ─── Exported for .well-known/x402.json ─────────────────────────────────────

export async function getX402Manifest(): Promise<{
  x402: boolean;
  facilitator: string;
  network: string;
  wallet: string | null;
  endpoints: Array<{ path: string; method: string; price: string; currency: string; network: string; description: string }>;
}> {
  await ensureCache();

  // NOTE on the `price: string` shape (cert-audit follow-up 2026-04-30):
  // Looks like the lossy-formatted-currency anti-pattern that bit the
  // trust endpoint, but it isn't. The x402 protocol spec defines the
  // resource manifest's `price` as a string deliberately — USDC is a
  // 6-decimal-precision token whose atomic units are NOT integer cents,
  // and the manifest pairs `price` with `currency` so any consumer has
  // an unambiguous parse. Don't "fix" this to *_cents: it would break
  // x402 protocol compliance for every facilitator + scanner that reads
  // /.well-known/x402.json. The canonical numeric value is always
  // available server-side as `priceCents` (EUR) and the live USD figure
  // is `eurCentsToUsd(priceCents)` per DEC-20260502-A.
  // Ordered by what agents actually pay for, not by database order. This file
  // is fetched ~40 times a month by distinct agents; before 2026-08-15 they
  // landed on exchange-rate and token-security-check while our proven sellers
  // (email-validate, google-search) sat somewhere in a list of 334.
  const revenue = await sellerRevenueBySlug();
  const caps = rankBySales(
    [..._capCache.values()], revenue, (c) => c.slug, (c) => c.x402PriceUsd === 0);
  const sols = rankBySales([..._solCache.values()], revenue, (s) => s.slug);

  const endpoints = [
    ...caps.map((cap) => ({
      path: `/x402/v2/${cap.slug}`,
      method: cap.x402Method,
      price: eurCentsToUsdFixed(cap.priceCents),
      currency: "USDC",
      network: NETWORK,
      description: cap.description,
    })),
    ...sols.map((sol) => ({
      path: `/x402/v2/solutions/${sol.slug}`,
      method: "POST",
      price: eurCentsToUsdFixed(sol.priceCents),
      currency: "USDC",
      network: NETWORK,
      description: sol.description,
    })),
  ];

  return {
    x402: true,
    // Advertise the facilitator that actually processes verify/settle.
    facilitator: getFacilitatorUrl(),
    network: NETWORK,
    wallet: WALLET_ADDRESS || null,
    endpoints,
  };
}

// Spec-compliant fan-out per x402scan's DISCOVERY.md: minimal { version, resources }
// shape consumed by x402scan, awesome-x402 indexers, and similar discovery tools.
// Free-tier ($0) capabilities are excluded — they never return 402, so any probe
// against them fails. They remain reachable via /v1/capabilities and /x402/catalog.
export async function getX402WellKnownResources(): Promise<{ version: number; resources: string[] }> {
  await ensureCache();
  const resources = [
    // v2 alias paths: new discovery consumers (x402scan requires the v2
    // challenge shape) get the v2-serving endpoints; existing payers keep
    // the legacy /x402/:slug paths, which are no longer advertised here.
    ...[..._capCache.values()].filter((cap) => cap.x402PriceUsd > 0).map((cap) => `${BASE_URL}/x402/v2/${cap.slug}`),
    ...[..._solCache.values()].filter((sol) => sol.x402PriceUsd > 0).map((sol) => `${BASE_URL}/x402/v2/solutions/${sol.slug}`),
  ];
  return { version: 1, resources };
}

// OpenAPI 3.1 path items for every paid x402-enabled capability and solution,
// with `x-payment-info` annotations per the x402scan/agentcash discovery spec.
// Driven by the same _capCache/_solCache used by /.well-known/x402, so a new
// paid capability becomes visible in /openapi.json automatically once
// x402_enabled = true in DB. Free-tier ($0) entries are excluded for the same
// reason as the well-known fan-out — they don't return 402.
export async function getX402OpenApiPaths(): Promise<Record<string, unknown>> {
  await ensureCache();
  const paths: Record<string, unknown> = {};

  for (const cap of _capCache.values()) {
    if (cap.x402PriceUsd <= 0) continue;
    const method = (cap.x402Method || "GET").toLowerCase();
    paths[`/x402/v2/${cap.slug}`] = {
      [method]: buildX402Operation({
        summary: `${cap.name} (x402)`,
        description: cap.description,
        method,
        priceUsdAmount: eurCentsToUsdFixed(cap.priceCents),
        inputSchema: cap.inputSchema,
        outputSchema: cap.outputSchema,
      }),
    };
  }

  for (const sol of _solCache.values()) {
    if (sol.x402PriceUsd <= 0) continue;
    paths[`/x402/v2/solutions/${sol.slug}`] = {
      post: buildX402Operation({
        summary: `${sol.name} (x402 solution)`,
        description: sol.description,
        method: "post",
        priceUsdAmount: eurCentsToUsdFixed(sol.priceCents),
        inputSchema: sol.inputSchema,
        outputSchema: sol.outputSchema,
      }),
    };
  }

  return paths;
}

function buildX402Operation(opts: {
  summary: string;
  description: string;
  method: string;
  priceUsdAmount: string;
  inputSchema: Record<string, unknown> | null;
  outputSchema: Record<string, unknown> | null;
}): Record<string, unknown> {
  const op: Record<string, unknown> = {
    tags: ["x402"],
    summary: opts.summary,
    description: opts.description,
    "x-payment-info": {
      protocols: [{ x402: {} }],
      price: { mode: "fixed", currency: "USD", amount: opts.priceUsdAmount },
    },
    security: [], // payment is the auth — no traditional auth scheme applies
    responses: {
      "402": { description: "Payment required (x402 — pay with USDC on Base)" },
      "200": {
        description: "Success",
        ...(opts.outputSchema
          ? { content: { "application/json": { schema: opts.outputSchema } } }
          : {}),
      },
    },
  };

  const schema = opts.inputSchema;
  const props = schema && typeof schema === "object"
    ? (schema as { properties?: Record<string, Record<string, unknown>> }).properties
    : undefined;
  const required = schema && typeof schema === "object"
    ? ((schema as { required?: string[] }).required ?? [])
    : [];

  if (props && Object.keys(props).length > 0) {
    if (opts.method === "get") {
      op.parameters = Object.entries(props).map(([name, prop]) => ({
        name,
        in: "query",
        required: required.includes(name),
        ...(prop.description ? { description: prop.description } : {}),
        schema: prop,
      }));
    } else {
      op.requestBody = {
        required: required.length > 0,
        content: { "application/json": { schema } },
      };
    }
  }

  return op;
}
