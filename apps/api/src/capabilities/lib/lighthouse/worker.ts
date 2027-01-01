/**
 * One Lighthouse run, in its own process (engine.ts forks it, and stops it at
 * the deadline).
 *
 * Why a process of its own: Lighthouse keeps the page's whole performance
 * recording in memory and works through it in long CPU-bound stretches. In the
 * API process that would stall every other request and share the API's heap.
 * Here the heap is capped by engine.ts, a crash or a kill costs one call, and
 * the process sees no secret except the browser's address, which arrives by
 * IPC.
 *
 * The browser is the shared Browserless service every other browser tool uses.
 * Nothing is launched here.
 */
import lighthouse, { defaultConfig, desktopConfig } from "lighthouse";
import { ProtocolSession } from "lighthouse/core/gather/session.js";
import Scripts from "lighthouse/core/gather/gatherers/scripts.js";
import SourceMaps from "lighthouse/core/gather/gatherers/source-maps.js";
import TraceElements from "lighthouse/core/gather/gatherers/trace-elements.js";
import puppeteer, { type Browser, type CDPSession, type Page } from "puppeteer-core";
import { createRequestJudge } from "./guard.js";
import type { AuditSummary, CheckAnswer, DocumentSeen, LighthouseReport, RunRequest, StopRequest, WorkerMessage } from "./shared.js";

const DOCUMENT_HEAD_CHARS = 6_000;
function send(message: WorkerMessage): Promise<void> {
  return new Promise((resolve) => {
    if (!process.send) return resolve();
    process.send(message, () => resolve());
  });
}

let nextCheck = 1;
const waiting = new Map<number, (allowed: boolean) => void>();

function question(message: (id: number) => WorkerMessage): Promise<boolean> {
  return new Promise((resolve) => {
    const id = nextCheck++;
    waiting.set(id, resolve);
    void send(message(id));
  });
}

const ask = (url: string, navigation: boolean) => question((id) => ({ type: "check", id, url, navigation }));

/**
 * Lighthouse downloads the source maps a page's scripts name through a browser
 * call that request interception does not see, so a page could name an address
 * the checks below never judged. They are not fetched: an audit that would
 * have used one names the script instead of its source file.
 */
class SourceMapsNotFetched extends SourceMaps {
  override fetchSourceMap(): Promise<never> {
    return Promise.reject(new Error("source maps are not fetched"));
  }
}

/**
 * Lighthouse asks the browser to describe every element its findings name, one
 * after another and two calls each: 25 s on a heavy page with an ocean between
 * the two. The tables those descriptions fill are not returned, so each
 * element is counted without being described.
 */
class ElementsNotDescribed extends TraceElements {
  override async getNodeDetails(): ReturnType<TraceElements["getNodeDetails"]> {
    const boundingRect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    return { node: { lhId: "", devtoolsNodePath: "", selector: "", nodeLabel: "", snippet: "", boundingRect } };
  }
}

/**
 * Lighthouse calls a page hung, and gives no result, when it does not answer
 * within 1 s of the load wait ending. Ordinary news and shop pages are busy for
 * longer than that on a shared browser an ocean away, so nothing is given up on
 * in less than this.
 */
const LEAST_ANSWER_MS = 5_000;
const setNextProtocolTimeout = ProtocolSession.prototype.setNextProtocolTimeout;
ProtocolSession.prototype.setNextProtocolTimeout = function (ms: number) {
  setNextProtocolTimeout.call(this, Math.max(ms, LEAST_ANSWER_MS));
};

/**
 * The time a page gets to load. When it ends the page is stopped: nothing more
 * is loaded, and its own scripts no longer run. A page that stays busy made
 * every later question wait for it, 12 s for one of them on a news front page.
 */
class LoadWait {
  over = false;
  private markEnded!: () => void;
  readonly ended = new Promise<void>((resolve) => { this.markEnded = resolve; });
  constructor(private readonly cdp: CDPSession) {}

  end(): void {
    this.over = true;
    this.markEnded();
    this.allowScripts(false).catch(() => {
      // degraded-ok: the page closed first; its scripts are over either way.
    });
  }

  async allowScripts(allowed: boolean): Promise<void> {
    await this.cdp.send("Emulation.setScriptExecutionDisabled", { value: !allowed });
  }
}

/** Chrome does not hand out a page's scripts while they are stopped, unless it was asked just before. */
class ScriptsOfStoppedPage extends Scripts {
  constructor(private readonly loadWait: LoadWait) { super(); }

