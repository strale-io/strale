/**
 * One Lighthouse measurement with a Chrome of its own.
 *
 * The API drives a browser service over the network (the file this one stands
 * in for). Here Chrome runs inside the Actor: a fresh one per address, with an
 * empty profile, ended afterwards, whose only way out is ../page-proxy.ts. The
 * worker that runs Lighthouse, the checks on every request the page makes and
 * the function that opens every connection are the API's own.
 */
import { fork, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOAD_WAIT_MS } from "../../../apps/api/src/capabilities/lib/lighthouse/shared.js";
import type {
  CheckAnswer, DocumentSeen, LighthouseReport, RunRequest, Strategy, WorkerMessage,
} from "../../../apps/api/src/capabilities/lib/lighthouse/shared.js";
import { Failure } from "../failures.js";
import { startPageProxy } from "../page-proxy.js";
import { logWarn } from "./log.js";

export interface MeasureOptions {
  /** Holds the flags Chrome is started with; there is no service at this address. */
  browserWSEndpoint: string;
  url: string;
  strategy: Strategy;
  userAgent: string;
  deadline: number;
  checkRequest: (url: string, navigation: boolean) => Promise<void>;
  /** Not used: behind the proxy Chrome only ever names the proxy's address, and the proxy has judged the site's. */
  checkReached?: (url: string, address: string) => void;
  checkDocument: (seen: DocumentSeen) => void;
}

const WORKER_HEAP_MB = 512;
const CHROME_START_MS = 15_000;
/** All a child process gets: nothing of the run's own settings or its access token. */
const CHILD_ENV = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: tmpdir(), LANG: "C.UTF-8" };
const CHROME_PATHS = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

/**
 * The API's flags, without its two rules for what a page may load: the proxy
 * judges every address here, and its flags let Chrome look up no name at all.
 * Chrome would follow the second rule and not the proxy, and load nothing.
 */
const chromeFlags = (endpoint: string): string[] =>
  (JSON.parse(Buffer.from(new URL(endpoint).searchParams.get("launch")!, "base64").toString()) as { args: string[] }).args
    .filter((flag) => !/^--(host-resolver-rules|proxy-pac-url)=/.test(flag));

function chromePath(): string {
  const path = [process.env.APIFY_CHROME_EXECUTABLE_PATH, process.env.CHROME_PATH, ...CHROME_PATHS]
    .find((candidate) => candidate && existsSync(candidate));
  if (!path) throw new Error("Chrome is not installed in this image.");
  return path;
}

interface Chrome { endpoint: string; stop(): Promise<void> }

/** Chrome ended by itself before it was ready, as it does where its sandbox is not allowed. */
class EndedWhileStarting extends Error {}
class StartedTooSlowly extends Error {}

/** Whether Chrome's sandbox works on this machine; null until a start has shown it. */
let sandboxed: boolean | null = null;

/**
 * The API's flags switch Chrome's sandbox off, because its browser service
 * needs that. Here the page's processes share a container with the run, so the
 * sandbox stays on wherever the machine allows it. Many containers do not, and
 * then Chrome ends while starting. Only that is a reason to go without it: a
 * Chrome that is merely slow to start gets one more try, as it was. This is
 * decided before any page is open, so no page can bring about a start without
 * the sandbox.
 */
async function startChrome(flags: string[]): Promise<Chrome> {
  const safer = flags.filter((flag) => flag !== "--no-sandbox");
  if (sandboxed !== false) {
    try {
      const chrome = await launchPatiently(safer);
      sandboxed = true;
      return chrome;
    } catch (err) {
      if (sandboxed || !(err instanceof EndedWhileStarting)) throw err;
      sandboxed = false;
      console.error("Chrome's own sandbox cannot be used on this machine, so Chrome runs without it.");
    }
  }
  return launchPatiently(flags);
}

/** A busy machine can make one start too slow; the second usually is not. */
async function launchPatiently(flags: string[]): Promise<Chrome> {
  try {
    return await launch(flags);
  } catch (err) {
    if (!(err instanceof StartedTooSlowly)) throw err;
    return launch(flags);
  }
}

