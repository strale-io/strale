/**
 * Keeps the list of open notices behind `uk-tender-search` in memory, so that
 * a call does not have to wait 5 to 20 seconds for Contracts Finder.
 *
 * The list lives in this process, so every process keeps its own and a restart
 * starts without one. That is why this is a tick loop with a heartbeat, like
 * async-jobs, and not a job on the coordinator: `job_schedule` would remember
 * that the list was read before the restart, and would let only one process
 * read it.
 *
 * It reads the list ten seconds after boot, so that it is normally there when
 * the tests of a new deploy start at 30 seconds (lib/event-triggers.ts), and
 * again when it is about half an hour old. It stops while the catalogue has the
 * tool switched off. It does read for a tool that is not in the catalogue yet:
 * onboarding runs the tool before it adds the row, and that run waits 13
 * seconds at most, like a customer. Callers never start a read while a list is
 * at most an hour old. After a failed read it waits 5 minutes, then 10, 20 and
 * 40, then an hour at a time. A free public API: no cost per read.
 */
import { eq } from "drizzle-orm";
import { readListWhenOlderThan } from "../capabilities/uk-tender-search.js";
import { getDb } from "../db/index.js";
import { capabilities } from "../db/schema.js";
import { markJobSuccess } from "../lib/job-heartbeats.js";
import { log, logWarn } from "../lib/log.js";
import { isShuttingDown } from "../lib/shutdown.js";

const SLUG = "uk-tender-search";
const MINUTE = 60_000;
const STARTUP_DELAY_MS = 10_000;
const TICK_INTERVAL_MS = 5 * MINUTE;
/** Half a tick under half an hour, so that a tick that comes a moment early still reads. */
const READ_WHEN_OLDER_THAN_MS = 27.5 * MINUTE;
const LONGEST_WAIT_MS = 60 * MINUTE;

let running = false;
let failures = 0;
let waitUntil = 0;

/** Whether onboarding, calls or scheduled tests can reach the tool: the same rule as lib/test-runner.ts, which also tests a tool before it is listed. */
async function toolIsWanted(): Promise<boolean> {
  const [tool] = await getDb()
    .select({ isActive: capabilities.isActive, lifecycleState: capabilities.lifecycleState })
    .from(capabilities)
    .where(eq(capabilities.slug, SLUG))
    .limit(1);
  return tool === undefined || (tool.isActive && !["suspended", "deactivated"].includes(tool.lifecycleState));
}

/** One tick. The heartbeat is marked when the list is in order, or when there is nothing to do. */
async function tick(): Promise<void> {
  if (running || isShuttingDown() || Date.now() < waitUntil) return;
  running = true;
  try {
    const outcome = (await toolIsWanted()) ? await readListWhenOlderThan(READ_WHEN_OLDER_THAN_MS) : "off";
    if (outcome === "resting") return;
    failures = 0;
    markJobSuccess("uk-tender-list");
    if (outcome === "read") log.info({ label: "uk-tender-list-read" }, "uk-tender-list-read");
  } catch (err) {
    // Twelve seconds short, so that the tick at the end of the wait is not a moment too early.
    waitUntil = Date.now() + Math.min(TICK_INTERVAL_MS * 2 ** failures, LONGEST_WAIT_MS) - 12_000;
    failures++;
    logWarn("uk-tender-list-failed", "The list for uk-tender-search was not read again", { error: String(err), failures });
  } finally {
    running = false;
  }
}

export function startUkTenderList(): void {
  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), TICK_INTERVAL_MS).unref();
  }, STARTUP_DELAY_MS).unref();
}
