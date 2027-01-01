/**
 * The real worker, Lighthouse included, against a real Chrome and pages served
 * by this test. The other tests put a stand-in in the worker's place; this one
 * fails when the worker stops checking requests, fetches source maps, drops
 * our user agent, leaves windows open, lets the page go on after its wait,
 * asks the browser about every element or scores half a page.
 */
import { existsSync } from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import puppeteer, { type Browser } from "puppeteer-core";
import { buildBrowserlessSocketUrl } from "../../../lib/browserless-launch.js";
import { MIN_RUN_MS, measureWithLighthouse } from "./engine.js";

const { logWarnMock } = vi.hoisted(() => ({ logWarnMock: vi.fn() }));
vi.mock("../../../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/log.js")>()),
  logWarn: logWarnMock,
}));

const CHROME = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path) => existsSync(path));
const USER_AGENT = "Mozilla/5.0 (compatible; WorkerTest/1.0)";

const asked: Array<{ at: number; url: string; host: string; userAgent: string; accept: string }> = [];
let privateConnections = 0;
let privateBase = "";
const MOVING = 30;
/** An image, a frame, and a request by each of eight workers. */
const WAITING = 10;
/** The worker gives way to everything else on the machine, so a run of 15 seconds can take over a minute on a busy one. */
const RUN_MS = 150_000;
const TEST_MS = RUN_MS + 10_000;
const text = `<h1>Hello</h1><p>${"word ".repeat(200)}</p>`;

const site = http.createServer((req, res) => {
  const { pathname } = new URL(req.url!, "http://x");
  asked.push({ at: Date.now(), url: pathname, host: req.headers.host!.split(":")[0]!, userAgent: req.headers["user-agent"] ?? "", accept: req.headers.accept ?? "" });
  if (pathname === "/start") return void res.writeHead(302, { location: "/" }).end();
  if (pathname === "/app.js") return res.end("window.app = 1;\n//# sourceMappingURL=/app.js.map");
  if (pathname === "/shared.js") return res.end(`fetch("${privateBase}/shared"); setTimeout(() => fetch("/shared-stayed"), 2000);`);
  if (pathname === "/worker.js") return res.end(`fetch("/worker-ran"); fetch("http://refused.test:${(site.address() as AddressInfo).port}/worker-part", { mode: "no-cors" });`);
  if (["/late.js", "/late-ad.js", "/late.png"].includes(pathname)) return void setTimeout(() => res.end("window.late = 1;"), 6_000);
  res.setHeader("content-type", "text/html");
  // Reloads at once (Chrome drops a fraction of a second), so the answer sets the pace: unpaced, a fast machine records hundreds of loads.
  if (pathname === "/again") return void setTimeout(() => res.end(`<meta http-equiv="refresh" content="0">again`), 200);
  if (pathname === "/window") return res.end(`<script>setTimeout(() => fetch("/window-stayed"), 2000)</script>`);
  // Once the part from another site is in, the page and a worker of the page each ask for more.
  if (pathname === "/outer") return res.end(`<title>t</title>${text}<script>
    const worker = new Worker("/waiting.js");
    const more = () => { fetch("/page-went-on"); worker.postMessage("go"); };
    worker.onmessage = () => { Object.assign(new Image(), { onload: more, onerror: more }).src = "http://other.test:${(site.address() as AddressInfo).port}/inner"; };
  </script>`);
  if (pathname === "/waiting.js") return res.end(`onmessage = () => fetch("/worker-went-on"); postMessage("ready");`);
  if (pathname === "/away") return void res.writeHead(302, { location: `http://refused.test:${(site.address() as AddressInfo).port}/landed` }).end();
  if (pathname === "/offline") return res.end(`<title>t</title>${text}<script>
    navigator.serviceWorker.register("/service.js").then(() => fetch("/registered"), () => fetch("/not-registered"));
  </script><iframe src="http://other.test:${(site.address() as AddressInfo).port}/offline-frame"></iframe>`);
  if (pathname === "/offline-frame") return res.end(`<script>
    navigator.serviceWorker.register("/service.js").then(() => fetch("/registered"), () => fetch("/frame-not-registered"));
  </script>`);
  if (pathname === "/slow-answer") return res.end(`<title>t</title>${text}<img src="http://unanswered.test:${(site.address() as AddressInfo).port}/part.png"><iframe src="http://unanswered.test:${(site.address() as AddressInfo).port}/frame"></iframe><script>for (let i = 2; i < ${WAITING}; i++) new Worker("/asking.js")</script>`);
  if (pathname === "/asking.js") return res.end(`fetch("http://unanswered.test:${(site.address() as AddressInfo).port}/worker-part", { mode: "no-cors" })`);
  if (pathname === "/tireless") return res.end(`<title>t</title>${text}<script>new Worker("/ticking.js"); setInterval(() => fetch("/page-tick"), 20)</script><iframe src="http://other.test:${(site.address() as AddressInfo).port}/ticking-frame"></iframe>`);
  if (pathname === "/ticking-frame") return res.end(`<script>new Worker("/ticking.js")</script>`);
  if (pathname === "/ticking.js") return res.end(`setInterval(() => {
    for (const url of ["/worker-tick", "http://refused.test:${(site.address() as AddressInfo).port}/refused-tick"]) fetch(url, { mode: "no-cors" });
  }, 20)`);
  if (pathname === "/late") return res.end(`<title>t</title>${text}<script src="/late.js"></script>`);
  if (pathname === "/late-ad") return res.end(`<title>t</title>${text}<script async src="/late-ad.js"></script><img src="/late.png" width="1" height="1">`);
  if (pathname === "/late-image") return res.end(`<title>t</title><h1>Shop</h1><img src="/late.png" style="width:300px;height:300px">${text}`);
  if (pathname === "/moving") return res.end(`<title>t</title><style>@keyframes m{to{left:9px}} i{position:relative;animation:m 1s infinite}</style>${text}${"<i>x</i>".repeat(MOVING)}`);
  if (pathname === "/busy") return res.end(`<title>t</title>${text}<script>setTimeout(function busy() { for (const end = Date.now() + 3000; Date.now() < end;); setTimeout(busy, 0); }, 1000)</script>`);
  if (pathname !== "/") return res.end("ok");
  res.end(`<title>t</title><script src="/app.js"></script>${text}
    <iframe src="/again"></iframe>
    <img src="http://refused.test:${(site.address() as AddressInfo).port}/part.png">
    <script>
      const quiet = (run) => { try { run(); } catch {} };
      quiet(() => new WebSocket("${privateBase.replace("http", "ws")}/socket"));
      quiet(() => window.open("${privateBase}/window"));
      quiet(() => window.open("/window", "own") && fetch("/opened")); // it may be closed before it asks for its page
      quiet(() => new SharedWorker("/shared.js"));
      quiet(() => new Worker("/worker.js"));
      setInterval(() => fetch("/poll"), 200);
    </script>`);
});
const privateServer = http.createServer((_req, res) => res.end("private")).on("connection", () => { privateConnections++; });

