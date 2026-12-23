/**
 * One Lighthouse run, in its own process (engine.ts forks it and kills it at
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
import SourceMaps from "lighthouse/core/gather/gatherers/source-maps.js";
import puppeteer, { type Browser, type CDPSession, type Page } from "puppeteer-core";
import { createRequestJudge } from "./guard.js";
import type { AuditSummary, CheckAnswer, DocumentSeen, LighthouseReport, RunRequest, WorkerMessage } from "./shared.js";

const DOCUMENT_HEAD_CHARS = 6_000;
function send(message: WorkerMessage): Promise<void> {
  return new Promise((resolve) => {
    if (!process.send) return resolve();
    process.send(message, () => resolve());
  });
}

let nextCheck = 1;
const waiting = new Map<number, (allowed: boolean) => void>();

function ask(url: string, navigation: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const id = nextCheck++;
    waiting.set(id, resolve);
    void send({ type: "check", id, url, navigation });
  });
}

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
 * The start of the loaded page, for the engine's challenge check. Cut to
 * length inside the browser, so a huge page never crosses the connection, and
 * read in a world of its own, so the page's scripts cannot change the answer.
 */
async function documentHead(cdp: CDPSession): Promise<string> {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
  const { result } = await cdp.send("Runtime.evaluate", {
    expression: `document.documentElement.outerHTML.slice(0, ${DOCUMENT_HEAD_CHARS})`,
    contextId: executionContextId,
    returnByValue: true,
  });
  return typeof result.value === "string" ? result.value : "";
}

/**
 * Closes every window and shared worker the page opens: only the page itself is
 * measured, and the request checks below see only that page. Its frames and
 * its other workers are part of how it loads, and stay.
 */
async function closeOtherTargets(browser: Browser): Promise<void> {
  const cdp = await browser.target().createCDPSession();
  let ready = false; // the targets that exist already are announced first
  cdp.on("Target.targetCreated", ({ targetInfo }) => {
    if (!ready || !["page", "shared_worker"].includes(targetInfo.type)) return;
    cdp.send("Target.closeTarget", { targetId: targetInfo.targetId }).catch(() => {
      // degraded-ok: it closed by itself first, or cannot be closed; private addresses stay unreachable by the browser's own rules (browserless-launch.ts).
    });
  });
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  ready = true;
}

/** Every request the page makes waits for the engine's yes, and the engine sees the page's own answer. */
async function guardRequests(page: Page): Promise<void> {
  const judge = createRequestJudge(ask);
  page.on("request", (request) => {
    judge(request.url(), request.isNavigationRequest() && request.frame() === page.mainFrame())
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
 * Watches whether the page itself (its load event, the last one if it moves on
 * by script) arrives within the load wait. Lighthouse only says that its wait
 * ended, which is also true of a complete page that keeps polling.
 */
async function watchLoad(page: Page, waitMs: number): Promise<() => boolean> {
  const cdp = await page.createCDPSession();
  let started = false;
  let loading = true;
  let cut = false;
  page.on("request", (request) => {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame() || !/^https?:/i.test(request.url())) return;
    if (started) return;
    started = true;
    setTimeout(() => { cut = loading; }, waitMs).unref();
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

async function measure(browser: Browser, job: RunRequest): Promise<LighthouseReport> {
  const page = await browser.newPage();
  // Set here and not through Lighthouse's emulatedUserAgent, which would also
  // send client hints naming a Google Chrome on a phone or a Mac.
  await page.setUserAgent({ userAgent: job.userAgent });
  await closeOtherTargets(browser);
  await guardRequests(page);
  const loadCut = await watchLoad(page, job.loadWaitMs);
  const result = await lighthouse(
    job.url,
    { logLevel: "silent", output: "json" },
    {
      ...defaultConfig,
      artifacts: defaultConfig.artifacts?.map((artifact) =>
        artifact.id === "SourceMaps" ? { ...artifact, gatherer: { instance: new SourceMapsNotFetched() } } : artifact),
      settings: {
        ...(job.strategy === "desktop" ? desktopConfig.settings : defaultConfig.settings),
        onlyCategories: ["performance"],
        emulatedUserAgent: false,
        maxWaitForLoad: job.loadWaitMs,
        maxWaitForFcp: job.loadWaitMs,
        disableFullPageScreenshot: true,
        // Nothing page-speed-test returns comes from these; bf-cache loads the page a second time.
        skipAudits: ["bf-cache", "screenshot-thumbnails", "final-screenshot", "script-treemap-data"],
      },
    },
    page,
  );
  if (!result) throw new Error("Lighthouse returned no result");
  const { lhr } = result;
  const audits: Record<string, AuditSummary> = {};
  for (const [id, audit] of Object.entries(lhr.audits)) audits[id] = summarise(audit);
  return {
    lighthouseVersion: lhr.lighthouseVersion,
    chromeVersion: /Chrome\/(\d+)/.exec(lhr.environment?.hostUserAgent ?? "")?.[1] ?? null,
    score: numberOrNull(lhr.categories.performance?.score),
    runtimeErrorCode: lhr.runtimeError?.code ?? null,
    loadCut: loadCut(),
    warnings: (lhr.runWarnings ?? []).map((w) => String(w).slice(0, 300)).slice(0, 10),
    audits,
  };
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
    const report = await measure(browser, job);
    await send({ type: "report", report });
  } catch (err) {
    // degraded-ok: nothing is swallowed; the engine logs this message and throws.
    await send({ type: "failed", stage: "run", message: (err as Error).message });
  } finally {
    await browser.close().catch(() => {
      // degraded-ok: the answer has been sent; the browser service ends the session when the connection drops anyway.
    });
  }
}

process.on("message", (message: RunRequest | CheckAnswer) => {
  if (message.type === "answer") {
    waiting.get(message.id)?.(message.allowed);
    waiting.delete(message.id);
    return;
  }
  void run(message).finally(() => process.exit(0));
});
// The API went away: nobody is waiting for this measurement.
process.on("disconnect", () => process.exit(0));
