/**
 * A connection that drops inside a transaction must fail that transaction and
 * nothing else. postgres 3.x threw "Cannot read properties of null (reading
 * 'write')" from a timer when another query followed, which no caller can
 * catch, so the whole API process stopped.
 */
import net from "node:net";
import { sql as raw } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { useTestDatabase } from "../test-support/integration-db.js";
import { closeDbPool, getDb } from "./index.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("a database connection that drops inside a transaction", () => {
  const open = new Set<net.Socket>();
  let proxy: net.Server;
  const cut = (how: "close" | "reset") => {
    for (const socket of open) how === "reset" ? socket.resetAndDestroy() : socket.destroy();
  };

  beforeAll(async () => {
    const { hostname, port } = new URL(DATABASE_URL_TEST!);
    proxy = net.createServer((near) => {
      const far = net.connect(Number(port || 5432), hostname);
      open.add(near);
      near.on("error", () => far.destroy()).on("close", () => { open.delete(near); far.destroy(); });
      far.on("error", () => near.destroy()).on("close", () => near.destroy());
      near.pipe(far).pipe(near);
    });
    await new Promise<void>((ready) => proxy.listen(0, "127.0.0.1", ready));
  });
  afterAll(() => new Promise((done) => { cut("close"); proxy.close(done); }));

  const proxied = () => {
    const url = new URL(DATABASE_URL_TEST!);
    url.hostname = "127.0.0.1";
    url.port = String((proxy.address() as net.AddressInfo).port);
    return url.toString();
  };

  it.each(["close", "reset"] as const)("fails only that transaction, and the next query works (%s)", async (how) => {
    // A throw that no caller can catch also leaves the query unanswered, so it ends the test at once.
    let note!: (err: unknown) => void;
    const uncaught = new Promise<never>((_, fail) => { note = (err) => fail(new Error("the process would have stopped", { cause: err })); });
    uncaught.catch(() => {});
    process.on("uncaughtException", note);
    const sql = postgres(proxied(), { max: 2, onnotice: () => {} });
    try {
      for (let i = 0; i < 20; i++) {
        const ended = await Promise.race([uncaught, sql.begin(async (tx) => {
          await tx`select 1`;
          cut(how);
          // The next query meets the loss before, at and after the moment the driver hears of it.
          if (i % 4 === 1) await null;
          if (i % 4 === 2) await new Promise((next) => setImmediate(next));
          if (i % 4 === 3) await new Promise((next) => setTimeout(next, 5));
          await tx`select ${i}::int as n`;
        }).then(() => "committed", (err: { code?: string }) => err.code)]);
        expect(ended).toBe("CONNECTION_CLOSED");
        expect((await sql`select 1 as ok`)[0].ok).toBe(1);
      }
    } finally {
      process.off("uncaughtException", note);
      await sql.end({ timeout: 1 });
    }
  }, 30_000);

  it("answers again within two seconds once a database that was away is back", async () => {
    await closeDbPool();
    vi.stubEnv("DATABASE_URL", proxied());
    // The driver's own wait has chance in it. Take its longest, so this can't pass by luck.
    const chance = vi.spyOn(Math, "random").mockReturnValue(0.999);
    const ask = () => getDb().execute(raw`select 1`).then(() => true, () => false);
    const pause = () => new Promise((next) => setTimeout(next, 50));
    try {
      expect(await ask()).toBe(true);
      // Stop listening: a stopped database refuses connections.
      const { port } = proxy.address() as net.AddressInfo;
      proxy.close();
      cut("reset");
      for (const end = Date.now() + 4_500; Date.now() < end; await pause()) expect(await ask()).toBe(false);
      await new Promise<void>((ready) => proxy.listen(port, "127.0.0.1", ready));
      const back = Date.now();
      while (!(await ask()) && Date.now() - back < 15_000) await pause();
      expect(Date.now() - back).toBeLessThan(2_000);
    } finally {
      chance.mockRestore();
      vi.unstubAllEnvs();
      await closeDbPool();
    }
  }, 30_000);
});
