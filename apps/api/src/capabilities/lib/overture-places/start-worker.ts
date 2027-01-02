/**
 * Starts ./worker, and nothing else: no address, argument or setting comes from
 * outside this file. OWN_WORKERS in scripts/new-tool-upstreams.mjs allows it to
 * start a program because its exact text was reviewed, so any edit here fails
 * the new-tool check until a reviewer has read it and updated the hash there.
 */
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

export function startWorker(): ChildProcess {
  // Compiled: dist/capabilities/lib/overture-places/worker.js. Under tsx or vitest the
  // parent runs from .ts source, so the child needs tsx's loader too.
  const fromSource = import.meta.url.endsWith(".ts");
  return fork(fileURLToPath(new URL(fromSource ? "./worker.ts" : "./worker.js", import.meta.url)), [], {
    execArgv: fromSource ? ["--import", "tsx"] : [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
}