  override async getArtifact(context: Parameters<Scripts["getArtifact"]>[0]): ReturnType<Scripts["getArtifact"]> {
    this.loadWait.end(); // Lighthouse has finished waiting, whatever the timer says
    await this.loadWait.allowScripts(true);
    await context.driver.defaultSession.sendCommand("Debugger.enable");
    await this.loadWait.allowScripts(false);
    return super.getArtifact(context);
  }
}

/** Lighthouse's own gatherers that this tool replaces. */
const REPLACED_GATHERERS: Record<string, (loadWait: LoadWait) => Scripts | SourceMaps | TraceElements> = {
  Scripts: (loadWait) => new ScriptsOfStoppedPage(loadWait),
  SourceMaps: () => new SourceMapsNotFetched(),
  TraceElements: () => new ElementsNotDescribed(),
};

/** Reads from the page in a world of its own, so the page's scripts cannot change the answer. */
async function inPage(cdp: CDPSession, expression: string): Promise<unknown> {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
  const { result } = await cdp.send("Runtime.evaluate", { expression, contextId: executionContextId, returnByValue: true });
  return result.value;
}

/**
 * The start of the loaded page, for the engine's challenge check. Cut to
 * length inside the browser, so a huge page never crosses the connection.
 */
async function documentHead(cdp: CDPSession): Promise<string> {
  const head = await inPage(cdp, `document.documentElement.outerHTML.slice(0, ${DOCUMENT_HEAD_CHARS})`);
  return typeof head === "string" ? head : "";
}

/** Run in every document before its own scripts: registering a service worker is refused, as in a browser that stores nothing. */
const NO_SERVICE_WORKERS = `if (typeof ServiceWorkerContainer === "function") {
  Object.defineProperty(ServiceWorkerContainer.prototype, "register", {
    value: function register() { return Promise.reject(new DOMException("Service workers are switched off.", "SecurityError")); },
  });
}`;

/**
 * Closes every window, shared worker and service worker the page opens: only
 * the page itself is measured, and the request checks below see only that page.
 * Its frames and its other workers are part of how it loads, and stay.
 */
async function closeOtherTargets(cdp: CDPSession): Promise<void> {
  let ready = false; // the targets that exist already are announced first
  cdp.on("Target.targetCreated", ({ targetInfo }) => {
    if (!ready || !["page", "shared_worker", "service_worker"].includes(targetInfo.type)) return;
    cdp.send("Target.closeTarget", { targetId: targetInfo.targetId }).catch(() => {
      // degraded-ok: it closed by itself first, or cannot be closed; private addresses stay unreachable by the browser's own rules (browserless-launch.ts).
    });
  });
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  ready = true;
}

/**
 * Every request the page makes waits for the engine's yes, and the engine sees
 * the page's own answer and the address every part of it came from; nothing
 * more is sent until it has said yes to that too. Once the load wait has ended
 * nothing more is loaded, nor what still waits for its yes: a page that keeps
 * fetching would hold up the end of the recording, by up to 15 s on a heavy page.
 */
async function guardRequests(page: Page, loadWait: LoadWait): Promise<void> {
  const judge = createRequestJudge(ask);
  const reached = new Set<string>();
  let addressesAllowed = Promise.resolve(true);
  page.on("response", (response) => {
    const address = response.remoteAddress().ip;
    if (!address || !/^https?:/i.test(response.url())) return; // from the browser's own cache, or not from a site
    const key = `${new URL(response.url()).host} ${address}`;
    if (reached.has(key)) return;
    reached.add(key);
    const before = addressesAllowed;
    const answer = question((id) => ({ type: "reached", id, url: response.url(), address }));
    addressesAllowed = before.then(async (ok) => (await answer) && ok);
  });
  page.on("request", (request) => {
    const allowed = loadWait.over
      ? Promise.resolve(false)
      : judge(request.url(), request.isNavigationRequest() && request.frame() === page.mainFrame())
        .then(async (ok) => (await addressesAllowed) && ok);
    Promise.race([loadWait.ended.then(() => false), allowed])
      .then((ok) => (ok ? request.continue() : request.abort("blockedbyclient")))
      .catch(() => {
        // degraded-ok: the request ended (navigation, page closed) before the answer; there is nothing left to continue.
      });
  });
  const cdp = await page.createCDPSession();
  let seen: DocumentSeen | null = null;
  page.on("response", (response) => {
    const request = response.request();
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
    if (!/^https?:/i.test(response.url())) return;
    const status = response.status();
    if (status >= 300 && status < 400) return;
    const challenge = response.headers()["cf-mitigated"]?.trim().toLowerCase() === "challenge";
    seen = { type: "document", url: response.url(), status, challenge, head: "" };
    void send(seen);
  });
  page.on("domcontentloaded", () => {
    const answered = seen;
    if (!answered) return; // about:blank, before the page itself
    documentHead(cdp)
      .then((head) => send({ ...answered, head }))
      .catch(() => {
        // degraded-ok: the page navigated on before it could be read; its status was judged above and the next page is read in turn.
      });
  });
  await page.setRequestInterception(true);
}

