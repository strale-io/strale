/**
 * The start check's SQL on a real Postgres with 5,000 tools, in a schema of its
 * own, so the shared test catalogue is neither read nor changed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";

import { useTestDatabase } from "../test-support/integration-db.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const TOOLS = 5_000;
const SCHEMA = "startup_tool_check_it";
const commit = (c: string) => c.repeat(40);

// Loaded after useTestDatabase() has pointed DATABASE_URL at the test database.
type Database = import("../db/index.js").Database;
const { registerCapability } = await import("../capabilities/index.js");
const { runMigration0219_startupToolCounts } = await import("../startup-migrations/blocks/0219-startup-tool-counts.js");
const { StartupFatalError } = await import("./startup-fatal.js");
const { reportAndRecordToolCheck, runStartupToolCheck } = await import("./startup-tool-check.js");

describeMaybe("start check with 5,000 tools", () => {
  let client: ReturnType<typeof postgres>;
  let db: Database;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 1, connection: { search_path: SCHEMA }, onnotice: () => {} });
    db = drizzle(client) as unknown as Database;
    await client.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await client`CREATE TABLE capabilities (slug varchar(255) PRIMARY KEY, is_active boolean NOT NULL,
      visible boolean NOT NULL, lifecycle_state varchar(20) NOT NULL)`;
    await runMigration0219_startupToolCounts(db as never);
    const run = async () => ({ output: {}, provenance: { source: "test", fetched_at: "" } });
    for (let i = 0; i < TOOLS; i++) registerCapability(`it-tool-${i}`, run);
  });
  beforeEach(async () => {
    await client`TRUNCATE capabilities, startup_tool_counts`;
    await client`INSERT INTO capabilities SELECT 'it-tool-' || i, true, true, 'active' FROM generate_series(0, ${TOOLS - 1}) i`;
  });
  afterAll(async () => {
    await client?.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client?.end();
  });

  const start = async (c: string) => {
    const check = await runStartupToolCheck({ db, commit: commit(c) });
    await reportAndRecordToolCheck(check, { db });
    return check.result;
  };
  const listWithoutCode = (n: number) =>
    client`INSERT INTO capabilities SELECT 'it-lost-' || i, true, true, 'active' FROM generate_series(1, ${n}) i`;

  it("refuses a new build with a large loss, and lets the live one restart", async () => {
    expect(await start("a")).toMatchObject({ action: "pass" });
    await listWithoutCode(200);
    await expect(start("b")).rejects.toBeInstanceOf(StartupFatalError);
    expect(await client`SELECT commit_sha FROM startup_tool_counts`).toHaveLength(1);
    expect(await start("a")).toMatchObject({ action: "alert", reason: "large-loss-known-build" });
    const [stored] = await client`SELECT missing_on_sale, missing_active FROM startup_tool_counts`;
    expect(stored).toEqual({ missing_on_sale: 200, missing_active: 200 });
  });

  it("knows an older build that was not the last good start", async () => {
    await start("a");
    await start("b");
    await listWithoutCode(200);
    expect(await start("a")).toMatchObject({ reason: "large-loss-known-build" });
    await expect(runStartupToolCheck({ db, commit: commit("c") })).resolves.toMatchObject({
      result: { reason: "large-loss-not-worse-than-before" },
    });
  });

  // The way out that the refusal email gives for a release that added tools.
  it("accepts a revert once the version from before the release has been redeployed", async () => {
    await start("a");
    await listWithoutCode(200); // The release's tools, still on sale and not in "a" or its revert.
    await client`INSERT INTO startup_tool_counts VALUES (${commit("b")}, ${TOOLS + 200}, ${TOOLS + 200}, 0, 0, now() + interval '1 second')`;
    await expect(start("c")).rejects.toBeInstanceOf(StartupFatalError);
    await client`UPDATE startup_tool_counts SET last_good_at = now() - interval '1 second' WHERE commit_sha = ${commit("b")}`;
    expect(await start("a")).toMatchObject({ reason: "large-loss-known-build" });
    expect(await start("c")).toMatchObject({ action: "alert", reason: "large-loss-not-worse-than-before" });
  });

  it("reports a bulk switch-off once, and starts", async () => {
    await start("a");
    await client`UPDATE capabilities SET is_active = false WHERE slug IN (SELECT slug FROM capabilities LIMIT 1500)`;
    expect(await start("b")).toMatchObject({ action: "alert", reason: "many-switched-off", switchedOff: 1500 });
    expect(await start("c")).toMatchObject({ action: "pass", switchedOff: 0 });
  });

  it("takes well under a second", async () => {
    await start("a");
    const began = performance.now();
    for (let i = 0; i < 10; i++) await runStartupToolCheck({ db, commit: commit("a") });
    const each = (performance.now() - began) / 10;
    // Measured 3 ms on 2027-01-01; each run also logs its own check_ms.
    expect(each).toBeLessThan(1_000);
  });
});