/** A run ends by closing its browser, as each production run has a session of its own. */
async function launch(): Promise<Browser> {
  // The rules production sends, plus where this test's own names live.
  const rules = new URL(buildBrowserlessSocketUrl("http://browser.test", "t", 1)).searchParams.get("--host-resolver-rules");
  const { port } = site.address() as AddressInfo;
  return puppeteer.launch({
    executablePath: CHROME!,
    args: ["--no-sandbox", "--no-proxy-server", `--host-resolver-rules=${rules},MAP site.test 127.0.0.1,MAP refused.test 127.0.0.1,MAP other.test 127.0.0.1,MAP unanswered.test 127.0.0.1`,
      // Service workers need https or a site named here.
      `--unsafely-treat-insecure-origin-as-secure=http://site.test:${port},http://other.test:${port}`],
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

/** As far away as a browser can be: what ends it takes this long to arrive. */
const FAR_MS = 500;
const ENDING = /^Browser\.(close|crash)$/;

/** What can become of the command that ends the browser, other than the browser ending. */
type Crash = "refused" | "unanswered";

/** Passes the connection to the browser on, and notes the commands sent over it. */
async function listenIn(endpoint: string, commands: string[], crash?: Crash): Promise<{ url: string; close: () => void; ended: () => boolean }> {
  let ended = false;
  const target = new URL(endpoint);
  const browserPort = Number(target.port);
  const relay = net.createServer((client) => {
    const browser = net.connect(browserPort, "127.0.0.1");
    let sent = Buffer.alloc(0);
    let greeted = false;
    let crashCommand: { id: number; sessionId?: string } | null = null;
    const note = (chunk: Buffer) => {
      sent = Buffer.concat([sent, chunk]);
      if (!greeted) {
        const end = sent.indexOf("\r\n\r\n");
        if (end < 0) return;
        greeted = true;
        sent = sent.subarray(end + 4);
      }
      for (;;) { // one masked WebSocket frame at a time
        if (sent.length < 2) return;
        const short = sent[1]! & 127;
        const head = short === 126 ? 4 : short === 127 ? 10 : 2;
        if (sent.length < head + 4) return;
        const size = short === 126 ? sent.readUInt16BE(2) : short === 127 ? Number(sent.readBigUInt64BE(2)) : short;
        if (sent.length < head + 4 + size) return;
        const mask = sent.subarray(head, head + 4);
        const body = Buffer.from(sent.subarray(head + 4, head + 4 + size)).map((byte, i) => byte ^ mask[i % 4]!);
        const command = Buffer.from(body).toString();
        const method = /"method":"([\w.]+)"/.exec(command)?.[1];
        if (method) commands.push(method);
        if (method === "Browser.crash") crashCommand = JSON.parse(command) as typeof crashCommand;
        sent = sent.subarray(head + 4 + size);
      }
    };
    client.on("data", (chunk) => {
      note(chunk);
      if (crash && crashCommand) { // the browser never hears of it
        const { id, sessionId } = crashCommand;
        crashCommand = null;
        const reply = Buffer.from(JSON.stringify({ id, sessionId, error: { code: -32000, message: "Not allowed" } }));
        if (crash === "refused") client.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
        return;
      }
      if (commands.some((method) => ENDING.test(method))) setTimeout(() => browser.write(chunk), FAR_MS);
      else browser.write(chunk);
    });
    browser.on("close", () => { ended = true; });
    browser.on("data", (chunk) => client.write(chunk));
    for (const [one, other] of [[client, browser], [browser, client]] as const) {
      one.on("close", () => other.destroy()).on("error", () => other.destroy());
    }
  });
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
  target.port = String((relay.address() as AddressInfo).port);
  return { url: target.href, close: () => relay.close(), ended: () => ended };
}

const reached: string[] = [];

async function measure(path: string, loadWaitMs: number, over: { commands?: string[]; refusedHost?: string; allowedMs?: number; crash?: Crash } = {}) {
  const browser = await launch();
  let reportedAt = Infinity;
  const connection = over.commands ? await listenIn(browser.wsEndpoint(), over.commands, over.crash) : { url: browser.wsEndpoint(), close: () => {}, ended: () => true };
  try {
    const report = await measureWithLighthouse({
      browserWSEndpoint: connection.url,
      url: `http://site.test:${(site.address() as AddressInfo).port}${path}`,
      strategy: "mobile",
      userAgent: USER_AGENT,
      deadline: Date.now() + (over.allowedMs ?? RUN_MS),
      loadWaitMs,
      checkRequest: async (url) => {
        const { hostname } = new URL(url);
        if (hostname === "refused.test") throw new Error("refused");
        if (hostname === "unanswered.test") await new Promise(() => {});
      },
      checkReached: (url, address) => {
        const { hostname } = new URL(url);
        reached.push(`${hostname} ${address}`);
        if (hostname !== over.refusedHost) return;
        // An answer that takes its time: the site hears afterwards whatever was sent meanwhile.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_500);
        throw new Error("address refused");
      },
      checkDocument: () => {},
    });
    reportedAt = Date.now();
    expect(connection.ended(), `${path}: the browser had ended before the report came`).toBe(true);
    // Chrome answers some questions about a page with an error once its scripts are stopped.
    expect(Object.values(report.audits).flatMap((audit) => audit.errorMessage ?? []), `${path}: findings lost to an error`).toEqual([]);
    return report;
  } finally {
    // The browser service does not stop the browser for us, so neither does this until anything still sent would have arrived.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    connection.close();
    await browser.close();
    expect(asked.filter((r) => r.at > reportedAt).map((r) => r.url), `${path}: asked for after the report`).toEqual([]);
  }
}

it("measures a page as ourselves and keeps it to the addresses it may reach", async () => {
  const report = await measure("/start", 6_000);
  expect(report.score).toBeGreaterThan(0);
  expect(asked.map((r) => r.url)).toEqual(expect.arrayContaining(["/start", "/", "/app.js", "/poll", "/opened", "/shared.js", "/worker-ran"]));
  // It never goes quiet, so Lighthouse warns; but the page itself had loaded.
  expect(report.warnings.join()).toMatch(/too slowly/);
  expect(report.loadCut).toBe(false);

  expect(new URL(report.finalUrl).pathname, "the address after the redirect").toBe("/");
  // Nothing is loaded after the wait: a page that keeps fetching holds up the end of the recording.
  const at = (url: string) => asked.filter((r) => r.url === url).map((r) => r.at);
  // Its scripts stop as well, so this frame reloads itself without one.
  expect(at("/again").length).toBeGreaterThan(5);
  expect(Math.max(...at("/again")) - Math.min(...at("/start")), "it kept loading after its wait").toBeLessThan(7_500);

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
}, TEST_MS);

it("asks once about every address the page's parts came from, and sends nothing more after a refusal", async () => {
  reached.length = 0;
  expect((await measure("/outer", 3_000)).score).toBeGreaterThan(0);
  expect(reached.sort()).toEqual(["other.test 127.0.0.1", "site.test 127.0.0.1"]);
  const more = ["/page-went-on", "/worker-went-on"];
  const moreAsked = () => asked.map((r) => r.url).filter((url) => more.includes(url)).sort();
  expect(moreAsked()).toEqual(more);

  asked.length = 0;
  await expect(measure("/outer", 3_000, { refusedHost: "other.test" })).rejects.toThrow("address refused");
  expect(asked.map((r) => r.url)).toContain("/inner");
  expect(moreAsked()).toEqual([]);
}, TEST_MS);

it("a page that sends the browser to a refused address ends the run, and that address is never asked", async () => {
  asked.length = 0;
  await expect(measure("/away", 3_000)).rejects.toThrow("refused");
  expect(asked.map((r) => r.url)).toEqual(["/away"]);
}, TEST_MS);

it("what still waits for its yes when a run ends is not sent", async () => {
  asked.length = 0;
  const commands: string[] = [];
  expect((await measure("/slow-answer", 2_500, { commands })).score).toBeGreaterThan(0);
  expect(commands.filter((method) => method === "Fetch.failRequest").length, "each of them is called off").toBeGreaterThanOrEqual(WAITING);
  expect(asked.filter((r) => r.host === "unanswered.test")).toEqual([]);

  asked.length = 0;
  await expect(measure("/slow-answer", 60_000, { allowedMs: MIN_RUN_MS + 500 })).rejects.toThrow(/timed out/);
  expect(asked.map((r) => r.url)).toContain("/slow-answer");
  expect(asked.filter((r) => r.host === "unanswered.test")).toEqual([]);
}, 120_000);

it("a page that never stops asking is over once its report is in", async () => {
  asked.length = 0;
  const commands: string[] = [];
  expect((await measure("/tireless", 2_500, { commands })).score).toBeGreaterThan(0);
  // A browser that is closed instead lets the page go on for a moment.
  expect(commands.filter((method) => ENDING.test(method))).toEqual(["Browser.crash"]);
  const ticks = asked.filter((r) => r.url.endsWith("-tick"));
  expect([...new Set(ticks.map((r) => `${r.host} ${r.url}`))].sort()).toEqual(["other.test /worker-tick", "site.test /page-tick", "site.test /worker-tick"]); // and none of refused.test
}, TEST_MS);

it("a run whose browser does not end in time fails, uncharged, and is logged", async () => {
  for (const [crash, problem] of [["refused", "Not allowed"], ["unanswered", "no answer"]] as const) {
    logWarnMock.mockClear();
    const commands: string[] = [];
    await expect(measure("/tireless", 2_500, { commands, crash }), crash).rejects.toMatchObject({
      code: "browser_not_ended",
      message: expect.stringContaining("not charged"),
    });
    expect(logWarnMock.mock.calls, crash).toEqual([["page-speed-browser-not-ended", expect.any(String), { detail: expect.stringContaining(problem) }]]);
    expect(commands.filter((method) => ENDING.test(method)), crash).toEqual(["Browser.crash", "Browser.close"]);
  }
}, 2 * TEST_MS);

it("a page's service worker is not started, in the page or in a frame of another site", async () => {
  asked.length = 0;
  expect((await measure("/offline", 3_000)).score).toBeGreaterThan(0);
  const urls = asked.map((r) => r.url);
  expect(urls).toEqual(expect.arrayContaining(["/not-registered", "/frame-not-registered"]));
  expect(urls).not.toContain("/registered");
  expect(urls).not.toContain("/service.js");
}, TEST_MS);

it("says so when what a visitor sees first had not arrived as its wait ended", async () => {
  expect((await measure("/late", 2_500)).loadCut, "a script holding up the page").toBe(true);
  expect((await measure("/late-image", 2_500)).loadCut, "an image on the first screen").toBe(true);
}, 120_000);

it("a page only waiting for an ad or a tracking image is scored, with Lighthouse's own warning", async () => {
  const report = await measure("/late-ad", 2_500);
  expect(report.loadCut).toBe(false);
  expect(report.score).toBeGreaterThan(0);
  expect(report.warnings.join()).toMatch(/too slowly/);
}, TEST_MS);

it("counts the elements a finding names without asking the browser about each: every question is a trip across the Atlantic", async () => {
  const commands: string[] = [];
  const report = await measure("/moving", 3_000, { commands });
  expect(report.audits["non-composited-animations"]?.displayValue).toBe(`${MOVING} animated elements found`);
  expect(commands).toContain("Page.navigate");
  expect(commands.filter((method) => method === "DOM.resolveNode").length).toBeLessThan(5);
}, TEST_MS);

it("a page that is always busy is scored, not called hung, and holds nothing up once its wait is over", async () => {
  const started = Date.now();
  const report = await measure("/busy", 2_500);
  expect(report.runtimeErrorCode).toBe(null);
  expect(Date.now() - started, "every question waited for the page's scripts").toBeLessThan(40_000);
  expect(report.score).toBeGreaterThan(0);
}, TEST_MS);
