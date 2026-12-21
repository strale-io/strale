/**
 * Block 0162 on a real Postgres: seeds KYB Complete bundles laid out as
 * production had them on 2026-12-21 (an officer country, a contact-only
 * country, and an officer country whose layout has since changed), runs the
 * block, reads the rows back, and replays interrupted runs. Audit item 3.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, inArray, sql } from "drizzle-orm";
import postgres from "postgres";

import { useTestDatabase } from "../test-support/integration-db.js";
import { capabilities, solutions, solutionSteps } from "../db/schema.js";
import {
  CONTACT_PEP_CLAUSE,
  LISTING_LEDGER_KEY,
  OFFICER_PEP_CLAUSE,
  OLD_PEP_CLAUSE,
  runMigration0162_kybOfficerPepScreen,
} from "../startup-migrations/blocks/0162-kyb-officer-pep-screen.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

/** The kyb-complete-no layout on 2026-12-21, 14 steps. */
const NO_LAYOUT: Array<[string, number | null, Record<string, string>]> = [
  ["norwegian-company-data", null, { org_number: "$input.org_number" }],
  ["vat-validate", 1, { vat_number: "$steps[0].vat_number" }],
  ["lei-lookup", 1, { company_name: "$steps[0].company_name" }],
  ["gleif-l2-ubo-lookup", 1, { company_name: "$steps[0].company_name" }],
  ["sanctions-check", 2, { name: "$steps[0].company_name" }],
  ["pep-check", 2, { name: "$input.contact_name" }],
  ["adverse-media-check", 2, { entity_name: "$steps[0].company_name" }],
  ["domain-reputation", 3, { domain: "$input.domain" }],
  ["whois-lookup", 3, { domain: "$input.domain" }],
  ["ssl-check", 3, { domain: "$input.domain" }],
  ["dns-lookup", 3, { domain: "$input.domain" }],
  ["email-validate", 3, { email: "$input.contact_email" }],
  ["no-bankruptcy-check", 4, { org_number: "$input.org_number" }],
  ["risk-narrative-generate", null, { context: "kyb", check_results: "$all_results" }],
];
/** kyb-complete-us: no officer list, 12 steps. */
const US_LAYOUT = NO_LAYOUT.filter(([cap]) => !["vat-validate", "no-bankruptcy-check"].includes(cap))
  .map(([cap, g, m]) => [cap === "norwegian-company-data" ? "us-company-data" : cap, g, m] as [string, number | null, Record<string, string>]);

const OFFICER_CAP = "officer-pep-screen";
const CAPS = [...new Set([...NO_LAYOUT, ...US_LAYOUT].map(([c]) => c)), "german-company-data", OFFICER_CAP];
const SLUGS = ["kyb-complete-no", "kyb-complete-us", "kyb-complete-de"] as const;

const longOf = (n: number, adj: string) =>
  `Performs ${n} automated checks for ${adj} companies: official registry lookup, LEI check, ${OLD_PEP_CLAUSE} media search, domain reputation, WHOIS, SSL, DNS, and email validation.`;
const descOf = (adj: string) =>
  `Comprehensive verification of a ${adj} company. Full compliance check including registry verification, ${OLD_PEP_CLAUSE} media search, digital presence analysis, and a plain-language risk narrative.`;

