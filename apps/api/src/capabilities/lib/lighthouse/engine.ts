/**
 * Our own Lighthouse measurement for page-speed-test.
 *
 * Lighthouse (Apache-2.0) runs in a child process (worker.ts) and drives the
 * Browserless service that every other browser tool already uses, over its
 * WebSocket. No page is ever loaded by the API's own machine, and there is no
 * outside measuring service.
 *
 * Every bound lives here:
 *  - MAX_RUNNING measurements at a time per API process, MAX_PER_CALLER of
 *    them for one caller, so a burst can take neither the browser service's
 *    ten sessions from the other browser tools nor every place here;
 *  - a run only starts with the time for a whole one (MIN_RUN_MS). A few calls
 *    wait for a place while they still have that; the rest are refused as
 *    busy, unbilled. Waiting never shortens the page's load wait;
 *  - one deadline per measurement. At it, or at a refusal, the child ends the
 *    browser and then itself, and is killed if it has not within STOP_MS. A
 *    report is only sent once the browser has ended, and a browser that does
 *    not end in time fails the run;
 *  - the child's heap is capped at WORKER_HEAP_MB, apart from the API's own;
 *  - the child gets a fixed minimal environment (none of the API's secrets)
 *    and, when the API runs as root, the unprivileged user document-ocr uses;
 *  - requests made by the page, its frames and its web workers are judged
 *    here, by the same checks the other fetch tools use, before the browser
 *    sends them, and so is the address each part of the page came from, once it
 *    answers. Service workers are switched off. WebSocket connections are not
 *    judged here: only the browser's own rules apply to them
 *    (browserless-launch.ts).
 */
import { fork } from "node:child_process";
import { constants, setPriority } from "node:os";
import { fileURLToPath } from "node:url";
import { stripToken } from "../../../lib/browserless-launch.js";
import { currentCallerKey } from "../../../lib/caller-scope.js";
import { PAGE_SPEED_RUNS_PER_CALLER, PAGE_SPEED_TIMEOUT_ADVICE } from "../../../lib/do/timeout.js";
import { logWarn } from "../../../lib/log.js";
import { UpstreamUnavailableError } from "../../../lib/upstream-result.js";
import { childIdentity } from "../ocr/engine.js";
import { LOAD_WAIT_MS } from "./shared.js";
import type { CheckAnswer, DocumentSeen, LighthouseReport, RunRequest, StopRequest, Strategy, WorkerMessage } from "./shared.js";

/**
 * Room for three calls at once from one customer, and one more so that
 * the caller sending them does not shut out everyone else. A child has reached
 * 818 MB; four of those and the API's own peak of under 2 GB use about 5 GB of
 * the container's 24 (read 2026-12-23).
 */
export const MAX_RUNNING = 4;
export const MAX_PER_CALLER = PAGE_SPEED_RUNS_PER_CALLER;
export const MAX_WAITING = 4;
export const MAX_WAITING_PER_CALLER = 2;
/** An ordinary page's child uses 200 to 400 MB resident. */
export const WORKER_HEAP_MB = 512;
/** Starting the child and setting up the browser, before the page is asked for: 3 s next to it, 8 s with the Atlantic between. */
const START_UP_MS = 8_000;
/** Collecting the recording and scoring it once the load wait is over; 19 s was the most measured across that distance, for a news front page. */
const AFTER_LOAD_MS = 19_000;
/** A failure this close to the deadline is the deadline. */
const DEADLINE_RACE_MS = 1_000;
/**
 * How long the child has to end the browser once a run is over without a
 * report. It may be working through a recording, and hears nothing until then.
 */
export const STOP_MS = 10_000;
/** A run is not started with less than this left. */
export const MIN_RUN_MS = START_UP_MS + LOAD_WAIT_MS + AFTER_LOAD_MS;
export interface MeasureOptions {
  browserWSEndpoint: string;
  url: string;
  strategy: Strategy;
  userAgent: string;
  /** Epoch ms by which the measurement must be over. */
  deadline: number;
  /**
   * Judges an address before the browser asks for it, by throwing. A refused
   * navigation (the page itself, or a redirect it makes) ends the measurement
   * with that error; a refused part of the page is just not loaded.
   */
  checkRequest: (url: string, navigation: boolean) => Promise<void>;
  /** Judges the address a part of the page came from, by throwing; a refusal ends the measurement with that error. */
  checkReached: (url: string, address: string) => void;
  /** Judges the page's own answer, by throwing (a site block, for instance). */
  checkDocument: (seen: DocumentSeen) => void;
  /** Tests only: another worker script, and a shorter load wait. */
  workerPath?: string;
  loadWaitMs?: number;
}