/**
 * Asked of a page still loading when its wait ends: is part of what a visitor
 * sees first still on its way? That is the HTML, the first thing painted, or an
 * image on the first screen (tiny ones and hidden ones aside).
 */
const FIRST_VIEW_MISSING = `document.readyState === "loading"
  || performance.getEntriesByName("first-contentful-paint").length === 0
  || [...document.images].some((image) => {
    if (image.complete || image.getClientRects().length === 0) return false;
    const { top, bottom, left, right, width, height } = image.getBoundingClientRect();
    if (width > 0 && height > 0 && width * height < 2500) return false;
    if (image.getAttribute("width") === "1" || image.getAttribute("height") === "1") return false;
    return bottom >= 0 && right >= 0 && top < innerHeight && left < innerWidth;
  })`;

/**
 * Watches whether the page itself (its load event, the last one if it moves on
 * by script) arrives within the load wait, and if not, whether that leaves the
 * first view incomplete. Lighthouse only says that its wait ended, which is
 * also true of a complete page that keeps polling, or one waiting for an ad.
 */
async function watchLoad(page: Page, waitMs: number, loadWait: LoadWait): Promise<() => Promise<boolean>> {
  const cdp = await page.createCDPSession();
  let started = false;
  let loading = true;
  let cut = Promise.resolve(false);
  page.on("request", (request) => {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame() || !/^https?:/i.test(request.url())) return;
    if (started) return;
    started = true;
    setTimeout(() => {
      if (loading) cut = inPage(cdp, FIRST_VIEW_MISSING).then((missing) => missing === true, () => true);
      if (!loadWait.over) loadWait.end();
    }, waitMs).unref();
  });
  cdp.on("Page.frameNavigated", ({ frame }) => { if (!frame.parentId) loading = true; });
  cdp.on("Page.loadEventFired", () => { loading = false; });
  await cdp.send("Page.enable");
  return () => cut;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- Lighthouse's audit detail shapes differ per audit; each field is checked below. */
function summarise(audit: any): AuditSummary {
  const metricSavings: Record<string, number> = {};
  for (const [metric, ms] of Object.entries(audit.metricSavings ?? {})) {
    if (typeof ms === "number" && Number.isFinite(ms)) metricSavings[metric] = ms;
  }
  return {
    title: String(audit.title ?? ""),
    description: String(audit.description ?? ""),
    score: numberOrNull(audit.score),
    numericValue: numberOrNull(audit.numericValue),
    displayValue: typeof audit.displayValue === "string" ? audit.displayValue : null,
    errorMessage: typeof audit.errorMessage === "string" ? audit.errorMessage.slice(0, 300) : null,
    detailsType: typeof audit.details?.type === "string" ? audit.details.type : null,
    overallSavingsMs: numberOrNull(audit.details?.overallSavingsMs),
    metricSavings,
  };
}

