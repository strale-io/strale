// 2026-12-07 outage: a stray `AbortSignal.timeout()` rejection that no code
// awaited (DOMException TimeoutError, no app frames in the stack) reached
// Node's default `--unhandled-rejections=throw` and killed the API process at
// 18:25 UTC. Railway did not restart it; the API was down ~12 minutes.
//
// A rejected promise nobody awaits is a bug at its source, but it is not a
// reason to drop every in-flight request. Registering an `unhandledRejection`
// listener replaces Node's crash with a logged error, so the source can be
// found from the log line while the server keeps serving.
//
// `uncaughtException` is deliberately NOT handled: a synchronous throw that
// escapes to the top can leave state half-written, and dying (then being
// restarted) is the safer outcome there.

import { logError } from "./log.js";

let installed = false;
let count = 0;

/** Logs an unhandled rejection and keeps the process alive. Exported for tests. */
export function onUnhandledRejection(reason: unknown): void {
  count += 1;
  const err = reason instanceof Error ? reason : new Error(`non-Error rejection: ${String(reason)}`);
  // A fetch wrapper usually puts the TimeoutError in `cause`, which is the
  // part that names the source; a non-Error reason keeps its structure (and
  // gets the logger's key-based redaction) by passing it as a field.
  const cause = reason instanceof Error ? (reason as Error & { cause?: unknown }).cause : undefined;
  logError("process.unhandled_rejection", err, {
    rejection_count: count,
    reason_name: reason instanceof Error ? reason.name : typeof reason,
    ...(reason instanceof Error ? {} : { reason }),
    ...(cause instanceof Error
      ? { cause: { name: cause.name, message: cause.message, stack: cause.stack } }
      : cause !== undefined
        ? { cause }
        : {}),
  });
}

export function getUnhandledRejectionCount(): number {
  return count;
}

export function installProcessGuards(): void {
  if (installed) return;
  installed = true;
  process.on("unhandledRejection", onUnhandledRejection);
}

/** Test-only reset. */
export function _resetProcessGuardsForTests(): void {
  if (installed) process.off("unhandledRejection", onUnhandledRejection);
  installed = false;
  count = 0;
}
