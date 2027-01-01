/**
 * Parent side of places-search and local-business-search. Each has a worker
 * process and a queue of its own, so neither ever waits for the other: a town
 * searched whole takes many times as long as one address's surroundings. A
 * worker starts on first use, gets one query at a time, and stops after
 * IDLE_MS without calls so its DuckDB memory is released (see worker.ts for
 * why it is a separate process).
 */
import type { ChildProcess } from "node:child_process";
import { constants, setPriority } from "node:os";
import { remainingCallMs } from "../../../lib/call-cost.js";
import { currentCallerKey } from "../../../lib/caller-scope.js";
import { CapabilityRefusalError } from "../../../lib/capability-refusal.js";
import { LOCAL_BUSINESS_DEFAULT_TIMEOUT_SECONDS, LOCAL_BUSINESS_MIN_TIMEOUT_SECONDS } from "../../../lib/do/timeout.js";
import { UpstreamUnavailableError } from "../../../lib/upstream-result.js";
import {
  resolvePlacesRelease,
  type BusinessQuery,
  type BusinessResult,
  type PlacesQuery,
  type PlacesRelease,
  type PlacesResult,
  type WorkerRequest,
  type WorkerResponse,
} from "./shared.js";
import { startWorker } from "./start-worker.js";

const IDLE_MS = 120_000;

/** Releases are monthly; re-list the bucket at most every six hours. */
const RELEASE_TTL_MS = 6 * 60 * 60 * 1000;
let release: { value: PlacesRelease; at: number } | null = null;

async function currentRelease(): Promise<PlacesRelease> {
  if (release && Date.now() - release.at < RELEASE_TTL_MS) return release.value;
  release = { value: await resolvePlacesRelease(), at: Date.now() };
  return release.value;
}

/** One worker process, started when needed. The caller sends it one query at a time. */
class PlacesWorker {
  private child: ChildProcess | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private nextId = 1;

  constructor(private readonly onStart: (child: ChildProcess) => void = () => {}) {}

  stop(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.child?.kill();
    this.child = null;
  }

  private running(): ChildProcess {
    if (this.child && this.child.connected) return this.child;
    const c = startWorker();
    const forget = () => {
      if (this.child === c) this.child = null;
    };
    c.on("exit", forget);
    // Spawn and IPC failures arrive as 'error'; unhandled, they would crash the
    // API process. The pending call rejects through its own listener in run().
    c.on("error", forget);
    this.child = c;
    this.onStart(c);
    return c;
  }

  run<T extends PlacesResult | BusinessResult>(placesRelease: PlacesRelease, job: WorkerRequest["job"], timeoutMs: number, timedOut: () => Error): Promise<T> {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const c = this.running();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        // A stuck query holds the worker; restart it rather than queue behind it.
        this.stop();
        reject(timedOut());
      }, timeoutMs);
      const onMessage = (msg: WorkerResponse) => {
        if (msg.id !== id) return;
        // Forget a retiring worker now, so the next call forks a fresh one
        // instead of racing its exit.
        if (msg.retire && this.child === c) this.child = null;
        cleanup();
        if (msg.ok) resolve(msg.result as T);
        else reject(new Error(`Overture places query failed: ${msg.error}`));
      };
      const onExit = (code: number | null) => {
        cleanup();
        reject(new Error(`Overture places worker exited (code ${code ?? "signal"})`));
      };
      const onError = (err: Error) => {
        cleanup();
        this.stop();
        reject(new Error(`Overture places worker failed: ${err.message}`));
      };
      const cleanup = () => {
        clearTimeout(timer);
        c.off("message", onMessage);
        c.off("exit", onExit);
        c.off("error", onError);
        if (this.child === c) {
          this.idleTimer = setTimeout(() => this.stop(), IDLE_MS);
          this.idleTimer.unref();
        }
      };
      c.on("message", onMessage);
      c.on("exit", onExit);
      c.on("error", onError);
      c.send({ id, release: placesRelease, job } satisfies WorkerRequest, (err) => {
        if (err) onError(err);
      });
    });
  }
}

// --- places-search ---------------------------------------------------------

/** Covers a cold start (extension load, release index) plus the query. */
const QUERY_TIMEOUT_MS = 45_000;
/** Calls waiting behind the one running; beyond this a call is refused at once. */
const MAX_QUEUED = 4;
/** A queued call that waited this long is dropped: its caller has likely given up. */
const MAX_QUEUE_WAIT_MS = 20_000;

const placesWorker = new PlacesWorker();
let chain: Promise<unknown> = Promise.resolve();
let queued = 0;

/**
 * Queries run one after another: the worker's DuckDB memory limit is per
 * process. The queue is short and its waits are bounded, so a burst is refused
 * quickly rather than leaving work running for callers that have gone.
 */