const NAME = "Lighthouse measurement";
/** All the child gets: none of the API's settings or keys. */
const CHILD_ENV = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp", LANG: "C.UTF-8", NODE_ENV: "production" };

function busy(): UpstreamUnavailableError {
  // ownBudget: nothing was sent and nothing failed; a burst must not count against the tool.
  return new UpstreamUnavailableError(
    NAME,
    "all measuring slots are busy. You were not charged; try again in a minute.",
    { code: "busy", retryable: false, ownBudget: true },
  );
}

/**
 * The page used up its time or its memory. The caller's page (targetFault, and
 * the opening words the circuit breaker exempts): one buyer's heavy page must
 * not suspend the tool for everyone. Not retryable: a second full run of the
 * same page would outlive the call.
 */
export function tooHeavy(url: string, code: "timeout" | "out_of_memory"): UpstreamUnavailableError {
  return new UpstreamUnavailableError(
    new URL(url).hostname,
    code === "timeout"
      ? "URL did not answer completely: the measurement timed out, because the page was too slow for the time this call had. You were not charged. Try again later, or on POST /v1/do send timeout_seconds 60."
      : "URL did not answer completely: the page did too much to be measured. You were not charged. Try a lighter page of the site.",
    { code, retryable: false, targetFault: true },
  );
}

/**
 * Our own side stopped: the worker never got as far as asking for the page, or
 * ended by itself, or the browser went away. These count against the tool, so
 * a broken browser service or a broken worker does suspend it.
 */
function stoppedByUs(code: string, detail: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(NAME, `${detail} You were not charged.`, { code, retryable: false });
}

function tooLittleTime(): UpstreamUnavailableError {
  return new UpstreamUnavailableError(
    NAME,
    `timeout: too little of this call's time was left for a whole measurement, so none was started. You were not charged. ${PAGE_SPEED_TIMEOUT_ADVICE}`,
    { code: "timeout", retryable: false, ownBudget: true },
  );
}

const running = new Map<string, number>();
const queue: Array<{ caller: string; start: () => void }> = [];

const runningFor = (caller: string) => running.get(caller) ?? 0;
const freeFor = (caller: string) =>
  [...running.values()].reduce((sum, n) => sum + n, 0) < MAX_RUNNING && runningFor(caller) < MAX_PER_CALLER;

/** Wait for a measuring slot, but never past the point where a whole run no longer fits. */
async function takeSlot(caller: string, deadline: number): Promise<void> {
  const spare = deadline - MIN_RUN_MS - Date.now();
  if (freeFor(caller)) {
    if (spare < 0) throw tooLittleTime();
    running.set(caller, runningFor(caller) + 1);
    return;
  }
  const waitingToo = queue.filter((entry) => entry.caller === caller).length;
  if (spare <= 0 || queue.length >= MAX_WAITING || waitingToo >= MAX_WAITING_PER_CALLER) throw busy();
  await new Promise<void>((resolve, reject) => {
    const entry = { caller, start: () => { clearTimeout(timer); resolve(); } };
    const timer = setTimeout(() => {
      queue.splice(queue.indexOf(entry), 1);
      reject(busy());
    }, spare);
    queue.push(entry);
  });
}

function releaseSlot(caller: string): void {
  const left = runningFor(caller) - 1;
  if (left > 0) running.set(caller, left);
  else running.delete(caller);
  const next = queue.findIndex((entry) => freeFor(entry.caller));
  if (next < 0) return;
  const [entry] = queue.splice(next, 1);
  running.set(entry!.caller, runningFor(entry!.caller) + 1);
  entry!.start();
}

function workerEntry(override?: string): { path: string; execArgv: string[] } {
  const heap = `--max-old-space-size=${WORKER_HEAP_MB}`;
  if (override) return { path: override, execArgv: [heap] };
  // Compiled: worker.js beside this file. Under tsx or vitest the parent runs
  // from .ts source, so the child needs tsx's loader too.
  const fromSource = import.meta.url.endsWith(".ts");
  return {
    path: fileURLToPath(new URL(fromSource ? "./worker.ts" : "./worker.js", import.meta.url)),
    execArgv: fromSource ? [heap, "--import", "tsx"] : [heap],
  };
}

