/**
 * GET /v1/capabilities keeps the built list in memory. These tests pin the five
 * things that can go wrong with that: a rebuild per request, more than one
 * rebuild at a time, a copy served past its maximum age, a failed rebuild
 * being kept or left unhandled, and a rebuild that never settles. The second
 * block covers the longer-kept last_customer_call_at query inside a rebuild.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Name and price of the one capability the next list query returns. */
let currentName = "first";
let currentPrice = 5;
/** Whether the next list query still finds that capability. */
let listed = true;
/** One entry per list build (the list query runs once per build). */
let builds = 0;
/** When set, the list query waits for this before answering. */
let gate: Promise<void> | null = null;
/** What the last-customer-call query answers, how often it ran, and its gate. */
let currentCall = "call-1";
let callQueries = 0;
let callGate: Promise<void> | null = null;

const db = {
  select: () => ({
    from: () => ({
      where: async () => {
        builds++;
        const rows = listed ? [{ id: "c1", slug: "a-tool", name: currentName, price_cents: currentPrice }] : [];
        if (gate) await gate;
        return rows;
      },
    }),
  }),
  execute: async () => {
    callQueries++;
    const rows = [{ capability_id: "c1", last_customer_call_at: currentCall }];
    if (callGate) await callGate;
    return rows;
  },
};

const logError = vi.fn();
vi.mock("../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/log.js")>()),
  logError,
}));
vi.mock("../db/index.js", () => ({ getDb: () => db }));

const { capabilitiesRoute, __resetCapabilityListCacheForTests } = await import("./capabilities.js");

async function get(): Promise<{ status: number; name?: string }> {
  const res = await capabilitiesRoute.request("/");
  if (res.status !== 200) return { status: res.status };
  const body = (await res.json()) as { capabilities: Array<{ name: string }> };
  return { status: 200, name: body.capabilities[0]?.name };
}

async function listedTool() {
  const res = await capabilitiesRoute.request("/");
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    capabilities: Array<{ name: string; price_cents: number; last_customer_call_at: string | null }>;
  };
  return body.capabilities[0];
}

/** A query held open until `open` or `fail` is called. */
function held() {
  let open!: () => void;
  let fail!: (err: Error) => void;
  const wait = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { wait, open, fail };
}

/** Hold the list query open. */
function hold() {
  const h = held();
  gate = h.wait;
  return h;
}

/** Hold the last-customer-call query open. */
function holdCalls() {
  const h = held();
  callGate = h.wait;
  return h;
}

/** Let an already-answered background rebuild finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

function freshCache() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(0);
    __resetCapabilityListCacheForTests();
    currentName = "first";
    currentPrice = 5;
    listed = true;
    builds = 0;
    gate = null;
    currentCall = "call-1";
    callQueries = 0;
    callGate = null;
    logError.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}

describe("GET /v1/capabilities list cache", () => {
  freshCache();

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

describe("GET /v1/capabilities last_customer_call_at", () => {
  freshCache();

  /** Move to `time` and wait for the rebuild that a request there starts. */
  async function rebuildAt(time: number) {
    vi.setSystemTime(time);
    await get();
    await settle();
    return listedTool();
  }

  it("is queried once across rebuilds, while price and visibility stay a minute old at most", async () => {
    await get();
    currentPrice = 9;
    currentCall = "call-2";
    expect(await rebuildAt(60_000)).toMatchObject({ price_cents: 9, last_customer_call_at: "call-1" });

    listed = false;
    expect(await rebuildAt(120_000)).toBeUndefined();
    expect(builds).toBe(3);
    expect(callQueries).toBe(1);
  });

  it("is queried again ten minutes after the previous query started", async () => {
    const slow = holdCalls();
    const first = get();
    vi.setSystemTime(20_000);
    slow.open();
    await first;
    callGate = null;
    currentCall = "call-2";

    expect((await rebuildAt(599_999)).last_customer_call_at).toBe("call-1");
    expect(callQueries).toBe(1);
    expect((await rebuildAt(660_000)).last_customer_call_at).toBe("call-2");
    expect(callQueries).toBe(2);
  });

  it("keeps the previous answer when a refresh fails, and tries again on the next rebuild", async () => {
    await get();
    currentName = "second";
    currentCall = "call-2";

    const down = holdCalls();
    vi.setSystemTime(600_000);
    const waiting = listedTool();
    down.fail(new Error("database down"));
    expect(await waiting).toMatchObject({ name: "second", last_customer_call_at: "call-1" });
    expect(logError).toHaveBeenCalledWith("capability-last-call-refresh-failed", expect.any(Error));

    callGate = null;
    expect((await rebuildAt(660_000)).last_customer_call_at).toBe("call-2");
    expect(callQueries).toBe(3);
  });

  it("is forgotten by the test reset, and without a previous answer a failure fails the request", async () => {
    await get();
    await rebuildAt(60_000);
    expect(callQueries).toBe(1);

    __resetCapabilityListCacheForTests();
    const down = holdCalls();
    const refused = get();
    down.fail(new Error("database down"));
    expect((await refused).status).toBe(500);
  });

  it("does not let the late answer of an abandoned rebuild replace a newer one", async () => {
    const stuck = holdCalls();
    const abandoned = get();
    await vi.advanceTimersByTimeAsync(35_000);
    expect((await abandoned).status).toBe(500);

    callGate = null;
    currentCall = "call-2";
    expect((await listedTool()).last_customer_call_at).toBe("call-2");

    stuck.open();
    await settle();
    expect((await rebuildAt(120_000)).last_customer_call_at).toBe("call-2");
    expect(callQueries).toBe(2);
  });
});