async function measure(browser: Browser, control: CDPSession, job: RunRequest): Promise<LighthouseReport> {
  const page = await browser.newPage();
  // Set here and not through Lighthouse's emulatedUserAgent, which would also
  // send client hints naming a Google Chrome on a phone or a Mac.
  await page.setUserAgent({ userAgent: job.userAgent });
  await page.evaluateOnNewDocument(NO_SERVICE_WORKERS);
  await closeOtherTargets(control);
  const loadWait = new LoadWait(await page.createCDPSession());
  await guardRequests(page, loadWait);
  const loadCut = await watchLoad(page, job.loadWaitMs, loadWait);
  const result = await lighthouse(
    job.url,
    { logLevel: "silent", output: "json" },
    {
      ...defaultConfig,
      artifacts: defaultConfig.artifacts?.map((artifact) => {
        const instance = REPLACED_GATHERERS[artifact.id]?.(loadWait);
        return instance ? { ...artifact, gatherer: { instance } } : artifact;
      }),
      settings: {
        ...(job.strategy === "desktop" ? desktopConfig.settings : defaultConfig.settings),
        onlyCategories: ["performance"],
        emulatedUserAgent: false,
        maxWaitForLoad: job.loadWaitMs,
        maxWaitForFcp: job.loadWaitMs,
        disableFullPageScreenshot: true,
        // Nothing page-speed-test returns comes from these; bf-cache loads the page a second time.
        // unsized-images is the only one that measures every image again, which took up to 6 s on a heavy page.
        skipAudits: ["bf-cache", "unsized-images", "screenshot-thumbnails", "final-screenshot", "script-treemap-data"],
      },
    },
    page,
  );
  loadWait.end(); // also when Lighthouse gave up on the page before it read anything from it
  if (!result) throw new Error("Lighthouse returned no result");
  const { lhr } = result;
  const audits: Record<string, AuditSummary> = {};
  for (const [id, audit] of Object.entries(lhr.audits)) audits[id] = summarise(audit);
  return {
    lighthouseVersion: lhr.lighthouseVersion,
    chromeVersion: /Chrome\/(\d+)/.exec(lhr.environment?.hostUserAgent ?? "")?.[1] ?? null,
    score: numberOrNull(lhr.categories.performance?.score),
    runtimeErrorCode: lhr.runtimeError?.code ?? null,
    finalUrl: lhr.finalDisplayedUrl || lhr.mainDocumentUrl || job.url,
    loadCut: await loadCut(),
    warnings: (lhr.runWarnings ?? []).map((w) => String(w).slice(0, 300)).slice(0, 10),
    audits,
  };
}

/** How long the browser has to end. It takes a fraction of a second. */
const END_MS = 3_000;
/** What a busy machine may still have to tell this process once that time is up. */
const LAST_WORD_MS = 100;
const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
/** Ends the browser of a run that is over, once; true when it has ended. */
let endBrowser = async (): Promise<boolean> => true;

/**
 * A browser that is closed, or loses its connection, goes on with the page for
 * a moment; one that crashes does not. So one that had to be closed has not
 * ended in time, and the API is told.
 */
async function end(browser: Browser, control: CDPSession): Promise<boolean> {
  const gone = new Promise<string>((resolve) => { browser.once("disconnected", () => resolve("")); });
  if (!browser.connected) return true;
  // A crash drops the connection; a refusal means that the browser is still there.
  const answered = control.send("Browser.crash").then(
    () => gone,
    (err: Error) => (browser.connected ? `refused: ${err.message}` : ""),
  );
  const late = wait(END_MS).then(() => wait(LAST_WORD_MS)).then(() => "no answer");
  const problem = await Promise.race([gone, answered, late]);
  if (!problem) return true;
  await send({ type: "failed", stage: "end", message: problem });
  await Promise.race([gone, wait(END_MS), browser.close().catch(() => {
    // degraded-ok: nothing more is asked of this browser; the browser service ends the session when the connection drops anyway.
  })]);
  return false;
}

async function run(job: RunRequest): Promise<void> {
  let browser: Browser;
  try {
    browser = await puppeteer.connect({
      browserWSEndpoint: job.browserWSEndpoint,
      defaultViewport: null,
      protocolTimeout: Math.max(1, job.deadline - Date.now()),
    });
  } catch (err) {
    // degraded-ok: nothing is swallowed; the engine logs this message and throws.
    await send({ type: "failed", stage: "connect", message: (err as Error).message });
    return;
  }
  try {
    const control = await browser.target().createCDPSession();
    let ending: Promise<boolean> | undefined;
    endBrowser = () => (ending ??= end(browser, control));
    const report = await measure(browser, control, job);
    // First: the engine stops this process as soon as it has the report.
    if (await endBrowser()) await send({ type: "report", report });
  } catch (err) {
    // degraded-ok: nothing is swallowed; the engine logs this message and throws.
    await send({ type: "failed", stage: "run", message: (err as Error).message });
    await endBrowser();
  }
}

const stop = () => void endBrowser().finally(() => process.exit(0));

process.on("message", (message: RunRequest | CheckAnswer | StopRequest) => {
  if (message.type === "stop") return stop();
  if (message.type === "answer") {
    waiting.get(message.id)?.(message.allowed);
    waiting.delete(message.id);
    return;
  }
  void run(message).finally(() => process.exit(0));
});
// The API went away: nobody is waiting for this measurement.
process.on("disconnect", stop);
