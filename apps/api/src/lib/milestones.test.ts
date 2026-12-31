import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// WEBHOOK_URL is read when webhook.ts loads, so each case imports afresh.
async function load(url: string) {
  vi.resetModules();
  vi.stubEnv("WEBHOOK_URL", url);
  return (await import("./milestones.js")).recordMilestone;
}

describe("recordMilestone", () => {
  let count = 0;
  const execute = vi.fn(async () => [{ count: String(count) }]);
  const db = { execute } as any;
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const sent = () => fetchMock.mock.calls.map((c: any) => JSON.parse(c[1].body));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-10T12:00:00Z"));
    vi.stubGlobal("fetch", fetchMock);
    execute.mockClear();
    fetchMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("neither queries nor sends when no webhook is configured", async () => {
    const recordMilestone = await load("");
    count = 1000;
    recordMilestone(db);
    await flush();
    expect(execute).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts on every call and sends each threshold once per day", async () => {
    const recordMilestone = await load("https://hooks.example.test/x");
    const call = async (n: number) => {
      count = n;
      recordMilestone(db);
      await flush();
    };

    await call(9);
    expect(fetchMock).not.toHaveBeenCalled();
    await call(10);
    await call(11);
    expect(sent()).toEqual([
      { event: "milestone.transactions", milestone: 10, date: "2026-01-10", total_transactions_today: 10 },
    ]);
    await call(50);
    expect(sent().map((p) => p.milestone)).toEqual([10, 50]);

    vi.setSystemTime(new Date("2026-01-11T00:00:01Z"));
    await call(10);
    expect(sent().map((p) => [p.date, p.milestone])).toEqual([
      ["2026-01-10", 10],
      ["2026-01-10", 50],
      ["2026-01-11", 10],
    ]);
    expect(execute).toHaveBeenCalledTimes(5);
  });
});
