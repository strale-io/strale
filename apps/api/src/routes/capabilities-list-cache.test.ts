/**
 * GET /v1/capabilities keeps the built list in memory. These tests pin the five
 * things that can go wrong with that: a rebuild per request, more than one
 * rebuild at a time, a copy served past its maximum age, a failed rebuild
 * being kept or left unhandled, and a rebuild that never settles.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Name of the one capability the next list query returns. */
let currentName = "first";
/** One entry per list build (the history query runs once per build). */
let builds = 0;
/** When set, the history query waits for this before answering. */
let gate: Promise<void> | null = null;

const db = {
  select: () => ({
    from: () => ({
      where: () => Promise.resolve([{ id: "c1", slug: "a-tool", name: currentName }]),
    }),
  }),
  execute: async () => {
    builds++;
    if (gate) await gate;
    return [];
  },
};

vi.mock("../db/index.js", () => ({ getDb: () => db }));

const { capabilitiesRoute, __resetCapabilityListCacheForTests } = await import("./capabilities.js");

async function get(): Promise<{ status: number; name?: string }> {
  const res = await capabilitiesRoute.request("/");
  if (res.status !== 200) return { status: res.status };
  const body = (await res.json()) as { capabilities: Array<{ name: string }> };
  return { status: 200, name: body.capabilities[0]?.name };
}

/** Hold the history query open until `open` or `fail` is called. */
function hold() {
  let open!: () => void;
  let fail!: (err: Error) => void;
  gate = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { open, fail };
}

/** Let an already-answered background rebuild finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("GET /v1/capabilities list cache", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(0);
    __resetCapabilityListCacheForTests();
    currentName = "first";
    builds = 0;
    gate = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("builds once for requests that arrive together, then keeps it for a minute", async () => {
    const held = hold();
    const together = Array.from({ length: 20 }, get);
    held.open();
    expect(await Promise.all(together)).toEqual(Array(20).fill({ status: 200, name: "first" }));

    currentName = "second";
    vi.setSystemTime(59_999);
    expect((await get()).name).toBe("first");
    expect(builds).toBe(1);
  });

  it("answers from the old copy while one rebuild runs, then serves the new one", async () => {
    await get();
    currentName = "second";
    vi.setSystemTime(60_000);
    const held = hold();

    expect((await get()).name).toBe("first");
    expect((await get()).name).toBe("first");
    expect(builds).toBe(2);

    held.open();
    await settle();
    expect((await get()).name).toBe("second");
    expect(builds).toBe(2);
  });

  it("makes callers wait for a fresh list once the copy is two minutes old", async () => {
    await get();
    currentName = "second";
    vi.setSystemTime(120_000);
    const held = hold();

    const waiting = [get(), get()];
    held.open();
    expect(await Promise.all(waiting)).toEqual(Array(2).fill({ status: 200, name: "second" }));
    expect(builds).toBe(2);
  });

  it("keeps the old copy through a failed rebuild, but not past two minutes", async () => {
    await get();
    currentName = "second";
    vi.setSystemTime(60_000);

    let held = hold();
    expect((await get()).name).toBe("first");
    held.fail(new Error("database down"));
    await settle();

    held = hold();
    vi.setSystemTime(119_999);
    expect((await get()).name).toBe("first");
    held.fail(new Error("database down"));
    await settle();

    held = hold();
    vi.setSystemTime(120_000);
    const refused = get();
    held.fail(new Error("database down"));
    expect((await refused).status).toBe(500);

    gate = null;
    expect(await get()).toEqual({ status: 200, name: "second" });
  });

  it("gives up on a rebuild that never settles, and ignores its late answer", async () => {
    await get();
    currentName = "second";
    vi.setSystemTime(60_000);
    const stuck = hold();
    expect((await get()).name).toBe("first");

    vi.setSystemTime(120_000);
    const waiting = get();
    await vi.advanceTimersByTimeAsync(35_000);
    expect((await waiting).status).toBe(500);

    currentName = "third";
    gate = null;
    expect(await get()).toEqual({ status: 200, name: "third" });
    expect(builds).toBe(3);

    stuck.open();
    await settle();
    expect((await get()).name).toBe("third");
  });
});