async function launch(flags: string[]): Promise<Chrome> {
  const path = chromePath(); // before anything is made that would have to be cleaned up
  const profile = await mkdtemp(join(tmpdir(), "chrome-"));
  const child = spawn(path, [
    ...flags,
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--metrics-recording-only",
    "--mute-audio",
    "about:blank",
  ], { env: CHILD_ENV, stdio: ["ignore", "ignore", "pipe"], detached: true });
  const ended = new Promise<void>((resolve) => { child.once("exit", () => resolve()); child.once("error", () => resolve()); });
  const stop = async () => {
    killGroup(child);
    await ended;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  };
  try {
    return { endpoint: await debuggerAddress(child), stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

/** Chrome starts helpers of its own; they are all in its process group. */
function killGroup(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // degraded-ok: it has ended already.
  }
}

function debuggerAddress(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let said = "";
    const timer = setTimeout(() => reject(new StartedTooSlowly("Chrome did not start in time.")), CHROME_START_MS);
    child.once("close", () => clearTimeout(timer));
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new EndedWhileStarting(`Chrome ended while starting (${code ?? signal}).`)));
    child.stderr!.on("data", (chunk: Buffer) => {
      said = (said + chunk.toString()).slice(-10_000);
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(said);
      if (!match) return;
      clearTimeout(timer);
      child.stderr!.removeAllListeners("data").resume();
      resolve(match[1]!);
    });
  });
}

function runWorker(endpoint: string, options: MeasureOptions): Promise<LighthouseReport> {
  const worker = fileURLToPath(new URL("./lighthouse-worker.js", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = fork(worker, [], {
      execArgv: [`--max-old-space-size=${WORKER_HEAP_MB}`],
      env: { ...CHILD_ENV, NODE_ENV: "production" },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    /** Chrome has asked for the page: from here on, running out of time or memory is the page's doing. */
    let pageAsked = false;
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      settle();
    };
    const fail = (err: unknown) => finish(() => reject(err));
    const gaveUp = (detail: string) => {
      if (settled) return;
      logWarn("lighthouse", "a measurement stopped without a report", { detail });
      fail(new Failure("check_failed"));
    };
    const timer = setTimeout(
      () => (pageAsked ? fail(new Failure("page_too_heavy")) : gaveUp("the page was never asked for")),
      Math.max(1, options.deadline - Date.now()),
    );
    child.on("error", (err) => gaveUp(err.message));
    child.on("exit", (code, signal) => {
      // How Node ends when its heap is full: the recording of the page did not fit.
      if (pageAsked && (signal === "SIGABRT" || code === 134)) fail(new Failure("page_too_heavy"));
      else gaveUp(`exit ${code ?? signal}`);
    });
    const answer = (message: CheckAnswer) => { if (child.connected) child.send(message, () => undefined); };
    child.on("message", (message: WorkerMessage | { type: "reached"; id: number }) => {
      if (settled) return;
      switch (message.type) {
        case "check":
          pageAsked ||= message.navigation;
          options.checkRequest(message.url, message.navigation).then(
            () => answer({ type: "answer", id: message.id, allowed: true }),
            (err: unknown) => (message.navigation ? fail(err) : answer({ type: "answer", id: message.id, allowed: false })),
          );
          return;
        case "reached": // see checkReached above
          answer({ type: "answer", id: message.id, allowed: true });
          return;
        case "document":
          try {
            options.checkDocument(message);
          } catch (err) {
            fail(err);
          }
          return;
        case "report":
          finish(() => resolve(message.report));
          return;
        case "failed":
          if (pageAsked && options.deadline - Date.now() < 1_000) fail(new Failure("page_too_heavy"));
          else gaveUp(`${message.stage}: ${message.message.slice(0, 200)}`);
      }
    });
    const job: RunRequest = {
      type: "run",
      browserWSEndpoint: endpoint,
      url: options.url,
      strategy: options.strategy,
      userAgent: options.userAgent,
      deadline: options.deadline,
      loadWaitMs: LOAD_WAIT_MS,
    };
    child.send(job, (err) => { if (err) gaveUp(err.message); });
  });
}

export async function measureWithLighthouse(options: MeasureOptions): Promise<LighthouseReport> {
  const proxy = await startPageProxy();
  try {
    const chrome = await startChrome([...chromeFlags(options.browserWSEndpoint), ...proxy.flags]);
    try {
      return await runWorker(chrome.endpoint, options);
    } finally {
      await chrome.stop();
    }
  } finally {
    proxy.stop();
  }
}
