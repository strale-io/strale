import { Hono } from "hono";
import { eq, and, sql, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, solutions, solutionSteps } from "../db/schema.js";
import { apiError } from "../lib/errors.js";
import { shownInput } from "../lib/route-hints.js";
import { closestSlugs, didYouMeanFix } from "../lib/slug-suggest.js";
import { authMiddleware } from "../lib/middleware.js";
import { getAllHealth } from "../lib/circuit-breaker.js";
import { internalAccountEmailExclusionSql } from "../lib/internal-accounts.js";
import { logError } from "../lib/log.js";
import { platformResale } from "../lib/platform-resale.js";
import { withDeadline } from "../lib/with-deadline.js";
import { createKeywordIndex } from "../lib/search/keyword.js";
import type { AppEnv } from "../types.js";

// Capabilities are public — no auth required (lets developers browse before signing up)
export const capabilitiesRoute = new Hono<AppEnv>();

// The list is the same for every caller and costly to build, so it is kept in
// memory. From LIST_FRESH_MS a request still gets the kept copy and starts one
// shared rebuild; from LIST_MAX_AGE_MS requests wait for the rebuild. A rebuild
// is given up after LIST_REBUILD_DEADLINE_MS: statement_timeout does not end a
// query on a connection that stops answering, and everyone would wait on it.
const LIST_FRESH_MS = 60_000;
const LIST_MAX_AGE_MS = 120_000;
const LIST_REBUILD_DEADLINE_MS = 35_000;

// last_customer_call_at reads every completed transaction, by far the slowest
// part of a rebuild, so its result is kept longer than the list itself.
const LAST_CALL_MAX_AGE_MS = 10 * 60_000;

type CapabilityList = Awaited<ReturnType<typeof loadCapabilityList>>;
let keptList: { list: CapabilityList; asOf: number } | null = null;
let listRebuild: Promise<CapabilityList> | null = null;
type LastCalls = Map<string, Date | string>;
let keptLastCalls: { byCapId: LastCalls; asOf: number } | null = null;

export function __resetCapabilityListCacheForTests(): void {
  keptList = null;
  listRebuild = null;
  keptLastCalls = null;
}

function rebuildCapabilityList(): Promise<CapabilityList> {
  if (listRebuild) return listRebuild;
  const asOf = Date.now();
  const rebuild: Promise<CapabilityList> = withDeadline(
    "capability-list-rebuild",
    LIST_REBUILD_DEADLINE_MS,
    loadCapabilityList(),
  )
    .then((list) => {
      keptList = { list, asOf };
      return list;
    })
    .finally(() => {
      listRebuild = null;
    });
  listRebuild = rebuild;
  return rebuild;
}

async function capabilityList(): Promise<CapabilityList> {
  const age = keptList ? Date.now() - keptList.asOf : Infinity;
  if (!keptList || age >= LIST_MAX_AGE_MS) return rebuildCapabilityList();
  if (age >= LIST_FRESH_MS && !listRebuild) {
    // Nobody waits for this one, so its failure is handled here.
    rebuildCapabilityList().catch((err) => logError("capability-list-rebuild-failed", err));
  }
  return keptList.list;
}

// The word index over a kept list, made on the first search of that list and
// dropped with it.
const searchIndexes = new WeakMap<CapabilityList, (q: string) => CapabilityList>();

/** The tools that match `q`, best first: the search behind GET /v1/suggest/typeahead. */
function searchList(list: CapabilityList, q: string): CapabilityList {
  let search = searchIndexes.get(list);
  if (!search) {
    const index = createKeywordIndex(list.map((tool) => ({ ...tool, type: "capability" as const, tool })));
    search = (query) => index.search(query).map((hit) => hit.item.tool);
    searchIndexes.set(list, search);
  }
  return search(q);
}

/** What an agent needs to choose a tool. Its inputs are at GET /v1/capabilities/{slug}. */
const compactTool = ({ slug, name, description, price_cents, is_free_tier }: CapabilityList[number]) =>
  ({ slug, name, description, price_cents, is_free_tier });

// What the public catalogue shows: the list, one tool's page, and the names
// offered for a slug that names nothing all use this one condition.
function listedCapability() {
  return and(
    eq(capabilities.isActive, true),
    eq(capabilities.visible, true),
    // strale.dev surfacing per DEC-20260503-A — internal callers
    // (do.ts, products, routing, lifecycle) bypass this filter.
    eq(capabilities.marketplaceEligible, true),
    inArray(capabilities.lifecycleState, ["active", "degraded"]),
  );
}

