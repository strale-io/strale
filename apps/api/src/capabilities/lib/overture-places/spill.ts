import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FOLDER = /^strale-overture-places-spill-(\d+)$/;

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0); // signal 0 only asks
    return true;
  } catch (err) {
    // degraded-ok: "no such process" is the answer asked for; any other error means there is one.
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
};

/**
 * Where this process's DuckDB writes what does not fit in memory. Each process
 * has a folder of its own: two that share one crash. A worker is stopped by a
 * signal and leaves its files behind, so the folders of processes that are gone
 * are removed here, one left under this process's own number included.
 */
export function spillFolder(root = tmpdir()): string {
  for (const name of readdirSync(root)) {
    const pid = Number(FOLDER.exec(name)?.[1]);
    if (!pid || (pid !== process.pid && running(pid))) continue;
    try {
      rmSync(join(root, name), { recursive: true, force: true });
    } catch {
      // degraded-ok: a leftover folder costs disk space only; the next worker tries again.
    }
  }
  return join(root, `strale-overture-places-spill-${process.pid}`);
}
