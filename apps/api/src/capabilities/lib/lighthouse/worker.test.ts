/**
 * The real worker, Lighthouse included, against a real Chrome and pages served
 * by this test. The other tests put a stand-in in the worker's place; this one
 * fails when the worker stops checking requests, fetches source maps, drops
 * our user agent, leaves windows open or scores half a page.
 */
import { existsSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import puppeteer, { type Browser } from "puppeteer-core";
import { buildBrowserlessSocketUrl } from "../../../lib/browserless-launch.js";
import { measureWithLighthouse } from "./engine.js";

const CHROME = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path) => existsSync(path));
const USER_AGENT = "Mozilla/5.0 (compatible; WorkerTest/1.0)";

const asked: Array<{ url: string; host: string; userAgent: string; accept: string }> = [];
let privateConnections = 0;
let privateBase = "";
const text = `<h1>Hello</h1><p>${"word ".repeat(200)}</p>`;

const site = http.createServer((req, res) => {
  const { pathname } = new URL(req.url!, "http://x");
  asked.push({ url: pathname, host: req.headers.host!.split(":")[0]!, userAgent: req.headers["user-agent"] ?? "", accept: req.headers.accept ?? "" });
  if (pathname === "/start") return void res.writeHead(302, { location: "/" }).end();
  if (pathname === "/app.js") return res.end("window.app = 1;\n//# sourceMappingURL=/app.js.map");
  if (pathname === "/shared.js") return res.end(`fetch("${privateBase}/shared"); setTimeout(() => fetch("/shared-stayed"), 2000);`);
  if (pathname === "/late.js") return void setTimeout(() => res.end("window.late = 1;"), 6_000);
  res.setHeader("content-type", "text/html");
  if (pathname === "/window") return res.end(`<script>setTimeout(() => fetch("/window-stayed"), 2000)</script>`);
  if (pathname === "/late") return res.end(`<title>t</title>${text}<script src="/late.js"></script>`);
  if (pathname !== "/") return res.end("ok");
  res.end(`<title>t</title><script src="/app.js"></script>${text}
    <img src="http://refused.test:${(site.address() as AddressInfo).port}/part.png">
    <script>
      const quiet = (run) => { try { run(); } catch {} };
      quiet(() => new WebSocket("${privateBase.replace("http", "ws")}/socket"));
      quiet(() => window.open("${privateBase}/window"));
      quiet(() => window.open("/window", "own"));
      quiet(() => new SharedWorker("/shared.js"));
      setInterval(() => fetch("/poll"), 200);
    </script>`);
});
const privateServer = http.createServer((_req, res) => res.end("private")).on("connection", () => { privateConnections++; });

/** A run ends by closing its browser, as each production run has a session of its own. */
async function launch(): Promise<Browser> {
  // The rules production sends, plus where this test's own names live.
  const rules = new URL(buildBrowserlessSocketUrl("http://browser.test", "t", 1)).searchParams.get("--host-resolver-rules");
  return puppeteer.launch({
    executablePath: CHROME!,
    args: ["--no-sandbox", "--no-proxy-server", `--host-resolver-rules=${rules},MAP site.test 127.0.0.1,MAP refused.test 127.0.0.1`],
  });
}

beforeAll(async () => {
  if (!CHROME) throw new Error("this test needs Google Chrome or Chromium installed");
  await Promise.all([site, privateServer].map((server) => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))));
  privateBase = `http://127.0.0.1:${(privateServer.address() as AddressInfo).port}`;
});
afterAll(() => {
  for (const server of [site, privateServer]) { server.closeAllConnections(); server.close(); }
});

async function measure(path: string, loadWaitMs: number) {
  const browser = await launch();
  try {
    return await measureWithLighthouse({
      browserWSEndpoint: browser.wsEndpoint(),
      url: `http://site.test:${(site.address() as AddressInfo).port}${path}`,
      strategy: "mobile",
      userAgent: USER_AGENT,
      deadline: Date.now() + 80_000,
      loadWaitMs,
      checkRequest: async (url) => { if (new URL(url).hostname === "refused.test") throw new Error("refused"); },
      checkDocument: () => {},
    });
  } finally {
    await browser.close();
  }
}

it("measures a page as ourselves and keeps it to the addresses it may reach", async () => {
  const report = await measure("/start", 6_000);
  expect(report.score).toBeGreaterThan(0);
  expect(asked.map((r) => r.url)).toEqual(expect.arrayContaining(["/start", "/", "/app.js", "/poll", "/window", "/shared.js"]));
  // It never goes quiet, so Lighthouse warns; but the page itself had loaded.
  expect(report.warnings.join()).toMatch(/too slowly/);
  expect(report.loadCut).toBe(false);

  expect(asked.filter((r) => r.host === "refused.test"), "a refused part was loaded").toEqual([]);
  expect(privateConnections, "the page reached a private address").toBe(0);
  expect(asked.map((r) => r.url), "a source map was fetched").not.toContain("/app.js.map");
  expect(asked.map((r) => r.url), "a window or shared worker stayed open").not.toEqual(expect.arrayContaining([expect.stringMatching(/-stayed$/)]));
  const pageRequests = asked.filter((r) => ["/start", "/", "/app.js", "/poll"].includes(r.url));
  expect([...new Set(pageRequests.map((r) => r.userAgent))]).toEqual([USER_AGENT]);
  // Chrome's own Accept, on the page and on the redirect to it: it takes any type, so a
  // site cannot refuse us for it and have that read as the site's fault (target-status-accept.test.ts).
  const documents = asked.filter((r) => ["/start", "/"].includes(r.url));
  expect(documents.map((r) => r.url)).toEqual(expect.arrayContaining(["/start", "/"]));
  for (const { url, accept } of documents) expect(accept, url).toMatch(/^text\/html,.*,\*\/\*;q=0\.[1-9]/);
}, 90_000);

it("says so when the page was still loading as its wait ended", async () => {
  expect((await measure("/late", 2_500)).loadCut).toBe(true);
}, 90_000);
