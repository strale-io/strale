/**
 * One Lighthouse measurement with a Chrome of its own.
 *
 * The API drives a browser service over the network (the file this one stands
 * in for). Here Chrome runs inside the Actor: a fresh one per address, with an
 * empty profile, ended afterwards. The worker that runs Lighthouse, the checks
 * on every request the page makes and the rules that keep Chrome off private
 * addresses are the API's own.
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
import { logWarn } from "./log.js";

export interface MeasureOptions {
  /** Holds the flags Chrome is started with; there is no service at this address. */
  browserWSEndpoint: string;
  url: string;
  strategy: Strategy;
  userAgent: string;
  deadline: number;
  checkRequest: (url: string, navigation: boolean) => Promise<void>;
  checkDocument: (seen: DocumentSeen) => void;
}

const WORKER_HEAP_MB = 512;
const CHROME_START_MS = 15_000;
/** All a child process gets: nothing of the run's own settings or its access token. */
const CHILD_ENV = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: tmpdir(), LANG: "C.UTF-8" };
const CHROME_PATHS = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

const chromeFlags = (endpoint: string): string[] =>
  (JSON.parse(Buffer.from(new URL(endpoint).searchParams.get("launch")!, "base64").toString()) as { args: string[] }).args;

function chromePath(): string {
  const path = [process.env.APIFY_CHROME_EXECUTABLE_PATH, process.env.CHROME_PATH, ...CHROME_PATHS]
    .find((candidate) => candidate && existsSync(candidate));
  if (!path) throw new Error("Chrome is not installed in this image.");
  return path;
}

interface Chrome { endpoint: string; stop(): Promise<void> }

/** Whether Chrome's sandbox works on this machine; null until the first start has shown it. */
let sandboxed: boolean | null = null;

/**
 * The API's flags switch Chrome's sandbox off, because its browser service
 * needs that. Here the page's processes share a container with the run, so the
 * sandbox stays on wherever the machine allows it. Many containers do not, and
 * then Chrome ends while starting. Only the first start decides, before any
 * page is open: no page can bring about a start without the sandbox.
 */
async function startChrome(flags: string[]): Promise<Chrome> {
  const safer = flags.filter((flag) => flag !== "--no-sandbox");
  if (sandboxed === null) {
    try {
      const chrome = await launch(safer);
      sandboxed = true;
      return chrome;
    } catch {
      // degraded-ok: started without the sandbox below, as the API does.
      sandboxed = false;
      console.error("Chrome's own sandbox cannot be used on this machine, so Chrome runs without it.");
    }
  }
  return launch(sandboxed ? safer : flags);
}

async function launch(flags: string[]): Promise<Chrome> {
  const profile = await mkdtemp(join(tmpdir(), "chrome-"));
  const child = spawn(chromePath(), [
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
    const timer = setTimeout(() => reject(new Error("Chrome did not start in time.")), CHROME_START_MS);
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new Error(`Chrome ended while starting (${code ?? signal}).`)));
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
    child.on("message", (message: WorkerMessage) => {
      if (settled) return;
      switch (message.type) {
        case "check":
          pageAsked ||= message.navigation;
          options.checkRequest(message.url, message.navigation).then(
            () => answer({ type: "answer", id: message.id, allowed: true }),
            (err: unknown) => (message.navigation ? fail(err) : answer({ type: "answer", id: message.id, allowed: false })),
          );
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
  const chrome = await startChrome(chromeFlags(options.browserWSEndpoint));
  try {
    return await runWorker(chrome.endpoint, options);
  } finally {
    await chrome.stop();
  }
}
