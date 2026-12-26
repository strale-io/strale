/**
 * The hosted MCP route's catalogue cache: who waits for a reload, how many
 * reloads run, and what is served while one is running or failing. Each test
 * imports mcp.ts afresh, so the cache starts empty.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Capability, Solution } from "strale-mcp/tools";

const mocks = vi.hoisted(() => ({
  fetchCapabilities: vi.fn(),
  fetchSolutions: vi.fn(),
  fetchTrustBatch: vi.fn(async () => new Map()),
  fetchSolutionTrust: vi.fn(async () => new Map()),
  /** The first slug of the catalogue each request was served with. */
  served: [] as (string | undefined)[],
}));

vi.mock("strale-mcp/tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("strale-mcp/tools")>()),
  fetchCapabilities: mocks.fetchCapabilities,
  fetchSolutions: mocks.fetchSolutions,
  fetchTrustBatch: mocks.fetchTrustBatch,
  fetchSolutionTrust: mocks.fetchSolutionTrust,
  registerStraleTools: (_server: unknown, capabilities: Capability[], _solutions: Solution[]) => {
    mocks.served.push(capabilities[0]?.slug);
  },
}));
vi.mock("../lib/attribution.js", () => ({ recordDiscoveryHit: vi.fn() }));

const MINUTE = 60_000;
const catalogue = (slug: string) => [{ slug }] as Capability[];

let route: typeof import("./mcp.js");

async function request(): Promise<string | undefined> {
  const response = await route.mcpRoute.request("/", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  });
  expect(response.status).toBe(200);
  await response.text();
  return mocks.served.at(-1);
}

/** Makes the next load hang until the returned function answers it. */
function holdNextLoad(): (slug: string) => void {
  let answer!: (value: Capability[]) => void;
  mocks.fetchCapabilities.mockReturnValueOnce(new Promise<Capability[]>((resolve) => { answer = resolve; }));
  return (slug) => answer(catalogue(slug));
}

const passTime = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Lets a load that nobody is waiting for finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  mocks.served.length = 0;
  mocks.fetchCapabilities.mockReset().mockResolvedValue(catalogue("first"));
  mocks.fetchSolutions.mockReset().mockResolvedValue([]);
  mocks.fetchTrustBatch.mockClear();
  mocks.fetchSolutionTrust.mockClear();
  route = await import("./mcp.js");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("hosted MCP catalogue", () => {
  it("is not loaded on import, and warming it fetches no trust data", async () => {
    expect(mocks.fetchCapabilities).not.toHaveBeenCalled();

    await route.warmMcpCatalog();

    expect(await request()).toBe("first");
    expect(mocks.fetchCapabilities).toHaveBeenCalledTimes(1);
    expect(mocks.fetchTrustBatch).not.toHaveBeenCalled();
    expect(mocks.fetchSolutionTrust).not.toHaveBeenCalled();
  });

  it("answers callers with the old copy while one shared reload runs", async () => {
    await request();
    passTime(11 * MINUTE);
    const answer = holdNextLoad();

    expect(await Promise.all([request(), request()])).toEqual(["first", "first"]);
    expect(mocks.fetchCapabilities).toHaveBeenCalledTimes(2);

    answer("second");
    await settle();
    expect(await request()).toBe("second");
    expect(mocks.fetchCapabilities).toHaveBeenCalledTimes(2);
  });

  it("shares one load between callers when there is no copy", async () => {
    const answer = holdNextLoad();

    const both = Promise.all([request(), request()]);
    await vi.waitFor(() => expect(mocks.fetchCapabilities).toHaveBeenCalled());
    await settle();
    answer("only");

    expect(await both).toEqual(["only", "only"]);
    expect(mocks.fetchCapabilities).toHaveBeenCalledTimes(1);
  });

  it("makes a caller wait for the reload once the copy is past its maximum age", async () => {
    await request();
    passTime(31 * MINUTE);
    mocks.fetchCapabilities.mockResolvedValueOnce(catalogue("second"));

    expect(await request()).toBe("second");
  });

  it.each([
    ["fails", () => mocks.fetchCapabilities.mockRejectedValueOnce(new Error("down"))],
    ["answers with no capabilities", () => mocks.fetchCapabilities.mockResolvedValueOnce([])],
  ])("keeps the old copy and pauses before retrying when a reload %s", async (_how, breakNextLoad) => {
    await request();
    passTime(11 * MINUTE);
    breakNextLoad();

    expect(await request()).toBe("first");
    await settle();
    expect(await request()).toBe("first");
    expect(mocks.fetchCapabilities).toHaveBeenCalledTimes(2);

    passTime(31_000);
    mocks.fetchCapabilities.mockResolvedValueOnce(catalogue("second"));
    await request();
    await settle();
    expect(await request()).toBe("second");
    expect(mocks.fetchCapabilities).toHaveBeenCalledTimes(3);
  });

  it("tries again at once when a load fails and there is no copy", async () => {
    mocks.fetchCapabilities.mockRejectedValueOnce(new Error("down"));

    expect(await request()).toBeUndefined();
    expect(await request()).toBe("first");
  });

  it("gives up on a load that hangs, so a later one can start", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    holdNextLoad();

    const warm = route.warmMcpCatalog();
    await vi.advanceTimersByTimeAsync(30_000);
    await warm;
    vi.useRealTimers();

    expect(await request()).toBe("first");
    expect(mocks.fetchCapabilities).toHaveBeenCalledTimes(2);
  });
});