// The names a near miss is picked from: the kept list's while it may still be
// served, so that a wrong slug does not cost a second query over every tool.
async function listedSlugs(): Promise<string[]> {
  if (keptList && Date.now() - keptList.asOf < LIST_MAX_AGE_MS) return keptList.list.map((r) => r.slug);
  const rows = await getDb().select({ slug: capabilities.slug }).from(capabilities).where(listedCapability());
  return rows.map((r) => r.slug);
}

// No slug is longer than this, and none holds a control character (Postgres
// refuses a NUL), so neither is worth a query.
const MAX_SLUG_CHARS = 100;
const couldBeSlug = (slug: string) => slug.length <= MAX_SLUG_CHARS && !/[\u0000-\u001f\u007f]/.test(slug);

function unknownSlugBody(slug: string, didYouMean: string[]) {
  const shown = shownInput(slug, MAX_SLUG_CHARS);
  return apiError("not_found", `Capability '${shown}' not found.`, {
    capability_slug: shown,
    did_you_mean: didYouMean,
    fix: didYouMeanFix(didYouMean, "choose a 'capability_slug' from GET /v1/capabilities."),
  });
}

async function loadCapabilityList() {
  const db = getDb();
  const rows = await db
    .select({
      id: capabilities.id,
      slug: capabilities.slug,
      name: capabilities.name,
      description: capabilities.description,
      category: capabilities.category,
      price_cents: capabilities.priceCents,
      input_schema: capabilities.inputSchema,
      output_schema: capabilities.outputSchema,
      transparency_tag: capabilities.transparencyTag,
      geography: capabilities.geography,
      data_source: capabilities.dataSource,
      is_free_tier: capabilities.isFreeTier,
      search_tags: capabilities.searchTags,
      freshness_level: capabilities.freshnessLevel,
      last_tested_at: capabilities.lastTestedAt,
      // Phase A0c.1.v3 (2026-05-13): cost_class for frontend display logic.
      // A0c.1.v2 added it to the detail handler only; the frontend reads
      // from this list endpoint for both /capabilities and /capabilities/:slug
      // surfaces (via useCapability filtering useCapabilities locally), so
      // the badge silently failed everywhere until this field landed here.
      cost_class: capabilities.costClass,
    })
    .from(capabilities)
    .where(listedCapability());

  const lccByCapId = await lastCustomerCalls();

  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    description: r.description,
    category: r.category,
    price_cents: r.price_cents,
    input_schema: r.input_schema,
    output_schema: r.output_schema,
    transparency_tag: r.transparency_tag,
    geography: r.geography ?? "global",
    data_source: r.data_source,
    is_free_tier: r.is_free_tier,
    platform_resale: platformResale(r.slug),
    search_tags: r.search_tags ?? [],
    freshness_level: r.freshness_level ?? "fresh",
    last_tested_at: r.last_tested_at?.toISOString() ?? null,
    cost_class: r.cost_class,
    last_customer_call_at: lccByCapId.get(r.id) ?? null,
  }));
}

// Phase A0c.1.v3: batch-fetch last_customer_call_at per capability via a
// single GROUP BY query. Same filter convention as the detail handler
// (lib/daily-digest/fetch-platform.ts:20-24): exclude transactions of
// Strale's own accounts (lib/internal-accounts.ts), the test runner's
// included. Customer paths set user_id = real_user or NULL (free-tier).
//
// This reads every completed transaction: the index on
// (capability_id, created_at) does not cover the status and user_id filters.
// The result is therefore reused for LAST_CALL_MAX_AGE_MS. A failed refresh
// falls back to the previous result and the next rebuild tries again.
async function lastCustomerCalls(): Promise<LastCalls> {
  const asOf = Date.now();
  if (keptLastCalls && asOf - keptLastCalls.asOf < LAST_CALL_MAX_AGE_MS) {
    return keptLastCalls.byCapId;
  }
  let byCapId: LastCalls;
  try {
    byCapId = await queryLastCustomerCalls();
  } catch (err) {
    if (!keptLastCalls) throw err;
    logError("capability-last-call-refresh-failed", err);
    return keptLastCalls.byCapId;
  }
  // A rebuild given up at its deadline keeps running and can answer after a
  // newer one, so an older result never replaces a newer one.
  if (!keptLastCalls || asOf >= keptLastCalls.asOf) keptLastCalls = { byCapId, asOf };
  return byCapId;
}

