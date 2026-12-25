import vm from "node:vm";
import { isLongerThan } from "./json-shape.js";

/** Long enough for any real document, short enough that other callers do not notice. */
export const DEFAULT_TIME_LIMIT_MS = 1_000;

/** Some twenty times the largest request; a longer answer is no use to anyone in one piece. */
export const MAX_ANSWER_CHARS = 20_000_000;

const box: { work?: () => unknown } = {};
const context = vm.createContext(box);
const script = new vm.Script("work()");

/**
 * Run synchronous work and stop it at the time limit, then throw `onLimit()`.
 *
 * For work whose cost depends on what the caller wrote, such as a pattern they
 * supply: a timer or an abort signal cannot interrupt synchronous code, this
 * can. Work that nests too deep or builds too long a text ends the same way.
 * It limits time, not memory, and it is not a sandbox: only run our own code in
 * it. `work` must be synchronous and must not leave shared state half
 * changed when it is stopped.
 */
export function withTimeLimit<T>(work: () => T, onLimit: () => Error, limitMs = DEFAULT_TIME_LIMIT_MS): T {
  const outer = box.work;
  box.work = work;
  try {
    return script.runInContext(context, { timeout: limitMs }) as T;
  } catch (err) {
    const { code, name, message } = (err ?? {}) as { code?: string; name?: string; message?: string };
    if (code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw onLimit();
    if (name === "RangeError" && /call stack|string length/.test(message ?? "")) throw onLimit();
    throw err;
  } finally {
    box.work = outer;
  }
}

/**
 * `withTimeLimit` for work that builds the answer: also refuses an answer over
 * MAX_ANSWER_CHARS. A name or value sent once can come back in every row.
 */
export function withinOneCall<T>(work: () => T, onLimit: () => Error, limitMs = DEFAULT_TIME_LIMIT_MS): T {
  return withTimeLimit(() => {
    const answer = work();
    if (isLongerThan(answer, MAX_ANSWER_CHARS)) throw onLimit();
    return answer;
  }, onLimit, limitMs);
}
