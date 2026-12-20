/**
 * The daily retention job against a real Postgres: durable human-override
 * records in health_monitor_events must survive its 30-day sweep.
 *
 * Found by the 2026-12-20 audit. lib/data-retention.ts keeps human_override
 * rows of a DURABLE_OVERRIDE_EVENT_TYPES type for three years, but the
 * separate daily job in jobs/db-retention.ts deleted every row of the table
 * after 30 days, so the three-year rule protected nothing. This suite runs the
 * job's real rule and statement; it does not copy the SQL.
 *
 * Synthetic rows only, tagged with a run-unique capability_slug.
 *
 * Note for other suites: the real rule deletes every non-durable row older
 * than 30 days in the shared test database, not only this suite's rows. A
 * suite that seeds old health_monitor_events rows must not rely on them
 * surviving while this file runs in parallel.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { RULES, runOneRulePaginated } from "./db-retention.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("db-retention keeps durable human-override events", () => {
  let client: ReturnType<typeof postgres>;
  const run = "ret" + randomUUID().slice(0, 8);

  async function seed(name: string, eventType: string, humanOverride: boolean, daysOld: number) {
    await client`
      INSERT INTO health_monitor_events
        (event_type, capability_slug, tier, action_taken, human_override, created_at)
      VALUES (${eventType}, ${`${run}-${name}`}, 1, 'fixture', ${humanOverride},
              NOW() - make_interval(days => ${daysOld}))`;
  }

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 2 });
    await seed("durable-promotion-old", "capability_promotion", true, 400);
    await seed("durable-reconciliation", "manual_reconciliation", true, 40);
    await seed("automated-promotion-old", "capability_promotion", false, 400);
    await seed("override-other-type", "auto_fix", true, 40);
    await seed("recent-ordinary", "auto_fix", false, 5);
  });

  afterAll(async () => {
    await client`DELETE FROM health_monitor_events WHERE capability_slug LIKE ${run + "%"}`;
    await client.end();
  });

  it("deletes ordinary rows past 30 days and keeps the durable ones", async () => {
    const rule = RULES.find((r) => r.table === "health_monitor_events");
    expect(rule).toBeDefined();
    const cutoff = new Date(Date.now() - rule!.days * 86_400_000).toISOString();

    const result = await runOneRulePaginated(rule!, cutoff, drizzle(client));
    expect(result.error).toBeUndefined();

    const left = await client<{ capability_slug: string }[]>`
      SELECT capability_slug FROM health_monitor_events
      WHERE capability_slug LIKE ${run + "%"} ORDER BY capability_slug`;
    expect(left.map((r) => r.capability_slug.slice(run.length + 1))).toEqual([
      "durable-promotion-old",
      "durable-reconciliation",
      "recent-ordinary",
    ]);
  });
});