async function queryLastCustomerCalls(): Promise<LastCalls> {
  const db = getDb();
  const lccRows = await db.execute(sql`
    SELECT t.capability_id, MAX(t.created_at) AS last_customer_call_at
      FROM transactions t
     WHERE t.status = 'completed'
       AND (t.user_id IS NULL OR t.user_id NOT IN (
         SELECT id FROM users WHERE ${internalAccountEmailExclusionSql()}
       ))
     GROUP BY t.capability_id
  `);
  const lccResultRows = Array.isArray(lccRows)
    ? lccRows
    : (lccRows as { rows?: unknown[] })?.rows ?? [];
  const byCapId: LastCalls = new Map();
  for (const row of lccResultRows as Array<{ capability_id?: string; last_customer_call_at?: Date | string | null }>) {
    if (row.capability_id && row.last_customer_call_at != null) {
      byCapId.set(row.capability_id, row.last_customer_call_at);
    }
  }
  return byCapId;
}

// GET /v1/capabilities — List available capabilities
capabilitiesRoute.get("/", async (c) => {
  const list = await capabilityList();
  // An empty value is the same as none, and any other parameter is ignored:
  // callers add tracking ones such as `src`.
  const category = c.req.query("category")?.trim().toLowerCase();
  const q = c.req.query("q")?.trim();
  const limit = c.req.query("limit")?.trim();
  const fields = c.req.query("fields")?.trim();
  if (!category && !q && !limit && !fields) return c.json({ capabilities: list });

  if (limit && !/^[1-9]\d{0,8}$/.test(limit)) {
    return c.json(apiError("invalid_request", "'limit' must be a whole number above 0.", {
      fix: "Send 'limit' as the most tools you want back, for example limit=20, or leave it out.",
    }), 400);
  }
  if (fields && fields !== "compact") {
    return c.json(apiError("invalid_request", "'fields' can only be 'compact'.", {
      fix: "Send fields=compact for the slug, name, description, price and free flag of each tool, or leave it out for everything.",
    }), 400);
  }
  if (category && !list.some((tool) => tool.category === category)) {
    return c.json(apiError("invalid_request", `No tools are in the category '${shownInput(category, MAX_SLUG_CHARS)}'.`, {
      fix: "Use one of the names in 'categories', or search by word with 'q'.",
      categories: [...new Set(list.map((tool) => tool.category))].sort(),
    }), 400);
  }

  const found = q ? searchList(list, q) : list;
  const matching = category ? found.filter((tool) => tool.category === category) : found;
  const shown = limit ? matching.slice(0, Number(limit)) : matching;
  return c.json({
    capabilities: fields ? shown.map(compactTool) : shown,
    // How many match, so that a list cut by `limit` does not look complete.
    total: matching.length,
  });
});

// GET /v1/capabilities/health — Circuit breaker health status (auth required)
capabilitiesRoute.get("/health", authMiddleware, async (c) => {
  const healthData = await getAllHealth();

  const openCount = healthData.filter((h) => h.state === "open").length;
  const halfOpenCount = healthData.filter((h) => h.state === "half_open").length;

  return c.json({
    total_tracked: healthData.length,
    open: openCount,
    half_open: halfOpenCount,
    closed: healthData.length - openCount - halfOpenCount,
    capabilities: healthData,
  });
});