export function queryPlaces(query: PlacesQuery): Promise<PlacesResult> {
  if (queued >= MAX_QUEUED) {
    return Promise.reject(new Error("Overture places search is rate limited: too many searches queued; retry in a few seconds"));
  }
  queued++;
  const enqueuedAt = Date.now();
  const run = chain.then(async () => {
    queued--;
    if (Date.now() - enqueuedAt > MAX_QUEUE_WAIT_MS) {
      throw new Error("Overture places search is rate limited: the search waited too long in the queue; retry in a few seconds");
    }
    return placesWorker.run<PlacesResult>(await currentRelease(), { kind: "search", query }, QUERY_TIMEOUT_MS,
      () => new Error(`Overture places query timed out after ${QUERY_TIMEOUT_MS / 1000}s`));
  });
  chain = run.catch(() => undefined);
  return run;
}

// --- local-business-search -------------------------------------------------

/** Searches waiting behind the one running; beyond this a call is refused at once. */
export const MAX_BUSINESS_WAITING = 2;
/** Left at the end of a call's time for writing the answer, and milliseconds pass between the platform's clock and this one. */
const ANSWER_MARGIN_MS = 1_000;
/** A search stopped after less than this had too little time. After this much, the source or the tool is at fault: the largest areas take 10 to 20 s. */
const FULL_SEARCH_MS = 40_000;

// Below the API and the places-search worker, which answer shorter questions.
const businessWorker = new PlacesWorker(({ pid }) => {
  try {
    if (pid) setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // degraded-ok: the search runs all the same, at the normal priority.
  }
});
const businessCallers = new Set<string>();
const waiting: Array<() => void> = [];
let busy = false;

/** ownBudget: nothing was sent and nothing failed, so a burst must not count against the tool. */
const refusedAsBusy = (why: string) =>
  new UpstreamUnavailableError("Local business search", `${why} You were not charged; try again in a few seconds.`, { code: "busy", retryable: false, ownBudget: true });

/**
 * Refuse a call that was given too little time, before anything is asked of
 * anyone. Such a search would end as a timeout of this tool, and a few of those
 * in a row suspend it for every caller.
 */
export function requireSearchTime(): void {
  const left = remainingCallMs(LOCAL_BUSINESS_DEFAULT_TIMEOUT_SECONDS * 1000);
  if (left + ANSWER_MARGIN_MS >= LOCAL_BUSINESS_MIN_TIMEOUT_SECONDS * 1000) return;
  throw new CapabilityRefusalError(
    `'timeout_seconds' must be at least ${LOCAL_BUSINESS_MIN_TIMEOUT_SECONDS} for this search, and this call had ${Math.round(left / 1000)} seconds left. Nothing was searched.`,
    {
      field: "timeout_seconds",
      fix: `Send 'timeout_seconds' between ${LOCAL_BUSINESS_MIN_TIMEOUT_SECONDS} and 60, or leave it out. On POST /v1/do/batch it is per item, and later items also share the batch's time.`,
      retryable: false,
    },
  );
}

/** Wait for the worker, but never past the point where a whole search no longer fits. */
async function takeTurn(deadline: number): Promise<void> {
  if (!busy) {
    busy = true;
    return;
  }
  const full = () => refusedAsBusy("other searches are running.");
  const spare = deadline - LOCAL_BUSINESS_MIN_TIMEOUT_SECONDS * 1000 - Date.now();
  if (waiting.length >= MAX_BUSINESS_WAITING || spare <= 0) throw full();
  await new Promise<void>((resolve, reject) => {
    const start = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(start), 1);
      reject(full());
    }, spare);
    waiting.push(start);
  });
}

function endTurn(): void {
  const next = waiting.shift();
  if (next) next();
  else busy = false;
}

/** One search at a time, one per caller, each over by the end of its call: a search is stopped when nobody waits for it any more. */
export async function queryBusinesses(query: BusinessQuery): Promise<BusinessResult> {
  const deadline = Date.now() + remainingCallMs(LOCAL_BUSINESS_DEFAULT_TIMEOUT_SECONDS * 1000) - ANSWER_MARGIN_MS;
  const caller = currentCallerKey() ?? "internal";
  if (businessCallers.has(caller)) throw refusedAsBusy("your previous search is still running, and searches run one at a time.");
  businessCallers.add(caller);
  try {
    await takeTurn(deadline);
    try {
      const placesRelease = await currentRelease();
      const time = Math.max(1, deadline - Date.now());
      return await businessWorker.run<BusinessResult>(placesRelease, { kind: "businesses", query }, time, () =>
        new UpstreamUnavailableError("Local business search", "timeout: the search did not finish in the time this call had. You were not charged. Try a smaller area.",
          { code: "timeout", retryable: false, ownBudget: time < FULL_SEARCH_MS }));
    } finally {
      endTurn();
    }
  } finally {
    businessCallers.delete(caller);
  }
}

/** Test hook: stop both workers now. */
export function stopPlacesWorker(): void {
  placesWorker.stop();
  businessWorker.stop();
}
