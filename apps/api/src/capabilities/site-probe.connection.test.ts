/**
 * uptime-check and api-health-check over real connections. A site with an
 * IPv4 and an IPv6 address is tried at each in turn. On a network without IPv6
 * the IPv4 attempt has to get long enough to succeed, or a working site is
 * reported as down.
 */
import net from "node:net";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const IPV6 = "2001:db8::1"; // Reserved for documentation: no network has a route to it.
const names = vi.hoisted(() => ({ addresses: [] as Array<{ address: string; family: number }> }));
vi.mock("dns/promises", () => ({ default: { resolve4: async () => [], resolve6: async () => [] } }));
vi.mock("node:dns", async (original) => ({
  ...(await original<typeof import("node:dns")>()),
  lookup: (_host: string, _options: unknown, done: (err: null, addresses: unknown) => void) => { setImmediate(() => done(null, names.addresses)); },
}));
vi.mock("../lib/url-validator.js", async (original) => {
  const real = await original<typeof import("../lib/url-validator.js")>();
  return { ...real, isBlockedIp: (ip: string) => !["127.0.0.1", "2001:db8::1"].includes(ip) && real.isBlockedIp(ip) };
});
import { getDirectExecutor } from "./index.js";
import { withAcquisitionMethod } from "../lib/data-access.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { FINAL_FAILURE_NEXT_STEP, failedCallDetails } from "../lib/failure-advice.js";
import { __resetRobotsCacheForTests } from "../lib/robots-txt.js";
import "./api-health-check.js";
import "./uptime-check.js";
import "./url-health-check.js";

const run = (slug: string, url: string) => withAcquisitionMethod("customer_directed_fetch", () => getDirectExecutor(slug)!({ url }));

/** A web server that takes no connection until `release`: its queue is full, so the first packet of a new one is dropped and sent again a second later. */
async function slowSite() {
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    const server = require("node:http").createServer((_q, a) => a.end("{}"));
    server.listen({ port: 0, host: "127.0.0.1", backlog: 1 }, () => {
      parentPort.postMessage(server.address().port);
      setImmediate(() => Atomics.wait(workerData, 0, 0));
    });`, { eval: true, workerData: gate });
  const port = await new Promise<number>((resolve) => worker.once("message", resolve));
  let connected = 0;
  const waiting: net.Socket[] = [];
  await new Promise<void>((full) => {
    for (let i = 0; i < 4; i++) waiting.push(net.connect(port, "127.0.0.1", () => { if (++connected === 2) full(); }).on("error", () => {}));
  });
  return {
    url: `http://slow.test:${port}/`,
    release: () => { Atomics.store(gate, 0, 1); Atomics.notify(gate, 0); for (const socket of waiting) socket.destroy(); },
    stop: () => worker.terminate(),
  };
}

beforeEach(() => { __resetRobotsCacheForTests(); });

describe("a site that is slow to accept, with an IPv6 address that cannot be reached", () => {
  let site: Awaited<ReturnType<typeof slowSite>>;
  beforeEach(async () => { site = await slowSite(); });
  afterEach(async () => { await site.stop(); });

  // api-health-check asks three times before it says so (robots.txt twice, then the endpoint), 250 ms each before the fix.
  it.each([["uptime-check", 400, { status: "up" }], ["api-health-check", 1_200, { is_healthy: true }]] as const)("is up for %s", async (slug, busyMs, answer) => {
    names.addresses = [{ address: "127.0.0.1", family: 4 }, { address: IPV6, family: 6 }];
    setTimeout(site.release, busyMs);
    expect((await run(slug, site.url)).output).toMatchObject({ ...answer, status_code: 200 });
  }, 20_000);
});

describe("a site with only IPv6 addresses", () => {
  it.each(["uptime-check", "api-health-check", "url-health-check"])("cannot be checked, says %s, and trying again will not help", async (slug) => {
    names.addresses = [{ address: IPV6, family: 6 }];
    const err = await run(slug, "http://six.test:8080/").then(() => null, (e: Error) => e);
    expect(err?.message).toContain("only IPv6 addresses");
    expect(err?.message).not.toContain("retry");
    expect(outcomeFromError(err, { inputSchema: { type: "object" }, inputs: {} })).toMatchObject({ billable: false, retryable: false, counts_against_capability: false });
    expect(failedCallDetails(err, err!.message)).toMatchObject({ retryable: false, next_step: FINAL_FAILURE_NEXT_STEP });
  });
});
