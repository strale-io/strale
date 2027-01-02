/** Block 0228 against the real schema (PGlite): blocks 0191 and 0212 list nothing after it. */
import { beforeAll, describe, expect, it } from "vitest";
import { runMigration0191_listUsMedicalDeviceCheck as device } from "../startup-migrations/blocks/0191-list-us-medical-device-check.js";
import { runMigration0212_listUsOpenFdaTools as labelAndRecalls } from "../startup-migrations/blocks/0212-list-us-openfda-tools.js";
import { runMigration0228_retireWeekLongListings as run } from "../startup-migrations/blocks/0228-retire-week-long-listings.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

// The first database of the process is the slow one.
beforeAll(async () => { await (await realSchemaDb()).close(); }, 60_000);

describe("block 0228", () => {
  it("makes both older blocks see their listings as done, and writes nothing else", async () => {
    const db = await realSchemaDb();
    const { tx } = recordingExecutor(db);
    for (const older of [device, labelAndRecalls]) expect((await older(tx)).outcome).not.toContain("already applied once");
    expect((await run(tx)).rows_affected).toBe(3);
    expect((await device(tx)).outcome).toBe("no change (already applied once; a later delisting is not undone)");
    expect((await labelAndRecalls(tx)).outcome.match(/already applied once/g)).toHaveLength(2);
    expect((await run(tx)).rows_affected).toBe(0);
  });

  it("leaves the record of a listing that did happen as it is", async () => {
    const db = await realSchemaDb();
    const { tx } = recordingExecutor(db);
    await device(tx);
    await db.query(`INSERT INTO startup_migration_ledger (block, rows_affected) VALUES ('0191_listUsMedicalDeviceCheck', 1)`);
    expect((await run(tx)).rows_affected).toBe(2);
    expect((await db.query(`SELECT rows_affected FROM startup_migration_ledger WHERE block = '0191_listUsMedicalDeviceCheck'`)).rows).toEqual([{ rows_affected: 1 }]);
  });
});
