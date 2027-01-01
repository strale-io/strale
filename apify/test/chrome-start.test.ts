/** How a measurement starts Chrome: with the sandbox wherever it works, and with nothing left behind. A shell script stands in for Chrome. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildBrowserlessSocketUrl } from "../../apps/api/src/lib/browserless-launch.js";

let dir = "";
const starts = () => readFileSync(join(dir, "starts"), "utf8").trim().split("\n");
const withoutSandbox = (start: string) => start.split(" ").includes("--no-sandbox");
const until = async (done: () => boolean) => { while (!done()) await new Promise((resolve) => setImmediate(resolve)); };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chrome-start-test-"));
  mkdirSync(join(dir, "tmp"));
  writeFileSync(join(dir, "starts"), "");
  vi.stubEnv("TMPDIR", join(dir, "tmp"));
  vi.stubEnv("APIFY_CHROME_EXECUTABLE_PATH", "");
  vi.stubEnv("CHROME_PATH", join(dir, "chrome"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.resetModules(); // whether the sandbox works is found out once in each run
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock("node:fs");
  rmSync(dir, { recursive: true, force: true });
});

const chrome = (script: string) => writeFileSync(join(dir, "chrome"), `#!/bin/sh\necho "$*" >> ${dir}/starts\n${script}\n`, { mode: 0o755 });
async function measure() {
  const { measureWithLighthouse } = await import("../core/swaps/lighthouse-engine.js");
  return measureWithLighthouse({
    browserWSEndpoint: buildBrowserlessSocketUrl("http://chrome.invalid", "none", 1_000),
    url: "https://good.example/", strategy: "mobile", userAgent: "test", deadline: Date.now() + 20_000,
    checkRequest: async () => {}, checkDocument: () => {},
  }).then(() => "measured", (err: Error) => err.message);
}

it("goes without the sandbox only when Chrome ends while starting with it", async () => {
  chrome("exit 1");
  expect(await measure()).toMatch(/ended while starting/);
  expect(starts().map(withoutSandbox)).toEqual([false, true]);
  expect(readdirSync(join(dir, "tmp"))).toEqual([]);
});

it("tries a slow start once more, with the sandbox still on", async () => {
  chrome("exec sleep 60");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const result = measure();
  for (const count of [1, 2]) {
    await until(() => starts().filter(Boolean).length === count);
    await vi.advanceTimersByTimeAsync(15_000);
  }
  expect(await result).toMatch(/did not start in time/);
  expect(starts().map(withoutSandbox)).toEqual([false, false]);
  expect(readdirSync(join(dir, "tmp"))).toEqual([]);
});

it("gives Chrome one way out, the proxy, and no names of its own to look up", async () => {
  chrome("exit 1");
  await measure();
  for (const start of starts()) {
    expect(start).toMatch(/--proxy-server=http:\/\/page-proxy\.invalid:\d+ --proxy-bypass-list=<-loopback>/);
    expect(start.match(/--host-resolver-rules=/g)).toHaveLength(1);
    expect(start, "a second say in which proxy to use").not.toContain("--proxy-pac-url");
    expect(start).toContain("MAP page-proxy.invalid 127.0.0.1,MAP * ~NOTFOUND");
  }
});

it("leaves nothing behind where no Chrome is installed", async () => {
  vi.doMock("node:fs", async (original) => ({ ...(await original<typeof import("node:fs")>()), existsSync: () => false }));
  expect(await measure()).toMatch(/not installed/);
  expect(readdirSync(join(dir, "tmp"))).toEqual([]);
});
