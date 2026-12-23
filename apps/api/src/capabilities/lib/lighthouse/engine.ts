/**
 * Our own Lighthouse measurement for page-speed-test.
 *
 * Lighthouse (Apache-2.0) runs in a child process (worker.ts) and drives the
 * Browserless service that every other browser tool already uses, over its
 * WebSocket. No page is ever loaded by the API's own machine, and there is no
 * outside measuring service.
 *
 * Every bound lives here:
 *  - MAX_RUNNING measurements at a time per API process, so a burst cannot take
 *    the browser service's sessions (10) from the other browser tools; up to
 *    MAX_WAITING calls wait their turn, and a call is refused, unbilled, once
 *    too little of its time is left to finish;
 *  - one deadline per measurement: the child is killed at it, which also drops
 *    the browser session;
 *  - the child's heap is capped at WORKER_HEAP_MB, apart from the API's own;
 *  - the child gets a fixed minimal environment (none of the API's secrets)
 *    and, when the API runs as root, the unprivileged user document-ocr uses;
 *  - every address the page asks for is judged here, by the same checks the
 *    other fetch tools use, before the browser sends the request.
 */
import { fork } from "node:child_process";
import { constants, setPriority } from "node:os";
import { fileURLToPath } from "node:url";
import { stripToken } from "../../../lib/browserless-launch.js";
import { logWarn } from "../../../lib/log.js";
import { UpstreamUnavailableError } from "../../../lib/upstream-result.js";
import { childIdentity } from "../ocr/engine.js";
import type { CheckAnswer, DocumentSeen, LighthouseReport, RunRequest, Strategy, WorkerMessage } from "./shared.js";

export const MAX_RUNNING = 2;
export const MAX_WAITING = 4;
/** Peak use measured at about 220 MB resident for a 25-script test page. */
export const WORKER_HEAP_MB = 512;
/** A measurement is not started with less than this left. */
export const MIN_RUN_MS = 12_000;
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
  /** Judges the page's own answer, by throwing (a site block, for instance). */
  checkDocument: (seen: DocumentSeen) => void;
  /** Tests only: another worker script. */
  workerPath?: string;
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

export function tooSlow(): UpstreamUnavailableError {
  // Not retryable: a second full run of the same slow page would outlive the call.
  return new UpstreamUnavailableError(
    NAME,
    "timeout: the page could not be measured in the time this call had; it may be very slow to load. You were not charged. Try again later, or on POST /v1/do send timeout_seconds 60.",
    { code: "timeout", retryable: false },
  );
}

let running = 0;
const queue: Array<() => void> = [];

/** Wait for a measuring slot, but never past the point where a run no longer fits. */
async function takeSlot(deadline: number): Promise<void> {
  if (deadline - Date.now() < MIN_RUN_MS) throw tooSlow();
  if (running < MAX_RUNNING) {
    running++;
    return;
  }
  if (queue.length >= MAX_WAITING) throw busy();
  await new Promise<void>((resolve, reject) => {
    const turn = () => {
      clearTimeout(timer);
      resolve(); // the slot passes straight on; `running` is unchanged
    };
    const timer = setTimeout(() => {
      queue.splice(queue.indexOf(turn), 1);
      reject(busy());
    }, deadline - MIN_RUN_MS - Date.now());
    queue.push(turn);
  });
}

function releaseSlot(): void {
  const next = queue.shift();
  if (next) next();
  else running--;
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
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      settle();
    };
    const fail = (err: unknown) => finish(() => reject(err));
    const timer = setTimeout(() => fail(tooSlow()), Math.max(1, options.deadline - Date.now()));

    const stopped = (detail: string) => {
      if (settled) return;
      logWarn("lighthouse-worker-stopped", "the Lighthouse worker ended without a report", { detail });
      fail(new UpstreamUnavailableError(
        NAME,
        "the measurement stopped before it finished. You were not charged.",
        { code: "worker_stopped", retryable: false },
      ));
    };
    child.on("error", (err) => stopped(err.message));
    child.on("exit", (code, signal) => stopped(`exit ${code ?? signal}`));

    const answer = (message: CheckAnswer) => {
      if (child.connected) child.send(message, () => undefined);
    };
    child.on("message", (message: WorkerMessage) => {
      if (settled) return;
      switch (message.type) {
        case "check":
          options.checkRequest(message.url, message.navigation).then(
            () => answer({ type: "answer", id: message.id, allowed: true }),
            (err: unknown) => {
              if (message.navigation) fail(err);
              else answer({ type: "answer", id: message.id, allowed: false });
            },
          );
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
          finish(() => resolve(message.report));
          return;
        case "failed": {
          const detail = stripToken(message.message).slice(0, 300);
          logWarn("lighthouse-run-failed", "a Lighthouse measurement failed", { stage: message.stage, detail });
          fail(message.stage === "connect"
            ? new UpstreamUnavailableError("browser service", "the browser that loads the page could not be reached. You were not charged.", { code: "browser_connect", retryable: true })
            : new UpstreamUnavailableError(NAME, "the browser stopped before the measurement finished. You were not charged.", { code: "browser_run", retryable: false }));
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
    };
    child.send(job, (err) => {
      if (err) stopped(err.message);
    });
  });
}

/** Measure one page. Resolves with Lighthouse's own report; every failure throws, unbilled. */
export async function measureWithLighthouse(options: MeasureOptions): Promise<LighthouseReport> {
  await takeSlot(options.deadline);
  try {
    return await runWorker(options);
  } finally {
    releaseSlot();
  }
}
