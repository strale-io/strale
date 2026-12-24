import vm from "node:vm";

/** Long enough for any real document, short enough that other callers do not notice. */
export const DEFAULT_TIME_LIMIT_MS = 1_000;

const box: { work?: () => unknown } = {};
const context = vm.createContext(box);
const script = new vm.Script("work()");

/**
 * Run synchronous work and stop it at the time limit, then throw `onLimit()`.
 *
 * For work whose cost depends on what the caller wrote, such as a pattern they
 * supply: a timer or an abort signal cannot interrupt synchronous code, this
 * can. It limits time, not memory, and it is not a sandbox: only run our own
 * code in it. `work` must be synchronous and must not leave shared state half
 * changed when it is stopped.
 */
export function withTimeLimit<T>(work: () => T, onLimit: () => Error, limitMs = DEFAULT_TIME_LIMIT_MS): T {
  const outer = box.work;
  box.work = work;
  try {
    return script.runInContext(context, { timeout: limitMs }) as T;
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw onLimit();
    throw err;
  } finally {
    box.work = outer;
  }
}