describeMaybe("block 0162 adds officer PEP screening to KYB Complete", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  const createdCaps: string[] = [];
  const ids: Record<string, string> = {};

  async function seed(slug: string, layout: typeof NO_LAYOUT, adj: string, componentSum: number) {
    const id = randomUUID();
    ids[slug] = id;
    await db.insert(solutions).values({
      id, slug, name: slug, description: descOf(adj), longDescription: longOf(layout.length - 1, adj),
      category: "compliance-verification", priceCents: 250, componentSumCents: componentSum,
      valueTier: "compliance", maintenanceLevel: "low", geography: "global",
      inputSchema: { type: "object" }, exampleOutput: {}, isActive: true,
    });
    let order = 1;
    for (const [cap, group, inputMap] of layout) {
      await db.insert(solutionSteps).values({
        solutionId: id, capabilitySlug: cap, stepOrder: order++,
        canParallel: group != null, parallelGroup: group, inputMap,
      });
    }
  }

  const stepsOf = async (slug: string) =>
    db.select({ cap: solutionSteps.capabilitySlug, order: solutionSteps.stepOrder, group: solutionSteps.parallelGroup, inputMap: solutionSteps.inputMap })
      .from(solutionSteps).where(eq(solutionSteps.solutionId, ids[slug])).orderBy(solutionSteps.stepOrder);
  const rowOf = async (slug: string) => (await db.select().from(solutions).where(eq(solutions.id, ids[slug])))[0];

  async function ensureCap(slug: string, dark = false) {
    const existing = await db.select({ slug: capabilities.slug }).from(capabilities).where(eq(capabilities.slug, slug));
    if (existing.length) return;
    await db.insert(capabilities).values({
      slug, name: slug, description: "Seeded by the block 0162 test.", category: "compliance",
      inputSchema: { type: "object" }, outputSchema: { type: "object" }, priceCents: 5,
      isActive: true, transparencyTag: "algorithmic", avgLatencyMs: 50,
      // As onboarding leaves a new capability: dark, waiting for a green week.
      lifecycleState: dark ? "validating" : "active", visible: !dark,
    });
    createdCaps.push(slug);
  }

  async function reseed() {
    await db.delete(solutions).where(inArray(solutions.slug, [...SLUGS]));
    await seed("kyb-complete-no", NO_LAYOUT, "Norwegian", 170);
    await seed("kyb-complete-us", US_LAYOUT, "US", 150);
    // DE with a changed layout: whois-lookup now holds order 8.
    const deLayout = NO_LAYOUT.filter(([c]) => c !== "domain-reputation" && c !== "no-bankruptcy-check")
      .map(([c, g, m]) => [c === "norwegian-company-data" ? "german-company-data" : c, g, m] as [string, number | null, Record<string, string>]);
    await seed("kyb-complete-de", deLayout, "German", 170);
  }

  const clearListing = async () => {
    await db.execute(sql`DELETE FROM health_monitor_events WHERE capability_slug = ${OFFICER_CAP}`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS startup_migration_ledger (block text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), rows_affected integer NOT NULL DEFAULT 0)`);
    await db.execute(sql`DELETE FROM startup_migration_ledger WHERE block = ${LISTING_LEDGER_KEY}`);
  };
  const capRow = async () =>
    (await db.select({ visible: capabilities.visible, lifecycleState: capabilities.lifecycleState, x402: capabilities.x402Enabled })
      .from(capabilities).where(eq(capabilities.slug, OFFICER_CAP)))[0];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 2 });
    db = drizzle(client);
    await clearListing();
    for (const slug of CAPS.filter((c) => c !== OFFICER_CAP)) await ensureCap(slug);
    // Before onboarding: the capability row is absent.
    await db.delete(capabilities).where(eq(capabilities.slug, OFFICER_CAP));
    await reseed();
  });

  afterAll(async () => {
    await clearListing();
    await db.delete(solutions).where(inArray(solutions.slug, [...SLUGS]));
    if (createdCaps.length) await db.delete(capabilities).where(inArray(capabilities.slug, createdCaps));
    await client.end();
  });

  it("before onboarding: leaves officer bundles alone and narrows the contact-only copy", async () => {
    const r = await runMigration0162_kybOfficerPepScreen(db);
    expect(r.outcome).toContain("deferred");
    expect((await stepsOf("kyb-complete-no")).map((s) => s.cap)).not.toContain(OFFICER_CAP);
    expect((await rowOf("kyb-complete-no")).description).toContain(OLD_PEP_CLAUSE);
    const us = await rowOf("kyb-complete-us");
    expect(us.description).toContain(CONTACT_PEP_CLAUSE);
    expect(us.longDescription).toContain(CONTACT_PEP_CLAUSE);
    expect(us.componentSumCents).toBe(150);
  });

  it("after onboarding: lists the dark capability once, with its promotion event, and wires it in the same run", async () => {
    await ensureCap(OFFICER_CAP, true);
    const r = await runMigration0162_kybOfficerPepScreen(db);
    expect(r.outcome).toContain("officer-pep-screen listed");
    expect(r.outcome).not.toContain("deferred");

    expect(await capRow()).toEqual({ visible: true, lifecycleState: "active", x402: false });
    const events = (await db.execute(sql`
      SELECT event_type, action_taken, human_override, details->>'mode' AS mode
        FROM health_monitor_events WHERE capability_slug = ${OFFICER_CAP}`)) as unknown as Array<Record<string, unknown>>;
    expect(events).toEqual([{ event_type: "capability_promotion", action_taken: "promoted", human_override: true, mode: "enforce" }]);
    const ledger = (await db.execute(sql`SELECT rows_affected FROM startup_migration_ledger WHERE block = ${LISTING_LEDGER_KEY}`)) as unknown as Array<{ rows_affected: number }>;
    expect(ledger).toEqual([{ rows_affected: 1 }]);

    const steps = await stepsOf("kyb-complete-no");
    expect(steps.map((s) => s.order)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(steps[7]).toMatchObject({ cap: OFFICER_CAP, order: 8, group: 3, inputMap: { officers: "$steps[0].legal_representatives" } });
    expect(steps.slice(4, 7).map((s) => s.cap)).toEqual(["sanctions-check", "pep-check", "adverse-media-check"]);
    expect(steps.slice(8).map((s) => s.cap)).toEqual(NO_LAYOUT.slice(7).map(([c]) => c));

    const no = await rowOf("kyb-complete-no");
    expect(no.description).toContain(OFFICER_PEP_CLAUSE);
    expect(no.longDescription).toMatch(/^Performs 14 automated checks/);
    expect(no.longDescription).toContain(OFFICER_PEP_CLAUSE);
    expect(no.componentSumCents).toBe(195);
    expect(no.priceCents).toBe(250);
  });

  it("does not insert into a bundle whose layout changed, and narrows its copy instead", async () => {
    const steps = await stepsOf("kyb-complete-de");
    expect(steps.map((s) => s.cap)).not.toContain(OFFICER_CAP);
    expect(steps.map((s) => s.order)).toEqual(Array.from({ length: steps.length }, (_, i) => i + 1));
    const de = await rowOf("kyb-complete-de");
    expect(de.description).toContain(CONTACT_PEP_CLAUSE);
    expect(de.componentSumCents).toBe(170);
  });

  it("changes nothing on a second run, nor after the step is removed on purpose", async () => {
    const before = await stepsOf("kyb-complete-no");
    const r = await runMigration0162_kybOfficerPepScreen(db);
    expect(r.rows_affected).toBe(0);
    expect(await stepsOf("kyb-complete-no")).toEqual(before);
    expect((await rowOf("kyb-complete-no")).componentSumCents).toBe(195);

    await db.execute(sql`DELETE FROM solution_steps WHERE solution_id = ${ids["kyb-complete-no"]}::uuid AND capability_slug = ${OFFICER_CAP}`);
    expect((await runMigration0162_kybOfficerPepScreen(db)).rows_affected).toBe(0);
    expect((await stepsOf("kyb-complete-no")).map((s) => s.cap)).not.toContain(OFFICER_CAP);
  });

  it("never undoes a later quarantine, and leaves officer bundles alone while the capability cannot run", async () => {
    // The quality floor delists by visible = false and leaves lifecycle 'active'.
    await db.update(capabilities).set({ visible: false }).where(eq(capabilities.slug, OFFICER_CAP));
    await reseed();
    const r = await runMigration0162_kybOfficerPepScreen(db);
    expect(r.outcome).toContain("deferred");
    expect((await capRow()).visible).toBe(false);
    // Even back in the onboarding shape, the listing is done once only.
    await db.update(capabilities).set({ lifecycleState: "validating" }).where(eq(capabilities.slug, OFFICER_CAP));
    await runMigration0162_kybOfficerPepScreen(db);
    expect(await capRow()).toMatchObject({ visible: false, lifecycleState: "validating" });
    expect((await stepsOf("kyb-complete-no")).map((s) => s.cap)).not.toContain(OFFICER_CAP);
    expect((await rowOf("kyb-complete-no")).description).toContain(OLD_PEP_CLAUSE);

    // A run interrupted after parking, then the capability withdrawn before
    // the next boot: the parked steps go back where they were.
    const original = (await stepsOf("kyb-complete-no")).map((x) => [x.cap, x.order]);
    await db.execute(sql`UPDATE solution_steps SET step_order = step_order + 100 WHERE solution_id = ${ids["kyb-complete-no"]}::uuid AND step_order >= 8`);
    await runMigration0162_kybOfficerPepScreen(db);
    expect((await stepsOf("kyb-complete-no")).map((x) => [x.cap, x.order])).toEqual(original);

    // Interrupted after the insert, then withdrawn: the move is finished.
    await db.execute(sql`UPDATE solution_steps SET step_order = step_order + 100 WHERE solution_id = ${ids["kyb-complete-no"]}::uuid AND step_order >= 8`);
    await db.execute(sql`INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
      VALUES (${ids["kyb-complete-no"]}::uuid, ${OFFICER_CAP}, 8, true, 3, ${JSON.stringify({ officers: "$steps[0].legal_representatives" })}::jsonb)`);
    await runMigration0162_kybOfficerPepScreen(db);
    const finished = await stepsOf("kyb-complete-no");
    expect(finished.map((x) => x.order)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(finished[7].cap).toBe(OFFICER_CAP);
    await db.update(capabilities).set({ visible: true, lifecycleState: "active" }).where(eq(capabilities.slug, OFFICER_CAP));
  });

  it("finishes a run interrupted after parking, and after the insert", async () => {
    await reseed();
    // Interrupted after 1a: steps 8+ parked at 100 + order.
    await db.execute(sql`UPDATE solution_steps SET step_order = step_order + 100 WHERE solution_id = ${ids["kyb-complete-no"]}::uuid AND step_order >= 8`);
    await runMigration0162_kybOfficerPepScreen(db);
    let steps = await stepsOf("kyb-complete-no");
    expect(steps.map((s) => s.order)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(steps[7].cap).toBe(OFFICER_CAP);
    expect((await rowOf("kyb-complete-no")).componentSumCents).toBe(195);

    await reseed();
    // Interrupted after 1b: parked steps plus the officer step at 8.
    await db.execute(sql`UPDATE solution_steps SET step_order = step_order + 100 WHERE solution_id = ${ids["kyb-complete-no"]}::uuid AND step_order >= 8`);
    await db.execute(sql`INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
      VALUES (${ids["kyb-complete-no"]}::uuid, ${OFFICER_CAP}, 8, true, 3, ${JSON.stringify({ officers: "$steps[0].legal_representatives" })}::jsonb)`);
    await runMigration0162_kybOfficerPepScreen(db);
    steps = await stepsOf("kyb-complete-no");
    expect(steps.map((s) => s.order)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(steps.filter((s) => s.cap === OFFICER_CAP)).toHaveLength(1);
    const no = await rowOf("kyb-complete-no");
    expect(no.longDescription).toMatch(/^Performs 14 automated checks/);
    expect(no.componentSumCents).toBe(195);
  });
});