function runWorker(options: MeasureOptions): Promise<LighthouseReport> {
  const { path, execArgv } = workerEntry(options.workerPath);
  return new Promise<LighthouseReport>((resolve, reject) => {
    const child = fork(path, [], {
      execArgv,
      env: CHILD_ENV,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      ...(childIdentity() ?? {}),
    });
    let settled = false;
    /** The browser is up and has asked for the page: from here on, running out of time is the page's doing. */
    let pageAsked = false;
    const settleOnce = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      settle();
    };
    /**
     * The caller gets this error at once, whatever the child says while it
     * stops. It is asked to stop and not just killed: a browser that loses its
     * connection first sends the requests that were still waiting for an answer.
     */
    const fail = (err: unknown) => settleOnce(() => {
      const kill = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
      child.once("exit", () => clearTimeout(kill));
      if (child.connected) child.send({ type: "stop" } satisfies StopRequest, () => undefined);
      reject(err);
    });
    const outOfTime = () => pageAsked
      ? tooHeavy(options.url, "timeout")
      : stoppedByUs("browser_no_start", "timeout: the browser did not open the page in the time this call had.");
    const timer = setTimeout(() => fail(outOfTime()), Math.max(1, options.deadline - Date.now()));

    const stopped = (detail: string) => {
      if (settled) return;
      logWarn("lighthouse-worker-stopped", "the Lighthouse worker ended without a report", { detail });
      fail(stoppedByUs("worker_stopped", "the measurement stopped before it finished."));
    };
    child.on("error", (err) => stopped(err.message));
    child.on("exit", (code, signal) => {
      // How Node ends when its heap is full (WORKER_HEAP_MB): the page's recording did not fit.
      if (pageAsked && (signal === "SIGABRT" || code === 134)) fail(tooHeavy(options.url, "out_of_memory"));
      else stopped(`exit ${code ?? signal}`);
    });

    const answer = (message: CheckAnswer) => {
      if (child.connected) child.send(message, () => undefined);
    };
    child.on("message", (message: WorkerMessage) => {
      if (message.type === "failed" && message.stage === "end") {
        // Logged for every run, also one that has already failed for another reason.
        logWarn("page-speed-browser-not-ended", "the browser of a finished page speed run did not end in time", { detail: stripToken(message.message).slice(0, 300) });
        fail(stoppedByUs("browser_not_ended", "the browser did not stop when the measurement was over."));
        return;
      }
      if (settled) return;
      switch (message.type) {
        case "check":
          pageAsked ||= message.navigation;
          options.checkRequest(message.url, message.navigation).then(
            () => answer({ type: "answer", id: message.id, allowed: true }),
            (err: unknown) => {
              if (message.navigation) fail(err);
              else answer({ type: "answer", id: message.id, allowed: false });
            },
          );
          return;
        case "reached":
          try {
            options.checkReached(message.url, message.address);
            answer({ type: "answer", id: message.id, allowed: true });
          } catch (err) {
            // degraded-ok: nothing is swallowed; fail() rejects the measurement with this error.
            fail(err);
          }
          return;
        case "document":
          try {
            options.checkDocument(message);
          } catch (err) {
            // degraded-ok: nothing is swallowed; fail() rejects the measurement with this error.
            fail(err);
          }
          return;
        case "report":
          settleOnce(() => {
            child.kill("SIGKILL");
            resolve(message.report);
          });
          return;
        case "failed": {
          const detail = stripToken(message.message).slice(0, 300);
          logWarn("lighthouse-run-failed", "a Lighthouse measurement failed", { stage: message.stage, detail });
          fail(message.stage === "connect"
            ? new UpstreamUnavailableError("browser service", "the browser that loads the page could not be reached. You were not charged.", { code: "browser_connect", retryable: true })
            // The worker's own calls and the browser session end at the same deadline and may report it first.
            : options.deadline - Date.now() < DEADLINE_RACE_MS
              ? outOfTime()
              : stoppedByUs("browser_run", "the browser stopped before the measurement finished."));
        }
      }
    });

    try {
      // API requests keep the CPU first; the page itself loads in the browser service.
      if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // degraded-ok: the child may already have ended, or the platform forbids it; the run works without it.
    }
    const job: RunRequest = {
      type: "run",
      browserWSEndpoint: options.browserWSEndpoint,
      url: options.url,
      strategy: options.strategy,
      userAgent: options.userAgent,
      deadline: options.deadline,
      loadWaitMs: options.loadWaitMs ?? LOAD_WAIT_MS,
    };
    child.send(job, (err) => {
      if (err) stopped(err.message);
    });
  });
}

/** Measure one page. Resolves with Lighthouse's own report; every failure throws, unbilled. */
export async function measureWithLighthouse(options: MeasureOptions): Promise<LighthouseReport> {
  // Calls without a caller of their own (our tests and monitors) share one key.
  const caller = currentCallerKey() ?? "internal";
  await takeSlot(caller, options.deadline);
  try {
    return await runWorker(options);
  } finally {
    releaseSlot(caller);
  }
}
