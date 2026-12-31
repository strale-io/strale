/**
 * A page that a tool answers about without reading its body must not leave a
 * timeout behind. safeFetch looks at the start of every HTML page for a site's
 * block page, through a copy of the response. When the original is then neither
 * read nor cancelled, Node's fetch rejects a promise nobody holds as soon as the
 * request's time limit passes: `process.unhandled_rejection`, a TimeoutError with
 * no line of ours in it, seconds after the call was answered.
 *
 * Real safeFetch, real fetch and a real server on this machine. Only the time
 * limit is shortened, and the address checks are replaced.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/url-validator.js")>()), validateUrl: async () => undefined,
}));
vi.mock("../lib/robots-txt.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/robots-txt.js")>()), assertRobotsAllowed: async () => undefined,
}));
// Both tools below are switched off: LinkedIn and Allabolag are on the list of sites we do not read.
vi.mock("../lib/tos-blocklist.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/tos-blocklist.js")>()), assertTargetAllowed: () => undefined, findProhibitedTarget: () => null,
}));
vi.mock("../lib/metered-vendor-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/metered-vendor-fetch.js")>()),
  browserlessFetch: async () => new Response('<a href="https://site.test/missing.pdf">Report</a>', { headers: { "content-type": "text/html" } }),
}));
vi.mock("./email-validate.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./email-validate.js")>()), checkMx: async () => ({ has_mx: true, mx_records: ["mx.site.test"] }),
}));

import { withAcquisitionMethod } from "../lib/data-access.js";
import { getDirectExecutor } from "./index.js";
import "./annual-report-extract.js";
import "./c2pa-inspect.js";
import "./contract-extract.js";
import "./document-ocr.js";
import "./email-finder.js";
import "./header-security-check.js";
import "./image-resize.js";
import "./image-to-text.js";
import "./invoice-extract.js";
import "./linkedin-url-validate.js";
import "./page-exists.js";
import "./pdf-extract.js";
import "./receipt-categorize.js";
import "./resume-parse.js";

const LIMIT_MS = 500; // long enough for an answer on a busy machine, short enough to wait out
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
let server: Server;
let served = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    served++;
    const contact = '<a href="/contact">Contact</a>';
    res.writeHead(["/", "/ok"].includes(req.url!) ? 200 : 404, { "content-type": "text/html" });
    res.end(`<html><title>Site</title><body>${contact}${"text ".repeat(20_000)}</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const realFetch = globalThis.fetch;
  await (await realFetch(local)).text(); // the first request of a process is slow, and not what is measured
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const { hostname, pathname } = new URL(url);
    if (init.method === "HEAD" && pathname.endsWith("/no-head")) return Promise.reject(new TypeError("fetch failed"));
    return realFetch(local + (hostname === "down.test" ? "/missing" : pathname), { signal: init.signal, redirect: "manual" });
  });
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => realTimeout(Math.min(ms, LIMIT_MS)));
  vi.stubEnv("BROWSERLESS_URL", "https://browser.test"); vi.stubEnv("BROWSERLESS_API_KEY", "offline-test-placeholder");
  vi.stubEnv("ANTHROPIC_API_KEY", "offline-test-placeholder");
  process.on("unhandledRejection", onUnhandled);
});
afterAll(async () => {
  process.off("unhandledRejection", onUnhandled);
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("a page body that is not read leaves no timeout behind", () => {
  it.each([
    ["header-security-check", { url: "https://site.test/ok" }],
    ["page-exists", { url: "https://site.test/missing" }],
    ["email-finder", { full_name: "Ada Example", domain: "site.test" }], // its contact page answers 404
    ["email-finder", { full_name: "Ada Example", domain: "down.test" }],
    ["c2pa-inspect", { url: "https://site.test/missing.jpg" }],
    ["contract-extract", { url: "https://site.test/missing.pdf" }],
    ["document-ocr", { url: "https://site.test/missing.pdf" }],
    ["image-resize", { url: "https://site.test/missing.png", width: 10 }],
    ["image-to-text", { url: "https://site.test/missing.png" }],
    ["invoice-extract", { url: "https://site.test/missing.pdf" }],
    ["linkedin-url-validate", { url: "https://www.linkedin.com/in/ada-example" }],
    ["linkedin-url-validate", { url: "https://www.linkedin.com/in/no-head" }], // HEAD fails, so it asks with GET
    ["annual-report-extract", { org_number: "556703-7485" }],
    ["pdf-extract", { url: "https://site.test/missing.pdf" }],
    ["receipt-categorize", { url: "https://site.test/missing.png" }],
    ["resume-parse", { url: "https://site.test/missing.pdf" }],
  ])("%s %j", async (slug, input) => {
    unhandled.length = 0;
    served = 0;
    const answer = await withAcquisitionMethod("customer_directed_fetch", () => getDirectExecutor(slug)!(input)).then(() => "answered", (e: Error) => e.message);
    expect(answer).toMatch(/^answered$|HTTP 404|Could not find an annual report/);
    expect(served).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, LIMIT_MS + 100));
    expect(unhandled).toEqual([]);
  });
});