// GET /v1/capabilities/:slug — Get capability details
capabilitiesRoute.get("/:slug", async (c) => {
  const slug = c.req.param("slug");
  if (!couldBeSlug(slug)) return c.json(unknownSlugBody(slug, []), 404);
  const db = getDb();

  // Phase A0c.1 (DEC-20260512-A): expose cost_class so the frontend can
  // distinguish paid_prepaid / paid_subscription caps awaiting customer
  // traffic from caps that are genuinely unverified for other reasons.
  const [cap] = await db
    .select({
      id: capabilities.id,
      slug: capabilities.slug,
      name: capabilities.name,
      description: capabilities.description,
      category: capabilities.category,
      price_cents: capabilities.priceCents,
      input_schema: capabilities.inputSchema,
      output_schema: capabilities.outputSchema,
      transparency_tag: capabilities.transparencyTag,
      geography: capabilities.geography,
      data_source: capabilities.dataSource,
      is_free_tier: capabilities.isFreeTier,
      cost_class: capabilities.costClass,
    })
    .from(capabilities)
    // The same condition as the list endpoint above. Without it the detail view
    // outlived the listing: a quarantined capability vanished from
    // GET /v1/capabilities and still answered GET /v1/capabilities/:slug with
    // 200 and its full payload (verified against production on 2026-09-03).
    .where(and(eq(capabilities.slug, slug), listedCapability()))
    .limit(1);

  if (!cap) {
    // Only listed tools are offered, so a withdrawn or hidden one is answered
    // exactly as a slug that never existed.
    return c.json(unknownSlugBody(slug, closestSlugs(slug, await listedSlugs())), 404);
  }

  // Phase A0c.1: last_customer_call_at via the daily-digest filter
  // convention (lib/daily-digest/fetch-platform.ts:20-24, 56, 63, 70,
  // 78, 92). Excludes transactions of Strale's own accounts
  // (lib/internal-accounts.ts), the test runner's included. Customer paths
  // set a real user_id or NULL (free-tier).
  //
  // Run as a separate query rather than a correlated subquery in the
  // outer SELECT — Drizzle's `${capabilities.id}` interpolation inside
  // a `sql` template tag within a .select({}) builder doesn't reliably
  // produce the table-qualified reference needed to correlate to the
  // outer FROM in postgres-js. A plain SELECT keyed on the resolved
  // cap.id is both readable and provably correct.
  const lastCustomerCallRows = await db.execute(sql`
    SELECT MAX(t.created_at) AS last_customer_call_at
      FROM transactions t
     WHERE t.capability_id = ${cap.id}
       AND t.status = 'completed'
       AND (t.user_id IS NULL OR t.user_id NOT IN (
         SELECT id FROM users WHERE ${internalAccountEmailExclusionSql()}
       ))
  `);
  const lccRows = Array.isArray(lastCustomerCallRows)
    ? lastCustomerCallRows
    : (lastCustomerCallRows as { rows?: unknown[] })?.rows ?? [];
  const lastCustomerCallAt =
    (lccRows[0] as { last_customer_call_at?: Date | string | null } | undefined)
      ?.last_customer_call_at ?? null;

  // Reverse lookup: which solutions include this capability?
  const parentSolutions = await db
    .selectDistinct({
      slug: solutions.slug,
      name: solutions.name,
      description: solutions.description,
      priceCents: solutions.priceCents,
      category: solutions.category,
      geography: solutions.geography,
    })
    .from(solutions)
    .innerJoin(solutionSteps, eq(solutionSteps.solutionId, solutions.id))
    .where(
      and(
        eq(solutionSteps.capabilitySlug, slug),
        eq(solutions.isActive, true),
      ),
    );

  // Batch step counts for all parent solutions in one query
  const solSlugs = parentSolutions.map((s) => s.slug);
  const stepCounts = solSlugs.length > 0
    ? await db
        .select({
          slug: solutions.slug,
          count: sql<number>`count(*)`,
        })
        .from(solutionSteps)
        .innerJoin(solutions, eq(solutionSteps.solutionId, solutions.id))
        // Same rule as GET /v1/solutions: a withdrawn step is not part of the
        // count a customer is shown. Without this, part_of_solutions[]
        // .step_count disagreed with the count the solution itself reports.
        .innerJoin(
          capabilities,
          and(
            eq(solutionSteps.capabilitySlug, capabilities.slug),
            eq(capabilities.visible, true),
          ),
        )
        .where(inArray(solutions.slug, solSlugs))
        .groupBy(solutions.slug)
    : [];
  const stepCountMap = new Map(stepCounts.map((r) => [r.slug, Number(r.count)]));

  const partOfSolutions = parentSolutions.map((sol) => ({
    slug: sol.slug,
    name: sol.name,
    description: sol.description,
    price_cents: sol.priceCents,
    category: sol.category,
    geography: sol.geography,
    step_count: stepCountMap.get(sol.slug) ?? 0,
  }));

  // Strip internal cap.id from the response — it was selected only to
  // drive the last_customer_call_at lookup above; the public catalog
  // shape exposes the slug, not the internal UUID.
  const { id: _internalId, ...capPublic } = cap;
  return c.json({
    ...capPublic,
    platform_resale: platformResale(cap.slug),
    last_customer_call_at: lastCustomerCallAt,
    partOfSolutions,
  });
});
