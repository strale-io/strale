/**
 * The saved copy of the CPSC register in a real Postgres: two processes that
 * save at once, and a process that starts while the source is down. Each
 * "process" is its own set of modules with its own database pool.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { useTestDatabase } from "../test-support/integration-db.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

const HOUR = 3_600_000;
const DAYS = ["1990-01-01", "2005-01-01", "2012-01-01", "2020-01-01"];
const register = (n: number) => Array.from({ length: n }, (_, i) => ({
  RecallID: i + 1, RecallNumber: String(i), RecallDate: `${DAYS[i % 4]}T00:00:00`, LastPublishDate: new Date(Date.now() - 24 * HOUR).toISOString(),
  Title: `Acme Recalls Item ${i}`, Manufacturers: [{ Name: "Acme Inc., of Ohio" }], Retailers: [{ Name: "Stores nationwide from May 2020 through June 2020 for about $10." }],
}));
const serve = (reply: (from: string, to: string) => Response) => {
  const asked = vi.fn(async (url: unknown) => {
    const { RecallDateStart = "", RecallDateEnd = "9999" } = Object.fromEntries(new URL(String(url)).searchParams);
    return reply(RecallDateStart, RecallDateEnd);
  });
  vi.stubGlobal("fetch", asked);
  return asked;
};

describeMaybe("the saved copy of the CPSC register", () => {
  const client = DATABASE_URL_TEST ? postgres(DATABASE_URL_TEST, { max: 2 }) : null!;
  const pools: Array<() => Promise<void>> = [];
  const startProcess = async () => {
    vi.resetModules();
    const { closeDbPool } = await import("../db/index.js");
    pools.push(closeDbPool);
    const copies = await import("../lib/source-copies.js");
    const { getRegister } = await import("./lib/cpsc-register.js");
    return { ...copies, getRegister };
  };
  const row = async () => (await client`SELECT *, octet_length(data) AS bytes FROM source_copies WHERE source = 'cpsc-register'`)[0];

  beforeEach(async () => { await client`DELETE FROM source_copies`; });
  afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(pools.splice(0).map((close) => close())); });
  afterAll(async () => { await client`DELETE FROM source_copies`; await client.end(); });

  it("answers in a new process while the source is down", async () => {
    const rows = register(10_200);
    serve((from, to) => Response.json(rows.filter((r) => r.RecallDate.slice(0, 10) >= from && r.RecallDate.slice(0, 10) <= to)));
    const read = await (await startProcess()).getRegister();
    await vi.waitFor(async () => expect(await row()).toBeDefined(), { timeout: 20_000, interval: 50 });
    expect(await row()).toMatchObject({ records: 10_200, read_at: new Date(read.readAt), fewer_records: null, fewer_since: null });

    const asked = serve(() => new Response("", { status: 503 }));
    const taken = await (await startProcess()).getRegister();
    expect(taken).not.toBe(read);
    expect(taken).toEqual(read);
    expect(asked).not.toHaveBeenCalled();
  }, 60_000);

  it("keeps the newer of two readings saved at once, whichever process is first", async () => {
    const [a, b] = [await startProcess(), await startProcess()];
    const copy = (readAt: number) => ({ format: 1, readAt, records: 10_200, data: Buffer.alloc(3_000_000, readAt % 251) });
    for (let i = 1; i <= 10; i++) {
      const older = copy(i * 10_000), newer = copy(i * 10_000 + 5_000);
      await Promise.all(i % 2 ? [a.saveSourceCopy("cpsc-register", older, 50), b.saveSourceCopy("cpsc-register", newer, 50)] : [a.saveSourceCopy("cpsc-register", newer, 50), b.saveSourceCopy("cpsc-register", older, 50)]);
      const kept = await a.readSourceCopy("cpsc-register");
      expect(kept!.readAt).toBe(newer.readAt);
      // The bytes of one reading, never a mixture.
      expect(kept!.data.equals(newer.data)).toBe(true);
    }
    expect(await a.saveSourceCopy("cpsc-register", copy(50_000), 50)).toBe(false);
    expect((await client`SELECT count(*)::int AS n FROM source_copies`)[0].n).toBe(1);
  }, 60_000);

  it("keeps the fuller of two readings, unless told that the shorter one is right", async () => {
    const { saveSourceCopy, readSourceCopy } = await startProcess();
    const copy = (readAt: number, records: number) => ({ format: 1, readAt, records, data: Buffer.from("x") });
    expect(await saveSourceCopy("cpsc-register", copy(1_000, 10_300), 50)).toBe(true);
    expect(await saveSourceCopy("cpsc-register", copy(2_000, 10_249), 50)).toBe(false);
    expect((await readSourceCopy("cpsc-register"))!.records).toBe(10_300);
    expect(await saveSourceCopy("cpsc-register", copy(2_000, 10_250), 50)).toBe(true);
    expect(await saveSourceCopy("cpsc-register", copy(3_000, 10_150), null)).toBe(true);
    expect((await readSourceCopy("cpsc-register"))!.records).toBe(10_150);
  }, 60_000);

  it("keeps since when the source has been sending fewer, until a newer whole reading is saved", async () => {
    const { saveSourceCopy, readSourceCopy, noteFewer } = await startProcess();
    const copy = (readAt: number) => ({ format: 1, readAt, records: 10_300, data: Buffer.from("x") });
    await noteFewer("cpsc-register", { records: 1, since: 1_000 });
    expect(await readSourceCopy("cpsc-register")).toBeNull();
    await saveSourceCopy("cpsc-register", copy(1_000), 50);
    await noteFewer("cpsc-register", { records: 10_200, since: 2_000 });
    expect(await saveSourceCopy("cpsc-register", copy(500), 50)).toBe(false);
    expect((await readSourceCopy("cpsc-register"))!.fewer).toEqual({ records: 10_200, since: 2_000 });
    await saveSourceCopy("cpsc-register", copy(3_000), 50);
    expect((await readSourceCopy("cpsc-register"))!.fewer).toBeNull();
  }, 60_000);
});
